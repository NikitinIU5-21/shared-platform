<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Same schedule records and authorization contract as Node/PostgreSQL.
final class PdoBackupCaptureSchedules
{
    private string $driver;
    private const TABLE='shared_backup_capture_schedules';
    private const BASE='application_id=? AND environment=?';
    private const LEASE=self::BASE.' AND active_backup_id=? AND lease_token=? AND lease_until>';
    public function __construct(private \PDO $pdo,private PdoBackupCatalog $catalog,private PdoBackupDeliveryJobs $deliveryJobs,private \Closure $authorize){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||PHP_INT_SIZE<8)self::invalid();
    }
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup capture schedule');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function number(mixed $v,int $min,int $max):bool{return is_int($v)&&$v>=$min&&$v<=$max;}
    private static function scope(array $v,bool $lease=false):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||($lease&&(!self::hex($v['backupId']??null)||!self::hex($v['leaseToken']??null))))self::invalid();
        return ['applicationId'=>$v['applicationId'],'environment'=>$v['environment']]+($lease?['backupId'=>$v['backupId']]:[]);
    }
    private function idleConnection():void{if($this->pdo->inTransaction())throw new \RuntimeException('Backup capture schedules require autocommit');}
    private function gate(array $c,array $v,string $action):void{if(($this->authorize)($c+['actor'=>$v['actor']??null,'action'=>$action])!==true)throw new \RuntimeException('Backup capture schedule denied');}
    private function q(string $sql,array $args):\PDOStatement{$q=$this->pdo->prepare($sql);$q->execute($args);return $q;}
    private function row(string $sql,array $args):?array{$q=$this->q($sql,$args);$r=$q->fetch(\PDO::FETCH_ASSOC);$q->closeCursor();return $r===false?null:$r;}
    private function now():string{return $this->driver==='pgsql'?'clock_timestamp()':'CURRENT_TIMESTAMP(6)';}
    private function later(int $seconds):string{return $this->now().($this->driver==='pgsql'?" + interval '$seconds seconds'":" + INTERVAL $seconds SECOND");}
    private function nextInterval():string{return $this->now().($this->driver==='pgsql'?" + (interval_seconds*interval '1 second')":" + INTERVAL interval_seconds SECOND");}
    private function ms(string $field):string{return $this->driver==='pgsql'?'floor(extract(epoch from '.$field.')*1000)::text':'CAST(FLOOR(UNIX_TIMESTAMP('.$field.')*1000) AS CHAR)';}
    private static function timestamp(mixed $v):string{
        if(!is_string($v)||!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',$v)||(int)$v>9007199254740991)self::invalid();
        $ms=(int)$v;return gmdate('Y-m-d\TH:i:s',intdiv($ms,1000)).sprintf('.%03dZ',$ms%1000);
    }
    public function configure(array $v):bool{
        $this->idleConnection();$c=self::scope($v);$rev=$v['expectedRevision']??null;$delay=$v['initialDelaySeconds']??0;$interval=$v['intervalSeconds']??null;
        if(!self::number($rev,0,2147483646)||!self::hex($v['profileId']??null)||!is_bool($v['enabled']??null)||!self::number($interval,300,2592000)||!self::number($delay,0,2592000))self::invalid();
        $this->gate($c,$v,'backup_schedule_configure');
        $enabled=$v['enabled']?'TRUE':'FALSE'; // closed boolean literals, no caller-controlled SQL
        if($rev===0){
            $sql='INSERT INTO '.self::TABLE.'(application_id,environment,revision,profile_id,enabled,interval_seconds,next_run_at) VALUES(?,?,1,?,'.$enabled.',?,'.$this->later($delay).')'.($this->driver==='pgsql'?' ON CONFLICT DO NOTHING':'');
            try{return $this->q($sql,[...array_values($c),$v['profileId'],$interval])->rowCount()===1;}
            catch(\PDOException $e){if($this->driver==='mysql'&&($e->errorInfo[1]??null)===1062)return false;throw $e;}
        }
        $sql='UPDATE '.self::TABLE.' SET revision=revision+1,profile_id=?,enabled='.$enabled.',interval_seconds=?,next_run_at='.$this->later($delay).' WHERE '.self::BASE.' AND revision=? AND active_backup_id IS NULL AND lease_token IS NULL';
        return $this->q($sql,[$v['profileId'],$interval,...array_values($c),$rev])->rowCount()===1;
    }
    public function claim(array $v):?array{
        $this->idleConnection();$c=self::scope($v);$seconds=$v['leaseSeconds']??900;
        if(!self::number($seconds,5,3600))self::invalid();
        $this->gate($c,$v,'backup_schedule_claim');$now=$this->now();$leaseToken=bin2hex(random_bytes(32));
        $this->pdo->beginTransaction();
        try{
            $r=$this->row('SELECT profile_id,active_backup_id,revision,attempts FROM '.self::TABLE.' WHERE '.self::BASE." AND enabled AND next_run_at<=$now AND (lease_until IS NULL OR lease_until<=$now) FOR UPDATE SKIP LOCKED",array_values($c));
            $this->gate($c,$v,'backup_schedule_claim');
            if(!$r){$this->pdo->commit();return null;}
            $backupId=$r['active_backup_id']??bin2hex(random_bytes(32));$attempts=min((int)$r['attempts']+1,2147483647);$revision=(int)$r['revision'];
            if(!self::hex($backupId)||!self::hex($r['profile_id'])||$revision<1||$attempts<1)self::invalid();
            $job=$c+compact('backupId');$this->gate($job,$v,'backup_schedule_claim');
            $sql='UPDATE '.self::TABLE.' SET active_backup_id=?,lease_token=?,lease_until='.$this->later($seconds).',attempts=? WHERE '.self::BASE;
            if($this->q($sql,[$backupId,$leaseToken,$attempts,...array_values($c)])->rowCount()!==1)throw new \RuntimeException('Backup capture schedule claim failed');
            $this->pdo->commit();
            return $job+['profileId'=>$r['profile_id'],'revision'=>$revision,'leaseToken'=>$leaseToken,'attempts'=>$attempts];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function active(array $v):bool{
        $this->idleConnection();$c=self::scope($v,true);$this->gate($c,$v,'backup_schedule_active');
        $ok=$this->row('SELECT 1 FROM '.self::TABLE.' WHERE '.self::LEASE.$this->now(),[...array_values($c),$v['leaseToken']])!==null;
        $this->gate($c,$v,'backup_schedule_active');return $ok;
    }
    public function replaceReserved(array $v):?array{
        $this->idleConnection();$c=self::scope($v,true);$this->gate($c,$v,'backup_schedule_replace');
        $saved=$this->catalog->read($c+['actor'=>$v['actor']??null]);
        if(($saved['state']??null)!=='reserved')throw new \RuntimeException('Backup capture attempt is not reserved');
        $backupId=bin2hex(random_bytes(32));$this->gate($c,$v,'backup_schedule_replace');
        $this->gate(array_replace($c,compact('backupId')),$v,'backup_schedule_replace');
        $sql='UPDATE '.self::TABLE.' SET last_abandoned_backup_id=active_backup_id,active_backup_id=? WHERE '.self::LEASE.$this->now();
        return $this->q($sql,[$backupId,...array_values($c),$v['leaseToken']])->rowCount()===1?compact('backupId'):null;
    }
    public function settle(array $v):bool{
        $this->idleConnection();$c=self::scope($v,true);$queued=$v['queued']??null;$delay=$v['retryDelaySeconds']??60;
        if(!is_bool($queued)||!self::number($delay,1,3600))self::invalid();
        $this->gate($c,$v,'backup_schedule_settle');
        if($queued){
            $job=$c+['actor'=>$v['actor']??null];$saved=$this->catalog->read($job);$delivery=$this->deliveryJobs->read($job);
            $manifestId=$saved['pin']['reference']['objectId']??null;
            if(!in_array($saved['state']??null,['pinned','recorded'],true)||!self::hex($manifestId)||($delivery['manifestId']??null)!==$manifestId||!in_array($delivery['state']??null,['pending','leased','completed'],true))throw new \RuntimeException('Backup capture has no durable delivery job');
        }
        $this->gate($c,$v,'backup_schedule_settle');
        $set=$queued?'last_queued_backup_id=active_backup_id,last_queued_at='.$this->now().',active_backup_id=NULL,attempts=0,lease_token=NULL,lease_until=NULL,next_run_at='.$this->nextInterval():'lease_token=NULL,lease_until=NULL,next_run_at='.$this->later($delay);
        return $this->q('UPDATE '.self::TABLE.' SET '.$set.' WHERE '.self::LEASE.$this->now(),[...array_values($c),$v['leaseToken']])->rowCount()===1;
    }
    public function read(array $v):?array{
        $this->idleConnection();$c=self::scope($v);$this->gate($c,$v,'backup_schedule_read');
        $r=$this->row('SELECT revision,profile_id,CASE WHEN enabled THEN 1 ELSE 0 END AS enabled,interval_seconds,active_backup_id,last_queued_backup_id,last_abandoned_backup_id,attempts,'.$this->ms('next_run_at').' AS next_ms,'.$this->ms('last_queued_at').' AS queued_ms,'.$this->ms('lease_until').' AS lease_ms FROM '.self::TABLE.' WHERE '.self::BASE,array_values($c));
        $this->gate($c,$v,'backup_schedule_read');if(!$r)return null;
        if(!self::hex($r['profile_id'])||(int)$r['revision']<1||!self::number((int)$r['interval_seconds'],300,2592000)||(int)$r['attempts']<0)self::invalid();
        foreach(['active_backup_id','last_queued_backup_id','last_abandoned_backup_id'] as $field)if($r[$field]!==null&&!self::hex($r[$field]))self::invalid();
        return $c+['revision'=>(int)$r['revision'],'profileId'=>$r['profile_id'],'enabled'=>(int)$r['enabled']===1,'intervalSeconds'=>(int)$r['interval_seconds'],'nextRunAt'=>self::timestamp($r['next_ms']),'activeBackupId'=>$r['active_backup_id'],'lastQueuedBackupId'=>$r['last_queued_backup_id'],'lastQueuedAt'=>$r['queued_ms']===null?null:self::timestamp($r['queued_ms']),'lastAbandonedBackupId'=>$r['last_abandoned_backup_id'],'attempts'=>(int)$r['attempts'],'leaseUntil'=>$r['lease_ms']===null?null:self::timestamp($r['lease_ms']),'restoreVerified'=>false];
    }
}
