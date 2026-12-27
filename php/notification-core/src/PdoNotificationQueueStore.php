<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class PdoNotificationQueueStore implements NotificationQueueStore
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))
            throw new \InvalidArgumentException('Expected MySQL PDO with exceptions and native prepares');
    }
    private function run(string $sql,array $args=[]):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    private function ownerGuard(string $app,?string $tag):void{
        $s=$this->pdo->prepare('SELECT state,target_tag FROM shared_notification_owner_rotations WHERE application_id=? FOR SHARE');$s->execute([$app]);$m=$s->fetch(\PDO::FETCH_ASSOC);
        if($m&&($m['state']!=='done'||$m['target_tag']!==$tag))throw new \RuntimeException('Notification owner migration blocked or key mismatch');
    }
    private function rateGuard(string $app,?string $tag):void{
        $m=$this->run('SELECT active_tag FROM shared_notification_rate_keys WHERE application_id=? FOR SHARE',[$app])->fetchColumn();
        if($m!==false&&$m!==$tag)throw new \RuntimeException('Notification rate key mismatch');
    }
    private function clock():int{return (int)$this->run('SELECT CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED)')->fetchColumn();}
    private function tx(callable $fn):mixed
    {
        // Participate in an outer transaction (for example the CRM maintenance
        // barrier). The outer owner alone decides whether to commit or roll back.
        if($this->pdo->inTransaction())return $fn();
        $this->pdo->beginTransaction();try{$r=$fn();$this->pdo->commit();return $r;}
        catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function valid(array $c):bool
    {
        return is_string($c['applicationId']??null)&&is_string($c['jobId']??null)&&is_string($c['leaseToken']??null)&&
            preg_match('/\A[a-f0-9]{64}\z/D',$c['jobId'])===1&&preg_match('/\A[a-f0-9]{64}\z/D',$c['leaseToken'])===1;
    }
    public function enqueue(array $c):array
    {
        if(!is_string($c['applicationId']??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c['jobId']??'')||
            !preg_match('/\A[a-f0-9]{64}\z/D',$c['idempotencyDigest']??'')||!in_array($c['channel']??null,['email','phone','telegram','max','webpush'],true)||
            !in_array($c['kind']??null,['password_changed','reminder','system'],true)||(!is_null($c['ownerDigest']??null)&&!preg_match('/\A[a-f0-9]{64}\z/D',$c['ownerDigest']))||!preg_match('/\A[a-f0-9]{64}\z/D',$c['rateKey']??'')||
            !is_int($c['minIntervalMs']??null)||$c['minIntervalMs']<0||$c['minIntervalMs']>60000||
            !is_int($c['maxAttempts']??null)||$c['maxAttempts']<1||$c['maxAttempts']>10||!is_array($c['envelope']))throw new \InvalidArgumentException('Invalid notification queue job');
        return $this->tx(function()use($c):array{
            $this->ownerGuard($c['applicationId'],$c['ownerKeyTag']??null);
            $this->rateGuard($c['applicationId'],$c['rateKeyTag']??null);
            $m=$this->run('SELECT active_tag,previous_tag FROM shared_notification_idempotency_keys WHERE application_id=? FOR UPDATE',[$c['applicationId']])->fetch(\PDO::FETCH_ASSOC);
            if($m){
                if($m['active_tag']!==($c['idempotencyKeyTag']??null)||$m['previous_tag']!==($c['previousIdempotencyKeyTag']??null))throw new \RuntimeException('Notification idempotency key mismatch');
                if($m['previous_tag']!==null){
                    $previous=$c['previousIdempotencyDigest']??null;
                    if(!is_string($previous)||!preg_match('/\A[a-f0-9]{64}\z/D',$previous)||$previous===$c['idempotencyDigest'])throw new \RuntimeException('Invalid previous idempotency digest');
                    $matches=$this->run('SELECT job_id,status FROM shared_notification_jobs WHERE application_id=? AND idempotency_digest IN (?,?) LIMIT 2 FOR UPDATE',[$c['applicationId'],$c['idempotencyDigest'],$previous])->fetchAll(\PDO::FETCH_ASSOC);
                    if(count($matches)>1)throw new \RuntimeException('Notification idempotency indexes disagree');
                    if($matches)return ['queued'=>true,'duplicate'=>true,'jobId'=>$matches[0]['job_id'],'status'=>$matches[0]['status']];
                }elseif(($c['previousIdempotencyDigest']??null)!==null)throw new \RuntimeException('Unexpected previous idempotency digest');
            }elseif(($c['previousIdempotencyKeyTag']??null)!==null||($c['previousIdempotencyDigest']??null)!==null)throw new \RuntimeException('Notification idempotency transition not configured');
            $now=$this->clock();
            $s=$this->run("INSERT IGNORE INTO shared_notification_jobs(application_id,job_id,idempotency_digest,owner_digest,channel,kind,rate_key,min_interval_ms,payload_envelope,status,attempts,max_attempts,available_at_ms,created_at_ms,updated_at_ms,idempotency_key_tag) VALUES(?,?,?,?,?,?,?,?,?,'queued',0,?,?,?,?,?)",
                [$c['applicationId'],$c['jobId'],$c['idempotencyDigest'],$c['ownerDigest']??null,$c['channel'],$c['kind'],$c['rateKey'],$c['minIntervalMs'],
                    json_encode($c['envelope'],JSON_THROW_ON_ERROR),$c['maxAttempts'],$now,$now,$now,$c['idempotencyKeyTag']??null]);
            if($s->rowCount()===1)return ['queued'=>true,'duplicate'=>false,'jobId'=>$c['jobId'],'status'=>'queued'];
            $old=$this->run('SELECT job_id,status FROM shared_notification_jobs WHERE application_id=? AND idempotency_digest=?',[$c['applicationId'],$c['idempotencyDigest']])->fetch(\PDO::FETCH_ASSOC);
            if(!$old)throw new \RuntimeException('Notification idempotency conflict');
            return ['queued'=>true,'duplicate'=>true,'jobId'=>$old['job_id'],'status'=>$old['status']];
        });
    }
    public function claim(array $c):?array
    {
        if(!is_string($c['applicationId']??null)||!is_int($c['leaseSeconds']??null)||$c['leaseSeconds']<10||$c['leaseSeconds']>300)
            throw new \InvalidArgumentException('Invalid notification claim');
        return $this->tx(function()use($c):?array{
            $this->ownerGuard($c['applicationId'],$c['ownerKeyTag']??null);
            $this->rateGuard($c['applicationId'],$c['rateKeyTag']??null);
            $now=$this->clock();
            $this->run("UPDATE shared_notification_jobs SET status='failed',lease_token=NULL,lease_until_ms=NULL,last_error_code='lease_expired',updated_at_ms=? WHERE application_id=? AND status='processing' AND lease_until_ms<=? AND attempts>=max_attempts",[$now,$c['applicationId'],$now]);
            for($scan=0;$scan<25;$scan++){
                $row=$this->run("SELECT job_id,rate_key,min_interval_ms,payload_envelope,attempts,status FROM shared_notification_jobs WHERE application_id=? AND attempts<max_attempts AND available_at_ms<=? AND (status IN ('queued','retry') OR (status='processing' AND lease_until_ms<=?)) ORDER BY available_at_ms,created_at_ms,job_id LIMIT 1 FOR UPDATE SKIP LOCKED",
                    [$c['applicationId'],$now,$now])->fetch(\PDO::FETCH_ASSOC);
                if(!$row)return null;
                $this->run('INSERT IGNORE INTO shared_notification_rate_limits(application_id,rate_key,next_allowed_at_ms) VALUES(?,?,0)',[$c['applicationId'],$row['rate_key']]);
                $rate=$this->run('SELECT next_allowed_at_ms FROM shared_notification_rate_limits WHERE application_id=? AND rate_key=? FOR UPDATE',[$c['applicationId'],$row['rate_key']])->fetchColumn();
                $next=(int)$rate;
                if($next>$now){
                    $this->run("UPDATE shared_notification_jobs SET status=CASE WHEN status='processing' THEN 'retry' ELSE status END,available_at_ms=?,lease_token=NULL,lease_until_ms=NULL,updated_at_ms=? WHERE application_id=? AND job_id=?",[$next,$now,$c['applicationId'],$row['job_id']]);
                    continue;
                }
                $token=bin2hex(random_bytes(32));
                $this->run('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=? WHERE application_id=? AND rate_key=?',[$now+(int)$row['min_interval_ms'],$c['applicationId'],$row['rate_key']]);
                $this->run("UPDATE shared_notification_jobs SET status='processing',attempts=attempts+1,lease_token=?,lease_until_ms=?,updated_at_ms=? WHERE application_id=? AND job_id=?",
                    [$token,$now+$c['leaseSeconds']*1000,$now,$c['applicationId'],$row['job_id']]);
                $claimed=$this->run('SELECT job_id,payload_envelope,attempts,lease_token,owner_digest FROM shared_notification_jobs WHERE application_id=? AND job_id=?',[$c['applicationId'],$row['job_id']])->fetch(\PDO::FETCH_ASSOC);
                $envelope=json_decode($claimed['payload_envelope'],true,16,JSON_THROW_ON_ERROR);
                return ['jobId'=>$claimed['job_id'],'envelope'=>$envelope,'attempts'=>(int)$claimed['attempts'],'leaseToken'=>$claimed['lease_token'],'ownerDigest'=>$claimed['owner_digest']];
            }
            return null;
        });
    }
    public function acknowledge(array $c):bool
    {
        if(!self::valid($c))return false;$now=$this->clock();
        return $this->run("UPDATE shared_notification_jobs SET status='sent',sent_at_ms=?,lease_token=NULL,lease_until_ms=NULL,last_error_code=NULL,updated_at_ms=? WHERE application_id=? AND job_id=? AND status='processing' AND lease_token=?",
            [$now,$now,$c['applicationId'],$c['jobId'],$c['leaseToken']])->rowCount()===1;
    }
    public function retry(array $c):bool
    {
        if(!self::valid($c)||!is_int($c['delaySeconds']??null)||$c['delaySeconds']<1||$c['delaySeconds']>3600||!preg_match('/\A[a-z0-9_]{1,64}\z/D',$c['errorCode']??''))return false;
        $now=$this->clock();
        return $this->run("UPDATE shared_notification_jobs SET status=CASE WHEN attempts<max_attempts THEN 'retry' ELSE 'failed' END,available_at_ms=CASE WHEN attempts<max_attempts THEN ? ELSE available_at_ms END,lease_token=NULL,lease_until_ms=NULL,last_error_code=?,updated_at_ms=? WHERE application_id=? AND job_id=? AND status='processing' AND lease_token=?",
            [$now+$c['delaySeconds']*1000,$c['errorCode'],$now,$c['applicationId'],$c['jobId'],$c['leaseToken']])->rowCount()===1;
    }
    public function fail(array $c):bool
    {
        if(!self::valid($c)||!preg_match('/\A[a-z0-9_]{1,64}\z/D',$c['errorCode']??''))return false;$now=$this->clock();
        return $this->run("UPDATE shared_notification_jobs SET status='failed',lease_token=NULL,lease_until_ms=NULL,last_error_code=?,updated_at_ms=? WHERE application_id=? AND job_id=? AND status='processing' AND lease_token=?",
            [$c['errorCode'],$now,$c['applicationId'],$c['jobId'],$c['leaseToken']])->rowCount()===1;
    }
    public function listHistory(array $c):array
    {
        if(!is_string($c['applicationId']??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$c['ownerDigest']??'')||
            !is_int($c['limit']??null)||$c['limit']<1||$c['limit']>101||
            (isset($c['beforeCreatedAtMs'])&&(!is_int($c['beforeCreatedAtMs'])||$c['beforeCreatedAtMs']<0||!preg_match('/\A[a-f0-9]{64}\z/D',$c['beforeJobId']??''))))
            throw new \InvalidArgumentException('Invalid notification history query');
        $sql='SELECT job_id,channel,kind,status,attempts,max_attempts,last_error_code,created_at_ms,updated_at_ms,sent_at_ms FROM shared_notification_jobs WHERE application_id=? AND owner_digest=?';
        $args=[$c['applicationId'],$c['ownerDigest']];
        if(isset($c['beforeCreatedAtMs'])){$sql.=' AND (created_at_ms<? OR (created_at_ms=? AND job_id<?))';array_push($args,$c['beforeCreatedAtMs'],$c['beforeCreatedAtMs'],$c['beforeJobId']);}
        $sql.=' ORDER BY created_at_ms DESC,job_id DESC LIMIT '.(int)$c['limit'];
        return $this->tx(function()use($c,$sql,$args):array{
            $this->ownerGuard($c['applicationId'],$c['ownerKeyTag']??null);
            return $this->run($sql,$args)->fetchAll(\PDO::FETCH_ASSOC);
        });
    }
    public function pruneHistory(array $c):int
    {
        if(!is_string($c['applicationId']??null)||!is_int($c['beforeMs']??null)||$c['beforeMs']<=0||!is_int($c['limit']??null)||$c['limit']<1||$c['limit']>5000)
            throw new \InvalidArgumentException('Invalid notification history retention request');
        return $this->tx(function()use($c):int{
            $this->ownerGuard($c['applicationId'],$c['ownerKeyTag']??null);
            if($c['beforeMs']>$this->clock())throw new \InvalidArgumentException('Notification history cutoff is in the future');
            $s=$this->run("DELETE FROM shared_notification_jobs WHERE application_id=? AND status IN ('sent','failed') AND updated_at_ms<? AND NOT EXISTS (SELECT 1 FROM shared_notification_holds h WHERE h.application_id=shared_notification_jobs.application_id AND h.job_id=shared_notification_jobs.job_id) ORDER BY updated_at_ms,job_id LIMIT ".(int)$c['limit'],[$c['applicationId'],$c['beforeMs']]);
            return $s->rowCount();
        });
    }
}
