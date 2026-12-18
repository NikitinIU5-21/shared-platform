import {randomBytes} from 'node:crypto';

const scopeKey = 'application_id=$1 AND environment=$2';
const valid = (s,max)=>typeof s==='string' && s.length>0 && s.length<=max && !/[^\x21-\x7e]/.test(s);
const int = (n,max)=>Number.isInteger(n) && n>=1 && n<=max;
const labels = new Map([
  ['missing','Расписание отсутствует'],
  ['disabled','Расписание отключено'],
  ['capture_late','Просрочено создание копии'],
  ['capture_retries','Повторные ошибки создания копии'],
  ['delivery_late','Задержка доставки копии'],
  ['chunk_retries','Повторные ошибки передачи данных'],
  ['retention_late','Не завершена очистка старых копий']
]);

// Delivery attempts also count successful progress. Measure elapsed time instead.
const inspect = `WITH limits AS (
  SELECT statement_timestamp() AS ts, $3::integer * interval '1 second' AS grace,
         $4::integer * interval '1 second' AS age
)
SELECT s.enabled, s.attempts - CASE WHEN s.lease_until >= ts THEN 1 ELSE 0 END AS failures,
  (s.lease_until IS NULL AND s.next_run_at < ts-grace OR s.lease_until < ts-grace) AS late,
  EXISTS (SELECT 1 FROM shared_backup_delivery_jobs j
    LEFT JOIN shared_backup_catalog c USING(application_id,environment,backup_id)
    WHERE j.application_id=$1 AND j.environment=$2 AND j.state<>'completed'
    AND (c.updated_at IS NULL OR c.updated_at < ts-age)) AS delivery,
  EXISTS (SELECT 1 FROM shared_backup_retry_spool q
    JOIN shared_backup_delivery_jobs j USING(application_id,environment,backup_id)
    WHERE q.application_id=$1 AND q.environment=$2 AND j.state<>'completed'
    AND q.state<>'verified' AND q.attempts - CASE WHEN q.lease_until >= ts THEN 1 ELSE 0 END >= $5) AS retries,
  EXISTS (SELECT 1 FROM shared_backup_retention WHERE ${scopeKey}
    AND finished_at IS NULL AND started_at < ts-age) AS retention
FROM limits LEFT JOIN shared_backup_capture_schedules s ON s.application_id=$1 AND s.environment=$2`;

export function createPostgresBackupMonitor({pool,applicationId,environment,authorize,queue,channel,destination,
  label,graceSeconds=900,maxPendingSeconds=3600,retryThreshold=3,expectEnabled=true}={}) {
  if(typeof pool?.connect!=='function'||typeof authorize!=='function'||typeof queue?.enqueue!=='function'
    ||!valid(applicationId,256)||!valid(environment,128)||!valid(destination,254)
    ||!['email','telegram','max','phone','webpush'].includes(channel)
    ||typeof label!=='string'||!label.trim()||Buffer.byteLength(label)>96||/[\x00-\x1f\x7f]/.test(label)
    ||!int(graceSeconds,2592000)||!int(maxPendingSeconds,2592000)||!int(retryThreshold,1000)
    ||typeof expectEnabled!=='boolean') throw Error('Invalid backup monitor configuration');
  const args=[applicationId,environment];
  async function transaction(actor,action,fn) {
    const gate=async()=>{
      if(await authorize({applicationId,environment,actor,action})!==true) throw Error('Backup monitor denied');
    };
    await gate();
    const db=await pool.connect();
    try {
      await db.query('BEGIN');
      const result=await fn(db,gate);
      await db.query('COMMIT');
      return result;
    } catch(error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {db.release();}
  }
  function observe({actor}={}) {
    return transaction(actor,'backup_health_observe',async(db,gate)=>{
      await db.query('INSERT INTO shared_backup_health(application_id,environment) VALUES($1,$2) ON CONFLICT DO NOTHING',args);
      const old=(await db.query('SELECT issues FROM shared_backup_health WHERE '+scopeKey+' FOR UPDATE',args)).rows[0];
      const row=(await db.query(inspect,[...args,graceSeconds,maxPendingSeconds,retryThreshold])).rows[0];
      const issues=[];
      if(expectEnabled && row.enabled!==true) issues.push(row.enabled===null?'missing':'disabled');
      if(row.enabled && row.late) issues.push('capture_late');
      if(row.enabled && row.failures>=retryThreshold) issues.push('capture_retries');
      if(row.delivery) issues.push('delivery_late');
      if(row.retries) issues.push('chunk_retries');
      if(row.retention) issues.push('retention_late');
      const value=issues.join(','), changed=old.issues!==value;
      await gate();
      await db.query('UPDATE shared_backup_health SET issues=$3,checked_at=clock_timestamp() WHERE '+scopeKey,[...args,value]);
      if(changed) await db.query('INSERT INTO shared_backup_alerts(application_id,environment,event_id,issues) VALUES($1,$2,$3,$4)',
        [...args,randomBytes(32).toString('hex'),value]);
      return {issues,changed,status:issues.length?'warning':'clear'};
    });
  }
  function dispatch({actor}={}) {
    return transaction(actor,'backup_health_dispatch',async(db,gate)=>{
      // Serialize dispatchers independently of observers. Never skip an older warning.
      const locked=await db.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',[JSON.stringify(['backup-alerts',...args])]);
      if(!locked.rows[0].ok) return {status:'busy'};
      const event=(await db.query('SELECT * FROM shared_backup_alerts WHERE '+scopeKey+' ORDER BY sequence_id LIMIT 1 FOR UPDATE',args)).rows[0];
      if(!event) return {status:'idle'};
      const codes=event.issues?event.issues.split(','):[];
      if(!codes.every(c=>labels.has(c))) throw Error('Invalid backup health event');
      const subject=label+' — '+(codes.length?'Проблема резервного копирования':'Предупреждения сняты');
      const body=event.observed_at.toISOString()+'\n'+(codes.length?codes.map(c=>labels.get(c)).join('\n'):'Монитор больше не обнаруживает прежних проблем.');
      await gate();
      const receipt=await queue.enqueue({idempotencyKey:'backup-health-'+event.event_id,
        message:{channel,destination,kind:'system',subject,body}});
      if(receipt?.queued!==true||!/^[a-f0-9]{64}$/.test(receipt?.jobId??'')||typeof receipt.duplicate!=='boolean') throw Error('Missing notification receipt');
      await db.query('DELETE FROM shared_backup_alerts WHERE sequence_id=$3 AND '+scopeKey,[...args,event.sequence_id]);
      return {status:'queued',duplicate:receipt.duplicate};
    });
  }
  return Object.freeze({observe,dispatch});
}
