<?php
declare(strict_types=1);
foreach(['BackupStorage','BackupStorageRouter','BackupChunkCodec','BackupManifestCodec','PdoBackupCatalog','PdoBackupRetrySpool','QueuedBackupProducer','PdoBackupDeliveryJobs','PdoBackupCaptureSchedules','BackupCaptureScheduleRunner'] as $name)require __DIR__.'/../src/'.$name.'.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Backup\{BackupChunkCodec,BackupManifestCodec,PdoBackupCatalog,PdoBackupRetrySpool,QueuedBackupProducer,PdoBackupDeliveryJobs,PdoBackupCaptureSchedules,BackupCaptureScheduleRunner};
function check(bool $ok,string $label):void{if(!$ok)throw new RuntimeException('Capture schedule test failed: '.$label);}
function rejected(callable $fn,string $message):void{
    try{$fn();}catch(RuntimeException|InvalidArgumentException $e){check(str_contains($e->getMessage(),$message),$message);return;}
    throw new LogicException('Expected rejection: '.$message);
}
foreach(['MYSQL'=>'mysql','PG'=>'postgresql'] as $prefix=>$dialect){
    $dsn=getenv('TEST_'.$prefix.'_DSN');if(!$dsn)throw new RuntimeException('Database DSN required');
    $connect=fn()=>new PDO($dsn,getenv('TEST_'.$prefix.'_USER'),getenv('TEST_'.$prefix.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $pdo=$connect();$schedulePdo=$connect();$other=$connect();
    foreach(['029_backup_catalog.sql','031_backup_retry_spool.sql','032_backup_delivery_jobs.sql','033_backup_capture_schedules.sql'] as $file){
        $sql=file_get_contents(__DIR__.'/../../../database/'.$dialect.'/'.$file);
        foreach(explode(';',$sql) as $statement){
            if(!trim($statement))continue;
            $pdo->exec(str_replace(['CREATE TABLE','CREATE INDEX'],['CREATE TABLE IF NOT EXISTS','CREATE INDEX IF NOT EXISTS'],$statement));
        }
    }
    $base=['applicationId'=>'schedule/'.bin2hex(random_bytes(8)),'environment'=>'test'];$profileId=str_repeat('c',64);$targets=['disk'];
    $allowed=true;$denyEnqueue=false;$opens=0;
    $authorize=function($v)use(&$allowed,&$denyEnqueue,$base){return $allowed&&$v['applicationId']===$base['applicationId']&&(!$denyEnqueue||$v['action']!=='backup_delivery_enqueue');};
    $chunks=new BackupChunkCodec(new KeyProvider('backup',fn()=>str_repeat(chr(8),32)));$manifest=new BackupManifestCodec($chunks);
    $catalog=fn()=>new PdoBackupCatalog($pdo,$manifest,$authorize);$spool=fn()=>new PdoBackupRetrySpool($other,$chunks,$authorize);
    $jobs=fn()=>new PdoBackupDeliveryJobs($other,$catalog(),$authorize);
    $schedules=fn()=>new PdoBackupCaptureSchedules($schedulePdo,$catalog(),$jobs(),$authorize);
    $schedules2=fn()=>new PdoBackupCaptureSchedules($other,$catalog(),$jobs(),$authorize);
    $producer=fn()=>new QueuedBackupProducer($spool(),$catalog(),$chunks,$manifest,$authorize);
    $source=function()use(&$opens){$opens++;return ['fixture'];};
    $plan=fn()=>['profileId'=>$profileId,'targets'=>$targets,'sources'=>[['streamId'=>str_repeat('a',64),'kind'=>'files','open'=>$source]]];
    $resolve=function($v)use($profileId,$plan){check($v['profileId']===$profileId,'profile resolution');return $plan();};
    $runner=fn()=>new BackupCaptureScheduleRunner($schedules(),$catalog(),$jobs(),$producer(),$resolve,$authorize);
    $past=$dialect==='postgresql'?"clock_timestamp()-interval '1 second'":"CURRENT_TIMESTAMP(6)-INTERVAL 1 SECOND";
    $due=fn()=>$pdo->prepare("UPDATE shared_backup_capture_schedules SET next_run_at=$past WHERE application_id=? AND environment=?")->execute(array_values($base));
    $expire=fn()=>$pdo->prepare("UPDATE shared_backup_capture_schedules SET lease_until=$past WHERE application_id=? AND environment=?")->execute(array_values($base));
    try{
        $config=$base+compact('profileId')+['intervalSeconds'=>300,'enabled'=>false,'expectedRevision'=>0];
        rejected(fn()=>$schedules()->configure(array_replace($config,['intervalSeconds'=>299])),'Invalid backup capture schedule');
        check($schedules()->configure($config)&&!$schedules2()->configure($config)&&$schedules()->claim($base)===null,'create and disable');
        check($schedules()->read($base)['enabled']===false,'disabled read');
        check($schedules()->configure(array_replace($config,['enabled'=>true,'expectedRevision'=>1,'initialDelaySeconds'=>3600])),'enable delayed');
        check(!$schedules2()->configure(array_replace($config,['enabled'=>true,'expectedRevision'=>1]))&&$schedules()->claim($base)===null,'CAS and delay');
        $due();
        $pdo->beginTransaction();
        $q=$pdo->prepare('SELECT revision FROM shared_backup_capture_schedules WHERE application_id=? AND environment=? FOR UPDATE');
        $q->execute(array_values($base));$q->closeCursor();
        check($schedules()->claim($base)===null,'skip locked schedule');
        $pdo->rollBack();
        $stale=$schedules()->claim($base);
        check($stale!==null&&$stale['revision']===2&&$stale['attempts']===1&&$schedules2()->claim($base)===null,'exclusive claim');
        rejected(fn()=>$schedules()->settle($stale+['queued'=>true]),'no durable delivery job');
        check(!$schedules()->configure(array_replace($config,['expectedRevision'=>2])),'no reconfigure unfinished');
        check($catalog()->reserveId($base+['backupId'=>$stale['backupId'],'targets'=>$targets]),'reserve interrupted attempt');
        $expire();$fresh=$schedules2()->claim($base);
        check($fresh['backupId']===$stale['backupId']&&$fresh['leaseToken']!==$stale['leaseToken']&&$fresh['attempts']===2,'reclaim expired');
        check(!$schedules()->active($stale)&&!$schedules()->settle($stale+['queued'=>false])&&$schedules()->replaceReserved($stale)===null,'stale fencing');
        check($schedules2()->settle($fresh+['queued'=>false]),'delayed retry');$due();
        $denyEnqueue=true;$failed=$runner()->tick($base);$denyEnqueue=false;
        check($failed['status']==='retry'&&$failed['backupId']!==$stale['backupId']&&$opens===1,'new ID and retry after pin');
        $status=$schedules()->read($base);
        check($status['activeBackupId']===$failed['backupId']&&$status['lastAbandonedBackupId']===$stale['backupId']&&!array_key_exists('leaseToken',$status),'metadata only');
        check($catalog()->read($base+['backupId'=>$stale['backupId']])['state']==='reserved'&&$catalog()->read($base+['backupId'=>$failed['backupId']])['state']==='pinned','old reservation retained and new pin saved');
        check($jobs()->read($base+['backupId'=>$failed['backupId']])===null&&$runner()->tick($base)['status']==='idle','no queue yet');
        $due();$queued=$runner()->tick($base);
        check($queued['status']==='queued'&&$queued['backupId']===$failed['backupId']&&$opens===1,'reconcile pinned without recapture');
        check($jobs()->read($base+['backupId'=>$queued['backupId']])['state']==='pending','durable queue');
        $status=$schedules()->read($base);
        check($status['enabled']===true&&$status['activeBackupId']===null&&$status['lastQueuedBackupId']===$queued['backupId']&&$status['attempts']===0&&str_ends_with($status['nextRunAt'],'Z')&&strtotime($status['nextRunAt'])-strtotime($status['lastQueuedAt'])>=299,'next interval and UTC');
        check($runner()->tick($base)['status']==='idle','not immediately due');
        $due();$next=$schedules()->claim($base);check($next['backupId']!==$queued['backupId'],'new interval');
        $producer()->capture($base+['backupId'=>$next['backupId']]+$plan());$jobs()->enqueue($base+['backupId'=>$next['backupId']]);$expire();
        $recovered=$runner()->tick($base);
        check($recovered['status']==='queued'&&$recovered['backupId']===$next['backupId']&&$opens===2,'recover after enqueue');
        check($schedules()->configure(array_replace($config,['expectedRevision'=>2])),'pause');
        $due();check($runner()->tick($base)['status']==='idle'&&$schedules()->read($base)['revision']===3&&$schedules()->claim(array_replace($base,['environment'=>'other']))===null,'paused and scope isolation');
        $allowed=false;rejected(fn()=>$runner()->tick($base),'denied');
    }finally{
        if($pdo->inTransaction())$pdo->rollBack();
        foreach(['shared_backup_capture_schedules','shared_backup_delivery_jobs','shared_backup_retry_spool','shared_backup_catalog'] as $table)$pdo->prepare("DELETE FROM $table WHERE application_id=?")->execute([$base['applicationId']]);
    }
    echo "Capture schedules $dialect passed\n";
}
