<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','PdoBackupCatalog','PdoBackupRetrySpool','BackupRetryWorker','QueuedBackupProducer','BackupSnapshotCoordinator','PdoBackupDeliveryJobs','BackupDeliveryRunner'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupStorage,BackupStorageRouter,BackupChunkCodec,BackupManifestCodec,PdoBackupCatalog,PdoBackupRetrySpool,BackupRetryWorker,QueuedBackupProducer,BackupSnapshotCoordinator,PdoBackupDeliveryJobs,BackupDeliveryRunner};
final class DeliveryMemory implements BackupStorage{
    public array $objects=[];
    public bool $online=false;
    public function put(array $location,string $bytes):string{
        if(!$this->online)throw new RuntimeException('offline');
        $objectId=$location['objectId'];
        if(isset($this->objects[$objectId])){
            if($this->objects[$objectId]!==$bytes)throw new RuntimeException('immutable conflict');return 'exists';
        }
        $this->objects[$objectId]=$bytes;return 'stored';
    }
    public function get(array $location,int $maxBytes):string{
        if(!$this->online||!isset($this->objects[$location['objectId']]))throw new RuntimeException('missing');
        return $this->objects[$location['objectId']];
    }
}
function check(bool $ok,string $label):void{if(!$ok)throw new RuntimeException('Delivery job test failed: '.$label);}
function rejected(callable $fn,string $message):void{
    try{$fn();}catch(RuntimeException|InvalidArgumentException $e){check(str_contains($e->getMessage(),$message),$message);return;}
    throw new LogicException('Expected rejection: '.$message);
}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $connect=fn()=>new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo=$connect();$jobPdo=$connect();$other=$connect();
    foreach(['029_backup_catalog.sql','031_backup_retry_spool.sql','032_backup_delivery_jobs.sql'] as $file){
        $sql=file_get_contents(__DIR__.'/../../../database/'.$dialect.'/'.$file);
        foreach(explode(';',$sql) as $statement){
            if(!trim($statement))continue;
            $pdo->exec(str_replace(['CREATE TABLE','CREATE INDEX'],['CREATE TABLE IF NOT EXISTS','CREATE INDEX IF NOT EXISTS'],$statement));
        }
    }
    $base=['applicationId'=>'delivery/'.bin2hex(random_bytes(8)),'environment'=>'test'];$c=$base+['backupId'=>bin2hex(random_bytes(32))];$targets=['first','second'];$allowed=true;
    $authorize=function($v)use(&$allowed,$base){return $allowed&&$v['applicationId']===$base['applicationId'];};
    $chunks=new BackupChunkCodec(new KeyProvider('backup',fn()=>str_repeat(chr(8),32)));$manifest=new BackupManifestCodec($chunks);
    $first=new DeliveryMemory();$second=new DeliveryMemory();$router=new BackupStorageRouter(compact('first','second'),$authorize);
    $catalog=fn()=>new PdoBackupCatalog($pdo,$manifest,$authorize);$spool=fn()=>new PdoBackupRetrySpool($other,$chunks,$authorize);
    $jobs=fn()=>new PdoBackupDeliveryJobs($jobPdo,$catalog(),$authorize);
    $jobs2=fn()=>new PdoBackupDeliveryJobs($other,$catalog(),$authorize);
    $capture=fn()=>new QueuedBackupProducer($spool(),$catalog(),$chunks,$manifest,$authorize);
    $coordinator=fn()=>new BackupSnapshotCoordinator($catalog(),$router,$manifest,$chunks,$authorize);
    $runner=fn()=>new BackupDeliveryRunner($jobs(),$catalog(),new BackupRetryWorker($spool(),$router,$authorize),$coordinator(),$authorize);
    $now=$dialect==='postgresql'?"clock_timestamp()-interval '1 second'":"CURRENT_TIMESTAMP(6)-INTERVAL 1 SECOND";
    $due=function()use($pdo,$now,$base){
        foreach(['shared_backup_delivery_jobs','shared_backup_retry_spool'] as $table)$pdo->prepare("UPDATE $table SET next_attempt_at=$now WHERE application_id=? AND state='pending'")->execute([$base['applicationId']]);
    };
    try{
        rejected(fn()=>$jobs()->enqueue($c),'Invalid backup delivery job');
        $staged=$capture()->capture($c+compact('targets')+['sources'=>[
            ['streamId'=>str_repeat('a',64),'kind'=>'files','open'=>fn()=>['fixture']],
            ['streamId'=>str_repeat('b',64),'kind'=>'opaque','open'=>fn()=>['another']]
        ]]);
        check($jobs()->enqueue($c+['delaySeconds'=>3600])['status']==='queued','delayed enqueue');
        check($jobs2()->enqueue($c)['status']==='exists'&&$jobs()->claim($base)===null,'idempotent schedule');
        $due();
        $pdo->beginTransaction();
        $q=$pdo->prepare('SELECT backup_id FROM shared_backup_delivery_jobs WHERE application_id=? AND environment=? AND backup_id=? FOR UPDATE');
        $q->execute(array_values($c));$q->closeCursor();
        check($jobs()->claim($base)===null,'skip locked job');
        $pdo->rollBack();
        $stale=$jobs()->claim($base);
        check($stale['manifestId']===$staged['reference']['objectId']&&$jobs2()->claim($base)===null,'exclusive claim');
        check($jobs2()->active($c+['leaseToken'=>$stale['leaseToken']]),'active');
        rejected(fn()=>$jobs()->settle($c+['leaseToken'=>$stale['leaseToken'],'completed'=>true]),'not complete');
        $pdo->prepare("UPDATE shared_backup_delivery_jobs SET lease_until=$now WHERE application_id=? AND backup_id=?")->execute([$base['applicationId'],$c['backupId']]);
        $fresh=$jobs2()->claim($base);
        check($fresh['leaseToken']!==$stale['leaseToken']&&$fresh['attempts']===2&&!$jobs()->active($c+['leaseToken'=>$stale['leaseToken']]),'expired claim');
        check(!$jobs()->settle($c+['leaseToken'=>$stale['leaseToken'],'completed'=>false]),'stale token');
        check($jobs2()->settle($c+['leaseToken'=>$fresh['leaseToken'],'completed'=>false,'retryDelaySeconds'=>60]),'schedule retry');
        $read=$jobs()->read($c);check($read['state']==='pending'&&!array_key_exists('leaseToken',$read)&&$read['leaseUntil']===null&&str_ends_with($read['nextAttemptAt'],'Z'),'metadata only');
        check($jobs()->claim($base)===null&&$jobs()->claim(array_replace($base,['environment'=>'other']))===null,'scope and delay');
        $due();check($runner()->tick($base)['status']==='retry'&&!$first->objects&&!$second->objects,'offline retry');
        $first->online=true;$due();check($runner()->tick($base)['status']==='progress'&&!isset($first->objects[$staged['reference']['objectId']]),'partial progress');
        $second->online=true;$done=null;
        for($i=0;$i<8;$i++){
            $due();$done=$runner()->tick($base);if($done['status']==='completed')break;
            check(in_array($done['status'],['progress','retry'],true),'runner state');
        }
        check($done['status']==='completed'&&$jobs()->read($c)['state']==='completed'&&$catalog()->read($c)['result']['allVerified'],'complete');
        $mid=$staged['reference']['objectId'];check($first->objects[$mid]===$second->objects[$mid]&&$runner()->tick($base)['status']==='idle','identical manifests');
        // Crash after catalog completion but before job settlement; next lease recovers completion.
        $empty=$base+['backupId'=>bin2hex(random_bytes(32))];
        $capture()->capture($empty+compact('targets')+['sources'=>[['streamId'=>str_repeat('a',64),'kind'=>'opaque','open'=>fn()=>[]]]]);
        $jobs()->enqueue($empty);$leased=$jobs()->claim($base);check($leased['backupId']===$empty['backupId'],'claim second snapshot');
        check($coordinator()->complete($empty)['status']==='recorded','catalog committed');
        $pdo->prepare("UPDATE shared_backup_delivery_jobs SET lease_until=$now WHERE application_id=? AND backup_id=?")->execute([$base['applicationId'],$empty['backupId']]);
        check($runner()->tick($base)['status']==='completed'&&$jobs()->read($empty)['state']==='completed','recovered recorded result');
        $allowed=false;rejected(fn()=>$runner()->tick($base),'denied');
    }finally{
        if($pdo->inTransaction())$pdo->rollBack();
        foreach(['shared_backup_delivery_jobs','shared_backup_retry_spool','shared_backup_catalog'] as $table)$pdo->prepare("DELETE FROM $table WHERE application_id=?")->execute([$base['applicationId']]);
    }
    echo "Delivery jobs $dialect passed\n";
}
