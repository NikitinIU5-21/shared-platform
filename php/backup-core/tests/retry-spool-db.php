<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','BackupChunkCodec','PdoBackupRetrySpool','BackupRetryWorker'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupStorage,BackupStorageRouter,BackupChunkCodec,PdoBackupRetrySpool,BackupRetryWorker};
final class RetryMemory implements BackupStorage{
    public array $objects=[];
    public bool $offline=true;
    public function put(array $location,string $bytes):string{
        if($this->offline)throw new RuntimeException('offline');
        $this->objects[$location['objectId']]=$bytes;return 'stored';
    }
    public function get(array $location,int $maxBytes):string{return $this->objects[$location['objectId']]??throw new RuntimeException('missing');}
}
function check(bool $ok):void{if(!$ok)throw new RuntimeException('Retry spool test failed');}
function rejected(callable $fn,string $message):void{
    try{$fn();}catch(RuntimeException|InvalidArgumentException $e){check(str_contains($e->getMessage(),$message));return;}throw new LogicException('Expected rejection');
}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $connect=fn()=>new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo=$connect();$other=$connect();
    $sql=file_get_contents(__DIR__.'/../../../database/'.$dialect.'/031_backup_retry_spool.sql');
    foreach(explode(';',$sql) as $statement){
        if(!trim($statement))continue;
        $pdo->exec(str_replace(['CREATE TABLE','CREATE INDEX'],['CREATE TABLE IF NOT EXISTS','CREATE INDEX IF NOT EXISTS'],$statement));
    }
    $c=['applicationId'=>'retry/'.bin2hex(random_bytes(8)),'environment'=>'test','backupId'=>bin2hex(random_bytes(32)),'target'=>'disk'];
    $codec=new BackupChunkCodec(new KeyProvider('backup',fn()=>str_repeat(chr(7),32)));
    $p=['streamId'=>str_repeat('a',64),'index'=>0,'keyId'=>'backup'];
    $bytes=$codec->encrypt($c+$p,"fixture\0\xff");
    $item=$c+$p+['objectId'=>hash('sha256',$bytes),'size'=>strlen($bytes)];
    $allowed=true;
    $authorize=function($v)use(&$allowed,$c){return $allowed&&$v['applicationId']===$c['applicationId'];};
    $factory=fn($connection)=>new PdoBackupRetrySpool($connection,$codec,$authorize);
    $spool=$factory($pdo);$second=$factory($other);
    $disk=new RetryMemory();$router=new BackupStorageRouter(['disk'=>$disk],$authorize);
    $now=$dialect==='postgresql'?"clock_timestamp()-interval '1 second'":"CURRENT_TIMESTAMP(6)-INTERVAL 1 SECOND";
    try{
        $first=$spool->enqueue($item,$bytes);
        $jobId=hash('sha256',json_encode(['shared-platform-backup-retry',1,...array_values($c),$p['streamId'],0],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR));
        check($first===['jobId'=>$jobId,'status'=>'queued']);
        check($second->enqueue($item,$bytes)===['jobId'=>$jobId,'status'=>'exists']);
        $different=$codec->encrypt($c+$p,"fixture\0\xff");
        rejected(fn()=>$spool->enqueue(array_replace($item,['objectId'=>hash('sha256',$different),'size'=>strlen($different)]),$different),'conflict');
        rejected(fn()=>$spool->enqueue(array_replace($item,['index'=>1]),$bytes),'authentication');
        rejected(fn()=>$spool->enqueue(array_replace($item,['streamId'=>str_repeat('0',64)]),$bytes),'Invalid retry');
        $other->beginTransaction();
        $q=$other->prepare('SELECT job_id FROM shared_backup_retry_spool WHERE job_id=? FOR UPDATE');$q->execute([$jobId]);$q->closeCursor();
        check($spool->claim($c)===null);
        rejected(fn()=>$second->claim($c),'autocommit');
        $other->rollBack();
        $stale=$spool->claim($c);check($stale['bytes']===$bytes&&$stale['attempts']===1&&$second->claim($c)===null);
        $pdo->prepare("UPDATE shared_backup_retry_spool SET lease_until=$now WHERE job_id=?")->execute([$jobId]);
        $fresh=$second->claim($c);check($fresh['bytes']===$bytes&&$fresh['attempts']===2&&$fresh['leaseToken']!==$stale['leaseToken']);
        check(!$spool->settle($c+['jobId'=>$jobId,'leaseToken'=>$stale['leaseToken'],'verified'=>true]));
        check($second->settle($c+['jobId'=>$jobId,'leaseToken'=>$fresh['leaseToken'],'verified'=>false,'retryDelaySeconds'=>60]));
        check($spool->claim($c)===null);
        $due=fn()=>$pdo->prepare("UPDATE shared_backup_retry_spool SET next_attempt_at=$now WHERE job_id=?")->execute([$jobId]);
        $worker=new BackupRetryWorker($spool,$router,$authorize);$due();
        check($worker->step($c)['status']==='retry'&&$disk->objects===[]);
        $disk->offline=false;$due();
        check($worker->step($c)['status']==='verified'&&$disk->objects[$item['objectId']]===$bytes);
        check($worker->step($c)['status']==='idle'&&$spool->claim(array_replace($c,['environment'=>'other']))===null);
        $allowed=false;rejected(fn()=>$spool->claim($c),'denied');
        $allowed=true;
        // A corrupt pending object must never be returned or delivered.
        $corrupt=$codec->encrypt($c+array_replace($p,['index'=>2]),'bad');
        $bad=$spool->enqueue($c+array_replace($p,['index'=>2])+['objectId'=>hash('sha256',$corrupt),'size'=>strlen($corrupt)],$corrupt);
        $bin=$dialect==='postgresql'?"decode(?,'hex')":"UNHEX(?)";
        $pdo->prepare("UPDATE shared_backup_retry_spool SET ciphertext=$bin WHERE job_id=?")->execute([bin2hex(str_repeat('x',strlen($corrupt))),$bad['jobId']]);
        rejected(fn()=>$second->claim($c),'Invalid retry');
        check(count($disk->objects)===1);
    }finally{
        if($other->inTransaction())$other->rollBack();
        $pdo->prepare('DELETE FROM shared_backup_retry_spool WHERE application_id=?')->execute([$c['applicationId']]);
    }
    echo "Retry spool $dialect passed\n";
}
