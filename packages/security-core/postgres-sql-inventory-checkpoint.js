import {sqlInventoryScope,initialSqlInventoryProgress} from './sql-inventory-campaign.js';
const args=c=>{const s=sqlInventoryScope(c);return [s.applicationId,s.campaignId,s.keyId,s.fenceId];};
export function createPostgresSqlInventoryCheckpoint(pool){
  if(typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async ensure(c){
      await pool.query('INSERT INTO shared_sql_inventory_checkpoints(application_id,campaign_id,key_id,fence_id,progress) VALUES($1,$2,$3,$4,$5) ON CONFLICT(application_id,campaign_id) DO NOTHING',[...args(c),initialSqlInventoryProgress()]);
    },
    async read(c){
      const row=(await pool.query('SELECT revision,progress FROM shared_sql_inventory_checkpoints WHERE application_id=$1 AND campaign_id=$2 AND key_id=$3 AND fence_id=$4',args(c))).rows[0];
      if(!row)throw new Error('SQL inventory checkpoint scope mismatch');
      return {revision:Number(row.revision),progress:row.progress};
    },
    async advance(c,revision,progress){
      if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER)throw new TypeError('Invalid revision');
      const r=await pool.query('UPDATE shared_sql_inventory_checkpoints SET revision=revision+1,progress=$6 WHERE application_id=$1 AND campaign_id=$2 AND key_id=$3 AND fence_id=$4 AND revision=$5',[...args(c),revision,progress]);
      return r.rowCount===1;
    }
  };
}
