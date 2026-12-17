<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Native PDO in autocommit mode; scope and protocol match the Node/PostgreSQL repository.
final class PdoBackupDeliveryJobs
{
    private string $driver;
    private const TABLE='shared_backup_delivery_jobs';
    private const BASE='application_id=? AND environment=?';
    private const WHERE=self::BASE.' AND backup_id=?';
    public function __construct(private \PDO $pdo,private PdoBackupCatalog $catalog,private \Closure $authorize){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||PHP_INT_SIZE<8)self::invalid();
    }
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup delivery job');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function scope(array $v,bool $job=true):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||($job&&!self::hex($v['backupId']??null)))self::invalid();
        return ['applicationId'=>$v['applicationId'],'environment'=>$v['environment']]+($job?['backupId'=>$v['backupId']]:[]);
    }
    private static function pinned(?array $saved):string{
        // PdoBackupCatalog already authenticates the manifest and normalizes both target lists.
        if(!in_array($saved['state']??null,['pinned','recorded'],true)||!self::hex($saved['pin']['reference']['objectId']??null))self::invalid();
        $all=$saved['targets'];$eligible=$saved['pin']['eligibleTargets'];$id=$saved['pin']['reference']['objectId'];
        if(count($all)!==count($eligible)||array_diff($all,$eligible))self::invalid();
        if($saved['state']==='recorded'&&(($saved['result']['allVerified']??null)!==true||($saved['result']['reference']['objectId']??null)!==$id))self::invalid();
        return $id;
    }
    private function idleConnection():void{if($this->pdo->inTransaction())throw new \RuntimeException('Backup delivery jobs require autocommit');}
    private function gate(array $c,array $v,string $action):void{if(($this->authorize)($c+['actor'=>$v['actor']??null,'action'=>$action])!==true)throw new \RuntimeException('Backup delivery job denied');}
    private function q(string $sql,array $args):\PDOStatement{$q=$this->pdo->prepare($sql);$q->execute($args);return $q;}
    private function row(string $sql,array $args):?array{$q=$this->q($sql,$args);$r=$q->fetch(\PDO::FETCH_ASSOC);$q->closeCursor();return $r===false?null:$r;}
    private function now():string{return $this->driver==='pgsql'?'clock_timestamp()':'CURRENT_TIMESTAMP(6)';}
    private function later(int $seconds):string{return $this->now().($this->driver==='pgsql'?" + interval '$seconds seconds'":" + INTERVAL $seconds SECOND");}
    private function ms(string $field):string{return $this->driver==='pgsql'?'floor(extract(epoch from '.$field.')*1000)::text':'CAST(FLOOR(UNIX_TIMESTAMP('.$field.')*1000) AS CHAR)';}
    private static function timestamp(mixed $v):string{
        if(!is_string($v)||!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',$v)||(int)$v>9007199254740991)self::invalid();
        $ms=(int)$v;return gmdate('Y-m-d\TH:i:s',intdiv($ms,1000)).sprintf('.%03dZ',$ms%1000);
    }
    public function enqueue(array $v):array{
        $this->idleConnection();$c=self::scope($v);$delay=$v['delaySeconds']??0;
        if(!is_int($delay)||$delay<0||$delay>86400)self::invalid();
        $this->gate($c,$v,'backup_delivery_enqueue');$manifestId=self::pinned($this->catalog->read($c+['actor'=>$v['actor']??null]));$this->gate($c,$v,'backup_delivery_enqueue');
        $sql='INSERT INTO '.self::TABLE.'(application_id,environment,backup_id,manifest_id,next_attempt_at) VALUES(?,?,?,?,'.$this->later($delay).')'.($this->driver==='pgsql'?' ON CONFLICT DO NOTHING':'');
        try{if($this->q($sql,[...array_values($c),$manifestId])->rowCount()===1)return ['status'=>'queued','backupId'=>$c['backupId']];}
        catch(\PDOException $e){if($this->driver!=='mysql'||($e->errorInfo[1]??null)!==1062)throw $e;}
        $old=$this->row('SELECT manifest_id FROM '.self::TABLE.' WHERE '.self::WHERE,array_values($c));
        if(($old['manifest_id']??null)!==$manifestId)throw new \RuntimeException('Backup delivery manifest conflict');
        $this->gate($c,$v,'backup_delivery_enqueue');return ['status'=>'exists','backupId'=>$c['backupId']];
    }
    public function claim(array $v):?array{
        $this->idleConnection();$c=self::scope($v,false);$seconds=$v['leaseSeconds']??300;
        if(!is_int($seconds)||$seconds<5||$seconds>3600)self::invalid();
        $this->gate($c,$v,'backup_delivery_claim');$now=$this->now();$leaseToken=bin2hex(random_bytes(32));
        $this->pdo->beginTransaction();
        try{
            $r=$this->row('SELECT backup_id,manifest_id,attempts FROM '.self::TABLE.' WHERE '.self::BASE." AND ((state='pending' AND next_attempt_at<=$now) OR (state='leased' AND lease_until<=$now)) ORDER BY next_attempt_at,backup_id LIMIT 1 FOR UPDATE SKIP LOCKED",array_values($c));
            $this->gate($c,$v,'backup_delivery_claim');
            if(!$r){$this->pdo->commit();return null;}
            if(!self::hex($r['backup_id'])||!self::hex($r['manifest_id'])||(int)$r['attempts']<0)self::invalid();
            $job=$c+['backupId'=>$r['backup_id']];$attempts=min((int)$r['attempts']+1,2147483647);
            $this->gate($job,$v,'backup_delivery_claim');
            $sql="UPDATE ".self::TABLE." SET state='leased',lease_token=?,lease_until=".$this->later($seconds).",attempts=? WHERE ".self::WHERE;
            if($this->q($sql,[$leaseToken,$attempts,...array_values($job)])->rowCount()!==1)throw new \RuntimeException('Backup delivery claim failed');
            $this->pdo->commit();
            return $job+['manifestId'=>$r['manifest_id'],'leaseToken'=>$leaseToken,'attempts'=>$attempts];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function active(array $v):bool{
        $this->idleConnection();$c=self::scope($v);if(!self::hex($v['leaseToken']??null))self::invalid();
        $this->gate($c,$v,'backup_delivery_active');
        $sql='SELECT 1 FROM '.self::TABLE.' WHERE '.self::WHERE." AND state='leased' AND lease_token=? AND lease_until>".$this->now();
        $ok=$this->row($sql,[...array_values($c),$v['leaseToken']])!==null;$this->gate($c,$v,'backup_delivery_active');return $ok;
    }
    public function settle(array $v):bool{
        $this->idleConnection();$c=self::scope($v);$completed=$v['completed']??null;$delay=$v['retryDelaySeconds']??60;
        if(!self::hex($v['leaseToken']??null)||!is_bool($completed)||!is_int($delay)||$delay<1||$delay>86400)self::invalid();
        $this->gate($c,$v,'backup_delivery_settle');$manifestId=null;
        if($completed){
            $saved=$this->catalog->read($c+['actor'=>$v['actor']??null]);
            if(($saved['state']??null)!=='recorded'||($saved['result']['allVerified']??null)!==true)throw new \RuntimeException('Backup delivery is not complete');
            $manifestId=self::pinned($saved);
        }
        $this->gate($c,$v,'backup_delivery_settle');
        $sql='UPDATE '.self::TABLE.' SET state=?,lease_token=NULL,lease_until=NULL,next_attempt_at='.$this->later($completed?0:$delay).' WHERE '.self::WHERE." AND state='leased' AND lease_token=? AND lease_until>".$this->now().($completed?' AND manifest_id=?':'');
        return $this->q($sql,[$completed?'completed':'pending',...array_values($c),$v['leaseToken'],...($completed?[$manifestId]:[])])->rowCount()===1;
    }
    public function read(array $v):?array{
        $this->idleConnection();$c=self::scope($v);$this->gate($c,$v,'backup_delivery_read');
        $r=$this->row('SELECT manifest_id,state,attempts,'.$this->ms('next_attempt_at').' AS next_ms,'.$this->ms('lease_until').' AS lease_ms FROM '.self::TABLE.' WHERE '.self::WHERE,array_values($c));
        $this->gate($c,$v,'backup_delivery_read');if(!$r)return null;
        if(!self::hex($r['manifest_id'])||!in_array($r['state'],['pending','leased','completed'],true)||(int)$r['attempts']<0)self::invalid();
        return $c+['manifestId'=>$r['manifest_id'],'state'=>$r['state'],'attempts'=>(int)$r['attempts'],'nextAttemptAt'=>self::timestamp($r['next_ms']),'leaseUntil'=>$r['lease_ms']===null?null:self::timestamp($r['lease_ms']),'restoreVerified'=>false];
    }
}
