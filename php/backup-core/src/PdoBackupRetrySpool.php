<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

// Dedicated native PDO connection in autocommit mode; callers must not wrap queue calls in transactions.
final class PdoBackupRetrySpool
{
    private string $driver;
    private const TABLE='shared_backup_retry_spool';
    private const WHERE='application_id=? AND environment=? AND backup_id=? AND target=?';
    public function __construct(private \PDO $pdo,private BackupChunkCodec $codec,private \Closure $authorize){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||PHP_INT_SIZE<8)self::invalid();
    }
    private static function invalid():never{throw new \InvalidArgumentException('Invalid retry spool input');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function scope(array $v):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||!self::hex($v['backupId']??null)||!is_string($v['target']??null)||!preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$v['target']))self::invalid();
        return ['applicationId'=>$v['applicationId'],'environment'=>$v['environment'],'backupId'=>$v['backupId'],'target'=>$v['target']];
    }
    private static function chunk(array $v):array{
        if(!self::hex($v['streamId']??null)||in_array($v['streamId'],[str_repeat('0',64),str_repeat('f',64)],true)||!is_int($v['index']??null)||$v['index']<0||$v['index']>4294967295||!self::id($v['keyId']??null,128)||!self::hex($v['objectId']??null)||!is_int($v['size']??null)||$v['size']<35||$v['size']>BackupStorageRouter::MAX_CHUNK_BYTES)self::invalid();
        return ['streamId'=>$v['streamId'],'index'=>$v['index'],'keyId'=>$v['keyId'],'objectId'=>$v['objectId'],'size'=>$v['size']];
    }
    private static function jobId(array $c,array $p):string{
        return hash('sha256',json_encode(['shared-platform-backup-retry',1,...array_values($c),$p['streamId'],$p['index']],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR));
    }
    private function verify(array $c,array $p,string $bytes):void{
        if(strlen($bytes)!==$p['size']||hash('sha256',$bytes)!==$p['objectId'])self::invalid();
        $plain=$this->codec->decrypt($c+$p+['expectedKeyId'=>$p['keyId']],$bytes);
        unset($plain);
    }
    private function gate(array $c,array $v,string $action):void{
        if(($this->authorize)($c+['actor'=>$v['actor']??null,'action'=>$action])!==true)throw new \RuntimeException('Backup retry spool denied');
    }
    private function idleConnection():void{
        if($this->pdo->inTransaction())throw new \RuntimeException('Retry spool requires autocommit');
    }
    private function q(string $sql,array $args):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    private function row(string $sql,array $args):?array{$q=$this->q($sql,$args);$r=$q->fetch(\PDO::FETCH_ASSOC);$q->closeCursor();return $r===false?null:$r;}
    private function now():string{return $this->driver==='pgsql'?'clock_timestamp()':'CURRENT_TIMESTAMP(6)';}
    private function later(int $seconds):string{return $this->now().($this->driver==='pgsql'?" + interval '$seconds seconds'":" + INTERVAL $seconds SECOND");}
    private function readHex():string{return $this->driver==='pgsql'?"encode(ciphertext,'hex')":"HEX(ciphertext)";}
    private function decode(array $r,int $size):string{
        $encoded=$r['bytes_hex']??null;
        if(!is_string($encoded)||strlen($encoded)!==$size*2||!preg_match('/\A[0-9a-fA-F]+\z/D',$encoded))self::invalid();
        $bytes=hex2bin($encoded);if($bytes===false)self::invalid();return $bytes;
    }
    public function enqueue(array $v,string $bytes):array{
        $this->idleConnection();$c=self::scope($v);$p=self::chunk($v);$jobId=self::jobId($c,$p);
        $this->gate($c,$v,'backup_retry_enqueue');$this->verify($c,$p,$bytes);$this->gate($c,$v,'backup_retry_enqueue');
        $bin=$this->driver==='pgsql'?"decode(?,'hex')":"UNHEX(?)";
        $sql='INSERT INTO '.self::TABLE.'(job_id,application_id,environment,backup_id,target,stream_id,chunk_index,object_id,key_id,size,ciphertext) VALUES(?,?,?,?,?,?,?,?,?,?,'.$bin.')'.($this->driver==='pgsql'?' ON CONFLICT DO NOTHING':'');
        try{
            if($this->q($sql,[$jobId,...array_values($c),$p['streamId'],$p['index'],$p['objectId'],$p['keyId'],$p['size'],bin2hex($bytes)])->rowCount()===1)return compact('jobId')+['status'=>'queued'];
        }catch(\PDOException $e){if($this->driver!=='mysql'||($e->errorInfo[1]??null)!==1062)throw $e;}
        $r=$this->row('SELECT object_id,key_id,size,stream_id,chunk_index,'.$this->readHex().' AS bytes_hex FROM '.self::TABLE.' WHERE '.self::WHERE.' AND job_id=?',[...array_values($c),$jobId]);
        if(!$r||$r['object_id']!==$p['objectId']||$r['key_id']!==$p['keyId']||(int)$r['size']!==$p['size']||$r['stream_id']!==$p['streamId']||(int)$r['chunk_index']!==$p['index']||$this->decode($r,$p['size'])!==$bytes)throw new \RuntimeException('Backup retry ciphertext conflict');
        $this->gate($c,$v,'backup_retry_enqueue');return compact('jobId')+['status'=>'exists'];
    }
    public function claim(array $v):?array{
        $this->idleConnection();$c=self::scope($v);$seconds=$v['leaseSeconds']??60;
        if(!is_int($seconds)||$seconds<5||$seconds>3600)self::invalid();
        $this->gate($c,$v,'backup_retry_claim');$now=$this->now();$leaseToken=bin2hex(random_bytes(32));$args=array_values($c);
        $this->pdo->beginTransaction();
        try{
            $r=$this->row('SELECT job_id,stream_id,chunk_index,object_id,key_id,size,attempts,'.$this->readHex().' AS bytes_hex FROM '.self::TABLE.' WHERE '.self::WHERE." AND ((state='pending' AND next_attempt_at<=$now) OR (state='leased' AND lease_until<=$now)) ORDER BY next_attempt_at,job_id LIMIT 1 FOR UPDATE SKIP LOCKED",$args);
            $this->gate($c,$v,'backup_retry_claim');
            if(!$r){$this->pdo->commit();return null;}
            $p=self::chunk(['streamId'=>$r['stream_id'],'index'=>(int)$r['chunk_index'],'objectId'=>$r['object_id'],'keyId'=>$r['key_id'],'size'=>(int)$r['size']]);
            $jobId=$r['job_id'];if($jobId!==self::jobId($c,$p))self::invalid();
            $bytes=$this->decode($r,$p['size']);$this->verify($c,$p,$bytes);
            $attempts=min((int)$r['attempts']+1,2147483647);
            $this->gate($c,$v,'backup_retry_claim');
            $sql="UPDATE ".self::TABLE." SET state='leased',lease_token=?,lease_until=".$this->later($seconds).",attempts=? WHERE ".self::WHERE." AND job_id=?";
            if($this->q($sql,[$leaseToken,$attempts,...$args,$jobId])->rowCount()!==1)throw new \RuntimeException('Retry claim failed');
            $this->pdo->commit();
            return $c+$p+compact('jobId','leaseToken','attempts','bytes');
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function settle(array $v):bool{
        $this->idleConnection();$c=self::scope($v);$success=$v['verified']??null;$delay=$v['retryDelaySeconds']??60;
        if(!self::hex($v['jobId']??null)||!self::hex($v['leaseToken']??null)||!is_bool($success)||!is_int($delay)||$delay<1||$delay>3600)self::invalid();
        $this->gate($c,$v,'backup_retry_settle');
        $sql='UPDATE '.self::TABLE.' SET state=?,lease_token=NULL,lease_until=NULL,next_attempt_at='.$this->later($success?0:$delay).' WHERE '.self::WHERE." AND job_id=? AND lease_token=? AND state='leased' AND lease_until>".$this->now();
        return $this->q($sql,[$success?'verified':'pending',...array_values($c),$v['jobId'],$v['leaseToken']])->rowCount()===1;
    }
}
