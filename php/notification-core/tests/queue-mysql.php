<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../src/NotificationService.php';
require __DIR__.'/../../security-core/src/EnvelopeRotation.php';
require __DIR__.'/../src/NotificationRotationStore.php';
require __DIR__.'/../src/NotificationRotation.php';
require __DIR__.'/../src/PdoNotificationRotationStore.php';
require __DIR__.'/../src/NotificationQueueStore.php';
require __DIR__.'/../src/NotificationLookupInventoryStore.php';
require __DIR__.'/../src/NotificationLookupInventory.php';
require __DIR__.'/../src/PdoNotificationLookupInventoryStore.php';
require __DIR__.'/../src/NotificationQueue.php';
require __DIR__.'/../src/PdoNotificationQueueStore.php';
require __DIR__.'/../src/NotificationPreferenceStore.php';
require __DIR__.'/../src/NotificationPreferences.php';
require __DIR__.'/../src/PdoNotificationPreferenceStore.php';
require __DIR__.'/../src/NotificationWorker.php';
require __DIR__.'/../src/NotificationHoldStore.php';
require __DIR__.'/../src/NotificationHolds.php';
require __DIR__.'/../src/PdoNotificationHoldStore.php';
use SharedPlatform\Notification\NotificationHolds;
use SharedPlatform\Notification\PdoNotificationHoldStore;
require __DIR__.'/../../auth-core/src/AccountLifecycleStore.php';
require __DIR__.'/../../auth-core/src/AccountLifecycle.php';
require __DIR__.'/../../auth-core/src/PersonalSnapshotStore.php';
require __DIR__.'/../../auth-core/src/PdoAccountLifecycleStore.php';
require __DIR__.'/../../auth-core/src/RetentionStore.php';
require __DIR__.'/../../auth-core/src/RetentionRunner.php';
require __DIR__.'/../../auth-core/src/PdoRetentionStore.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
require __DIR__.'/../../auth-core/src/ArchiveRotationStore.php';
require __DIR__.'/../../auth-core/src/ArchiveRotation.php';
require __DIR__.'/../../auth-core/src/PdoArchiveRotationStore.php';
require __DIR__.'/../../auth-core/src/ExportArchiveStore.php';
require __DIR__.'/../../auth-core/src/ExportArchive.php';
require __DIR__.'/../../auth-core/src/PdoExportArchiveStore.php';
use SharedPlatform\Security\KeyProvider;
require __DIR__.'/../../auth-core/src/StreamExportStore.php';
require __DIR__.'/../../auth-core/src/StreamExport.php';
require __DIR__.'/../../auth-core/src/PdoStreamExportStore.php';
use SharedPlatform\Auth\StreamExport;
use SharedPlatform\Auth\PdoStreamExportStore;
use SharedPlatform\Auth\ExportArchive;
use SharedPlatform\Auth\PdoExportArchiveStore;
use SharedPlatform\Auth\RetentionRunner;
use SharedPlatform\Auth\PdoRetentionStore;
require __DIR__.'/../../auth-core/src/AccountCleanupStore.php';
require __DIR__.'/../../auth-core/src/AccountCleanup.php';
require __DIR__.'/../../auth-core/src/PdoAccountCleanupStore.php';
require __DIR__.'/../../media-core/src/MediaObjectStore.php';
use SharedPlatform\Auth\AccountLifecycle;
use SharedPlatform\Auth\PdoAccountLifecycleStore;
use SharedPlatform\Auth\AccountCleanup;
use SharedPlatform\Auth\PdoAccountCleanupStore;
use SharedPlatform\Media\MediaObjectStore;
use SharedPlatform\Notification\NotificationPreferences;
use SharedPlatform\Notification\PdoNotificationPreferenceStore;
use SharedPlatform\Notification\NotificationWorker;
use SharedPlatform\Notification\NotificationService;
use SharedPlatform\Notification\NotificationQueue;
use SharedPlatform\Notification\PdoNotificationQueueStore;
function mysqlQueueCheck(bool $ok):void{if(!$ok)throw new RuntimeException('MySQL notification queue integration failed');}
$dsn=getenv('TEST_MYSQL_DSN');
if(!$dsn)throw new RuntimeException('TEST_MYSQL_DSN required');
$pdo=new PDO($dsn,getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$exists=$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_notification_jobs'")->fetchColumn();
if((int)$exists===0)$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/006_notification_queue.sql'));
$historyColumn=$pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='shared_notification_jobs' AND column_name='owner_digest'")->fetchColumn();
if((int)$historyColumn===0)$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/008_notification_history.sql'));
$prefTable=$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_notification_preferences'")->fetchColumn();
if((int)$prefTable===0)$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/009_notification_preferences.sql'));
$holdTable=$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_notification_holds'")->fetchColumn();
if(!(int)$holdTable)$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/013_notification_holds.sql'));
$app='queue-it-'.bin2hex(random_bytes(8));$key=str_repeat("\x33",32);$lookup=str_repeat("\x44",32);
$queue=new NotificationQueue(new PdoNotificationQueueStore($pdo),$app,'key-1',static fn($id)=>$id==='key-1'?$key:null,$lookup,['email'=>'smtp-primary','webpush'=>'webpush-primary'],['email'=>500,'webpush'=>500]);
$service=new NotificationService('Queue Test',[],'ru');
$message=static fn(string $to,string $title)=>$service->prepare(['channel'=>'email','to'=>$to,'kind'=>'reminder','data'=>['title'=>$title,'body'=>'Завтра тренировка в 10:00']]);
$first=$queue->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'user-a','message'=>$message('same@example.test','One')]);
$duplicate=$queue->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'user-a','message'=>$message('same@example.test','One')]);
$second=$queue->enqueue(['idempotencyKey'=>'event-2','ownerId'=>'user-a','message'=>$message('same@example.test','Two')]);
$other=$queue->enqueue(['idempotencyKey'=>'event-3','ownerId'=>'user-b','message'=>$message('other@example.test','Other')]);
$pdo->prepare('UPDATE shared_notification_jobs SET available_at_ms=0,created_at_ms=CASE job_id WHEN ? THEN 1 WHEN ? THEN 2 WHEN ? THEN 3 ELSE created_at_ms END WHERE application_id=?')->execute([$first['jobId'],$second['jobId'],$other['jobId'],$app]);
mysqlQueueCheck(!$first['duplicate']&&$duplicate['duplicate']&&$first['jobId']===$duplicate['jobId']);
$q=$pdo->prepare('SELECT payload_envelope,status,rate_key FROM shared_notification_jobs WHERE application_id=? AND job_id=?');$q->execute([$app,$first['jobId']]);$stored=$q->fetch(PDO::FETCH_ASSOC);
mysqlQueueCheck($stored['status']==='queued'&&!str_contains($stored['payload_envelope'],'same@example.test')&&!str_contains($stored['payload_envelope'],'Завтра тренировка'));
$claim1=$queue->claim();mysqlQueueCheck($claim1['jobId']===$first['jobId']&&$claim1['message']['destination']==='same@example.test');
$claimOther=$queue->claim();mysqlQueueCheck($claimOther['jobId']===$other['jobId']);
mysqlQueueCheck($queue->acknowledge($claim1)&&$queue->acknowledge($claimOther)&&$queue->claim()===null);
$q->execute([$app,$second['jobId']]);$secondRow=$q->fetch(PDO::FETCH_ASSOC);
$pdo->prepare('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=0 WHERE application_id=? AND rate_key=?')->execute([$app,$secondRow['rate_key']]);
$pdo->prepare('UPDATE shared_notification_jobs SET available_at_ms=0 WHERE application_id=? AND job_id=?')->execute([$app,$second['jobId']]);
$claim2=$queue->claim();mysqlQueueCheck($claim2['jobId']===$second['jobId']);
mysqlQueueCheck($queue->retry($claim2,'provider_busy',30));
$pdo->prepare('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=0 WHERE application_id=? AND rate_key=?')->execute([$app,$secondRow['rate_key']]);
$pdo->prepare('UPDATE shared_notification_jobs SET available_at_ms=0 WHERE application_id=? AND job_id=?')->execute([$app,$second['jobId']]);
$claim2again=$queue->claim();mysqlQueueCheck($claim2again['jobId']===$second['jobId']&&$claim2again['attempts']===2);
mysqlQueueCheck($queue->fail($claim2again,'test_terminal'));
$q2=$pdo->prepare('SELECT status,attempts,last_error_code FROM shared_notification_jobs WHERE application_id=? AND job_id=?');$q2->execute([$app,$second['jobId']]);$final=$q2->fetch(PDO::FETCH_ASSOC);
mysqlQueueCheck($final['status']==='failed'&&(int)$final['attempts']===2&&$final['last_error_code']==='test_terminal');
$pdo->prepare('UPDATE shared_notification_jobs SET updated_at_ms=CASE job_id WHEN ? THEN 1 WHEN ? THEN 2 ELSE updated_at_ms END WHERE application_id=?')->execute([$first['jobId'],$second['jobId'],$app]);
$history1=$queue->listHistory('user-a',1);
mysqlQueueCheck(count($history1['items'])===1&&$history1['items'][0]['jobId']===$second['jobId']&&$history1['items'][0]['status']==='failed'&&$history1['nextCursor']!==null);
$history2=$queue->listHistory('user-a',1,$history1['nextCursor']);
mysqlQueueCheck(count($history2['items'])===1&&$history2['items'][0]['jobId']===$first['jobId']&&$history2['nextCursor']===null&&!isset($history2['items'][0]['destination'])&&!isset($history2['items'][0]['body']));
$historyB=$queue->listHistory('user-b');
mysqlQueueCheck(count($historyB['items'])===1&&$historyB['items'][0]['jobId']===$other['jobId']);
$ownerDigest=$pdo->prepare('SELECT owner_digest FROM shared_notification_jobs WHERE application_id=? AND job_id=?');$ownerDigest->execute([$app,$first['jobId']]);$ownerHash=$ownerDigest->fetchColumn();
mysqlQueueCheck(is_string($ownerHash)&&preg_match('/\A[a-f0-9]{64}\z/D',$ownerHash)===1&&$ownerHash!=='user-a');
$pending=$queue->enqueue(['idempotencyKey'=>'event-pending','ownerId'=>'user-a','message'=>$message('pending@example.test','Pending')]);
$pdo->prepare('UPDATE shared_notification_jobs SET updated_at_ms=0 WHERE application_id=? AND job_id=?')->execute([$app,$pending['jobId']]);
mysqlQueueCheck($queue->pruneHistory(3,1)===1&&$queue->pruneHistory(3,10)===1);
$afterPrune=$queue->listHistory('user-a');
mysqlQueueCheck(count($afterPrune['items'])===1&&$afterPrune['items'][0]['jobId']===$pending['jobId']&&$afterPrune['items'][0]['status']==='queued');
$pendingClaim=$queue->claim();mysqlQueueCheck($pendingClaim['jobId']===$pending['jobId']&&$queue->acknowledge($pendingClaim));
try{$queue->listHistory('user-a',1,'not-a-valid-cursor');throw new RuntimeException('Invalid history cursor accepted');}catch(InvalidArgumentException){}
$pushRef=str_repeat('b',64);
$pushMessage=['channel'=>'webpush','destination'=>$pushRef,'subject'=>'MySportDiary','body'=>'Workout reminder','kind'=>'reminder'];
$push=$queue->enqueue(['idempotencyKey'=>'webpush-event-1','message'=>$pushMessage]);
$pushClaim=$queue->claim();
mysqlQueueCheck($pushClaim['jobId']===$push['jobId']&&$pushClaim['message']['channel']==='webpush'&&$pushClaim['message']['destination']===$pushRef);
mysqlQueueCheck($queue->acknowledge($pushClaim));
$preferenceStore=new PdoNotificationPreferenceStore($pdo);
$preferences=new NotificationPreferences($preferenceStore,$app,$lookup);
$sends=0;$worker=new NotificationWorker($queue,['email'=>static function(array $m)use(&$sends):bool{$sends++;return true;}],$preferences);
$add=static fn(string $id,?string $ownerId,string $kind='reminder')=>$queue->enqueue(['idempotencyKey'=>$id,'ownerId'=>$ownerId,'message'=>['channel'=>'email','destination'=>$id.'@example.test','subject'=>'Test','body'=>'Test','kind'=>$kind]]);
$preferences->set('user-a','channel:email',true);$preferences->set('user-a','kind:reminder',true);
$add('prefs-denied','user-a');$preferences->set('user-a','kind:reminder',false);
mysqlQueueCheck($worker->runOnce()['status']==='failed'&&$sends===0);
mysqlQueueCheck(count(array_filter($queue->listHistory('user-a')['items'],static fn($r)=>$r['lastErrorCode']==='preferences_disabled'&&$r['status']==='failed'))===1);
$preferences->set('user-a','kind:reminder',true);
$add('prefs-allowed','user-a');mysqlQueueCheck($worker->runOnce()['status']==='sent');
$add('prefs-other','user-b');mysqlQueueCheck($worker->runOnce()['status']==='failed');
$add('prefs-ownerless',null);mysqlQueueCheck($worker->runOnce()['status']==='failed');
$add('prefs-security','user-b','password_changed');mysqlQueueCheck($worker->runOnce()['status']==='sent'&&$sends===2);
$otherApp=new NotificationPreferences($preferenceStore,$app.'-other',$lookup);
mysqlQueueCheck($otherApp->get('user-a')['channel:email']===false);
mysqlQueueCheck((new NotificationPreferences($preferenceStore,$app,$lookup))->get('user-a')['kind:reminder']===true);
echo "MySQL notification queue integration passed\n";

$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/001_sessions.sql'));
foreach(['shared_auth_accounts'=>'002_accounts_profiles.sql','shared_auth_deletion_requests'=>'010_account_lifecycle.sql','shared_media_objects'=>'008_media.sql'] as $table=>$file){
    $s=$pdo->prepare('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?');$s->execute([$table]);
    if(!(int)$s->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/'.$file));
}
$ca='cleanup-'.bin2hex(random_bytes(8));$cb=$ca.'-other';$owner='owner';$otherOwner='other-owner';
$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$ca,$owner]);
$qFor=static fn($a)=>new NotificationQueue(new PdoNotificationQueueStore($pdo),$a,'k1',static fn($id)=>$key,$lookup,['email'=>'smtp'],['email'=>0]);
$cq=$qFor($ca);$oq=$qFor($cb);
$enq=static fn($q,$id,$o)=>$q->enqueue(['idempotencyKey'=>$id,'ownerId'=>$o,'message'=>$message($id.'@example.test','Test')]);
$enq($cq,'processing',$owner);$processing=$cq->claim();
$enq($cq,'owned1',$owner);$enq($cq,'owned2',$owner);$enq($cq,'other',$otherOwner);$enq($oq,'otherapp',$owner);
$prefFor=static fn($a)=>new NotificationPreferences($preferenceStore,$a,$lookup);
foreach([[$ca,$owner],[$ca,$otherOwner],[$cb,$owner]] as [$a,$o])$prefFor($a)->set($o,'channel:email',true);
$ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'];$otherId='10000000-0000-4000-8000-000000000003';
$mediaRows=[[$ca,$owner,$ids[0]],[$ca,$owner,$ids[1]],[$ca,$otherOwner,$otherId],[$cb,$owner,$ids[0]]];
$objects=new class implements MediaObjectStore {
    public array $bytes=[];public bool $offline=true;
    public function put(string $a,string $i,array $e):bool{$this->bytes[$a.':'.$i]=true;return true;}
    public function get(string $a,string $i):?array{return null;}
    public function delete(string $a,string $i):bool{if($this->offline)throw new RuntimeException('offline');unset($this->bytes[$a.':'.$i]);return true;}
};
foreach($mediaRows as [$a,$o,$i]){
    $pdo->prepare("INSERT INTO shared_media_objects(application_id,owner_id,object_id,mime_type,size_bytes,width,height,key_id,created_at) VALUES(?,?,?,'image/png',1,1,1,'key',1)")->execute([$a,$o,$i]);$objects->put($a,$i,[]);
}
$allowed=false;$auth=static fn($c)=>$c['context']==='worker';
$cleanup=new AccountCleanup($ca,$lookup,new PdoAccountCleanupStore($pdo),$objects,$auth,static function($c)use(&$allowed):bool{return $allowed;});
$lifecycle=new AccountLifecycle($ca,new PdoAccountLifecycleStore($pdo),$auth,static fn($c)=>$cleanup->canErase($c));
$s=$pdo->prepare('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?');$s->execute(['shared_export_archives']);
if(!(int)$s->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/011_export_archives.sql'));
$archiveStore=new PdoExportArchiveStore($pdo);$keyProvider=new KeyProvider('k1',static fn($id)=>$key);
$archive=new ExportArchive($ca,$archiveStore,$keyProvider,static fn($c)=>$c['context']==='worker',[
    'auth'=>static fn($c)=>[ExportArchive::jsonEntry('profile.json',['name'=>'Synthetic export secret'])],
    'media'=>ExportArchive::ownedMedia($archiveStore,static function($actor,$objectId)use($owner,$ids){
        mysqlQueueCheck($actor===$owner&&in_array($objectId,$ids,true));return ['objectId'=>$objectId,'mimeType'=>'image/png','bytes'=>'x'];
    })
]);
$denied=false;try{$archive->create($owner,'guest');}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}mysqlQueueCheck($denied);
$ar1=$archive->create($owner,'worker');$ar2=$archive->create($owner,'worker');
$downloaded=$archive->download($owner,$ar1['archiveId'],'worker');
mysqlQueueCheck(strlen($downloaded['bytes'])===$ar1['sizeBytes']&&str_contains($downloaded['bytes'],'Synthetic export secret'));
mysqlQueueCheck(str_contains($downloaded['bytes'],'media/'.$ids[0].'.png')&&!str_contains($downloaded['bytes'],$otherId));
mysqlQueueCheck($archive->download($otherOwner,$ar1['archiveId'],'worker')===null);
$s=$pdo->prepare('SELECT envelope FROM shared_export_archives WHERE application_id=? AND archive_id=?');$s->execute([$ca,$ar1['archiveId']]);mysqlQueueCheck(!str_contains($s->fetchColumn(),'Synthetic export secret'));
$pdo->prepare('UPDATE shared_export_archives SET created_at=1,expires_at=61 WHERE application_id=? AND archive_id=?')->execute([$ca,$ar1['archiveId']]);
mysqlQueueCheck($archive->download($owner,$ar1['archiveId'],'worker')===null&&$archive->prune('worker',1)===1);
$s=$pdo->prepare('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?');$s->execute(['shared_stream_exports']);
if(!(int)$s->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/012_stream_exports.sql'));
$streamStore=new PdoStreamExportStore($pdo);
$stream=new StreamExport($ca,$streamStore,$keyProvider,static fn($c)=>$c['context']==='worker',[
    'app'=>static function($c):Generator{yield ['name'=>'large.bin','bytes'=>str_repeat('A',2*1048576)];},
    'media'=>StreamExport::ownedMedia($streamStore,static function($actor,$objectId)use($owner,$ids){
        mysqlQueueCheck($actor===$owner&&in_array($objectId,$ids,true));return ['objectId'=>$objectId,'mimeType'=>'image/png','bytes'=>'x'];
    })
]);
$large=$stream->create($owner,'worker');mysqlQueueCheck($large['chunkCount']===3);
$streamDownload=$stream->download($owner,$large['archiveId'],'worker');$streamBytes=0;
foreach($streamDownload['body'] as $part)$streamBytes+=strlen($part);
mysqlQueueCheck($streamBytes===$large['sizeBytes']&&$stream->download($otherOwner,$large['archiveId'],'worker')===null);
$rotationNext=str_repeat(chr(82),32);$rotationTarget='archive-k2';
$rotationKeys=new KeyProvider($rotationTarget,static fn($k)=>$k==='k1'?$key:($k===$rotationTarget?$rotationNext:null));
$onlyNew=new KeyProvider($rotationTarget,static fn($k)=>$k===$rotationTarget?$rotationNext:null);
$rotationStore=new \SharedPlatform\Auth\PdoArchiveRotationStore($pdo);
$rotation=new \SharedPlatform\Auth\ArchiveRotation($ca,$rotationStore,$rotationKeys,static fn($c)=>$c['context']==='worker');
$cfg=['sourceKeyId'=>'k1','limit'=>1,'context'=>'worker'];
$before=$archive->download($owner,$ar2['archiveId'],'worker')['bytes'];
$streamHash=static function($reader)use($owner,$large){$d=$reader->download($owner,$large['archiveId'],'worker');$h=hash_init('sha256');foreach($d['body'] as $part)hash_update($h,$part);return hash_final($h);};
$original=$streamHash($stream);
$foreign=new ExportArchive($cb,$archiveStore,$keyProvider,static fn($c)=>true,['app'=>static fn($c)=>[ExportArchive::jsonEntry('x.json',['a'=>1])]]);
$pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$cb,$owner]);
$foreignRow=$foreign->create($owner,'worker');
$denied=false;try{$rotation->runBatch(array_replace($cfg,['kind'=>'archives','context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}mysqlQueueCheck($denied);
$missing=new \SharedPlatform\Auth\ArchiveRotation($ca,$rotationStore,$onlyNew,static fn($c)=>true);
$failed=false;try{$missing->runBatch($cfg+['kind'=>'archives']);}catch(RuntimeException $e){$failed=str_contains($e->getMessage(),'key unavailable');}mysqlQueueCheck($failed);
mysqlQueueCheck($rotation->countRemaining($cfg+['kind'=>'archives'])===1);
mysqlQueueCheck($rotation->runBatch($cfg+['kind'=>'archives'])===['rotated'=>1,'remaining'=>0]);
mysqlQueueCheck($rotation->runBatch($cfg+['kind'=>'stream_chunks'])===['rotated'=>1,'remaining'=>2]);
$reader=static fn($k)=>new StreamExport($ca,$streamStore,$k,static fn($c)=>true,['app'=>static function($c):Generator{yield from [];}]);
mysqlQueueCheck($streamHash($reader($rotationKeys))===$original);
mysqlQueueCheck($rotation->runBatch($cfg+['kind'=>'stream_seals'])===['rotated'=>1,'remaining'=>0]);
mysqlQueueCheck($rotation->runBatch(array_replace($cfg,['kind'=>'stream_chunks','limit'=>2]))===['rotated'=>2,'remaining'=>0]);
mysqlQueueCheck($streamHash($reader($onlyNew))===$original);
$newReader=new ExportArchive($ca,$archiveStore,$onlyNew,static fn($c)=>true,['app'=>static fn($c)=>[]]);
$result=$newReader->download($owner,$ar2['archiveId'],'worker');mysqlQueueCheck($result['bytes']===$before&&$result['expiresAt']===$ar2['expiresAt']);
mysqlQueueCheck($newReader->download($otherOwner,$ar2['archiveId'],'worker')===null);
$s=$pdo->prepare('SELECT envelope FROM shared_export_archives WHERE application_id=? AND archive_id=?');$s->execute([$cb,$foreignRow['archiveId']]);mysqlQueueCheck(json_decode($s->fetchColumn(),true,16,JSON_THROW_ON_ERROR)['keyId']==='k1');
$pdo->prepare('DELETE FROM shared_export_archives WHERE application_id=? AND archive_id=?')->execute([$cb,$foreignRow['archiveId']]);
$abandoned=str_repeat('f',64);$streamStore->begin(['applicationId'=>$ca,'subjectId'=>$owner,'archiveId'=>$abandoned,'ttlSeconds'=>60]);
mysqlQueueCheck($stream->download($owner,$abandoned,'worker')===null);
$pdo->prepare('UPDATE shared_stream_exports SET created_at=1,expires_at=61 WHERE application_id=? AND archive_id=?')->execute([$ca,$abandoned]);
mysqlQueueCheck($stream->prune('worker',1)===1);
$s=$pdo->prepare("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_media_holds'");$s->execute();
if(!(int)$s->fetchColumn())foreach(explode(';',file_get_contents(__DIR__.'/../../../database/mysql/014_media_holds.sql')) as $sql){if(trim($sql)!=='')$pdo->exec($sql);}
$pdo->prepare('INSERT INTO shared_media_holds(application_id,object_id,hold_id,created_at) VALUES(?,?,?,1)')->execute([$ca,$ids[1],str_repeat('a',64)]);
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_preservation_holds'")->fetchColumn())$pdo->exec(file_get_contents(__DIR__.'/../../../database/mysql/015_auth_holds.sql'));
if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_auth_deletion_progress'")->fetchColumn())foreach(explode(';',file_get_contents(__DIR__.'/../../../database/mysql/016_deletion_orchestrator.sql')) as $sql){if(trim($sql)!=='')$pdo->exec($sql);}
$req=$lifecycle->beginDeletion($owner,'worker');
mysqlQueueCheck($stream->download($owner,$large['archiveId'],'worker')===null);
mysqlQueueCheck($archive->download($owner,$ar2['archiveId'],'worker')===null);
$blocked=false;try{$archive->create($owner,'worker');}catch(RuntimeException $e){$blocked=str_contains($e->getMessage(),'account unavailable');}mysqlQueueCheck($blocked);$input=['subjectId'=>$owner,'requestId'=>$req['requestId'],'context'=>'worker','limit'=>1];
mysqlQueueCheck($cleanup->runBatch($input)['reason']==='policy_or_barrier_pending');
$allowed=true;
$stale=false;try{$cleanup->runBatch(array_replace($input,['requestId'=>str_repeat('0',64)]));}catch(RuntimeException $e){$stale=str_contains($e->getMessage(),'Stale');}mysqlQueueCheck($stale);
$denied=false;try{$cleanup->runBatch(array_replace($input,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}mysqlQueueCheck($denied);
$failed=false;try{$cleanup->runBatch($input);}catch(RuntimeException $e){$failed=$e->getMessage()==='offline';}mysqlQueueCheck($failed);
$s=$pdo->prepare('SELECT status FROM shared_media_objects WHERE application_id=? AND object_id=?');$s->execute([$ca,$ids[0]]);mysqlQueueCheck($s->fetchColumn()==='deleting');
mysqlQueueCheck(!$cleanup->canErase($input));$objects->offline=false;
$b=$cleanup->runBatch($input);mysqlQueueCheck($b['jobsRemoved']===1&&$b['mediaRemoved']===1&&!$b['complete']);
$s=$pdo->prepare('SELECT status FROM shared_media_objects WHERE application_id=? AND object_id=?');$s->execute([$ca,$ids[1]]);mysqlQueueCheck($s->fetchColumn()==='active');
mysqlQueueCheck($cleanup->runBatch($input)['mediaRemoved']===0&&!$cleanup->canErase($input));
$pdo->prepare('DELETE FROM shared_media_holds WHERE application_id=? AND object_id=?')->execute([$ca,$ids[1]]);
$b=$cleanup->runBatch($input);mysqlQueueCheck($b['mediaRemoved']===1&&$b['remaining']===['jobs'=>1,'preferences'=>0,'media'=>0]);
mysqlQueueCheck(!$lifecycle->finalizeDeletion($owner,$req['requestId'],'worker')['erased']);
$holdStore=new PdoNotificationHoldStore($pdo);$holds=new NotificationHolds($ca,$holdStore,static fn($c)=>$c['context']==='worker');
$holdInput=['jobId'=>$processing['jobId'],'context'=>'worker'];
mysqlQueueCheck($holds->place($holdInput)===null);
mysqlQueueCheck($cq->fail($processing,'account_deleted'));
$denied=false;try{$holds->place(array_replace($holdInput,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}mysqlQueueCheck($denied);
$h1=$holds->place($holdInput);$h2=$holds->place($holdInput);
mysqlQueueCheck(count($holds->list($holdInput))===2);
mysqlQueueCheck(!$holdStore->release(['applicationId'=>$cb,'jobId'=>$processing['jobId'],'holdId'=>$h1['holdId']]));
$restricted=false;try{$pdo->prepare('DELETE FROM shared_notification_jobs WHERE application_id=? AND job_id=?')->execute([$ca,$processing['jobId']]);}catch(PDOException $e){$restricted=$e->getCode()==='23000';}mysqlQueueCheck($restricted);
mysqlQueueCheck(!$cleanup->runBatch($input)['complete']&&!$lifecycle->finalizeDeletion($owner,$req['requestId'],'worker')['erased']);
mysqlQueueCheck($holds->release($holdInput+['holdId'=>$h1['holdId']])&&!$cleanup->runBatch($input)['complete']);
mysqlQueueCheck($holds->release($holdInput+['holdId'=>$h2['holdId']])&&$cleanup->runBatch($input)['complete']);
mysqlQueueCheck(count($cq->listHistory($otherOwner)['items'])===1&&count($oq->listHistory($owner)['items'])===1);
mysqlQueueCheck($prefFor($ca)->get($otherOwner)['channel:email']&&$prefFor($cb)->get($owner)['channel:email']);
mysqlQueueCheck(count($objects->bytes)===2&&isset($objects->bytes[$ca.':'.$otherId],$objects->bytes[$cb.':'.$ids[0]]));
mysqlQueueCheck($lifecycle->finalizeDeletion($owner,$req['requestId'],'worker')['erased']);
$s=$pdo->prepare('SELECT COUNT(*) FROM shared_export_archives WHERE application_id=? AND archive_id=?');$s->execute([$ca,$ar2['archiveId']]);mysqlQueueCheck((int)$s->fetchColumn()===0);
$s=$pdo->prepare('SELECT COUNT(*) FROM shared_stream_export_chunks WHERE application_id=? AND archive_id=?');$s->execute([$ca,$large['archiveId']]);mysqlQueueCheck((int)$s->fetchColumn()===0);
$terminal=$enq($oq,'old-terminal',$owner);
$pdo->prepare("UPDATE shared_notification_jobs SET status='sent',sent_at_ms=1,updated_at_ms=1 WHERE application_id=? AND job_id=?")->execute([$cb,$terminal['jobId']]);
$pdo->prepare("UPDATE shared_notification_jobs SET updated_at_ms=1 WHERE application_id=? AND status='queued'")->execute([$cb]);
$retention=new RetentionRunner($cb,new PdoRetentionStore($pdo),['notification_history'=>1],static fn($c)=>true,static fn($c)=>true);
$otherHolds=new NotificationHolds($cb,$holdStore,static fn($c)=>true);$heldJob=['jobId'=>$terminal['jobId']];$h3=$otherHolds->place($heldJob);
mysqlQueueCheck($retention->runBatch('notification_history','worker')['removed']===0&&$oq->pruneHistory(3,10)===0);
mysqlQueueCheck($otherHolds->release($heldJob+['holdId'=>$h3['holdId']]));
mysqlQueueCheck($retention->runBatch('notification_history','worker')['removed']===1);
mysqlQueueCheck(count($oq->listHistory($owner)['items'])===1&&count($cq->listHistory($otherOwner)['items'])===1);
echo "MySQL account cleanup and retention integration passed\n";

foreach(['shared_telegram_attempts'=>'004_telegram_links.sql','shared_max_attempts'=>'005_max_links.sql'] as $table=>$file){
    $s=$pdo->prepare('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?');$s->execute([$table]);
    if(!(int)$s->fetchColumn())foreach(explode(';',file_get_contents(__DIR__.'/../../../database/mysql/'.$file)) as $sql){if(trim($sql)!=='')$pdo->exec($sql);}
}
$a=$app.'-rotate';$b=$a.'-other';$subject=bin2hex(random_bytes(16));$old=str_repeat(chr(71),32);$next=str_repeat(chr(72),32);$source='old-R';$target='new-R';
$keys=new KeyProvider($target,static fn($k)=>$k===$source?$old:($k===$target?$next:null));
$rotate=new \SharedPlatform\Notification\NotificationRotation($a,new \SharedPlatform\Notification\PdoNotificationRotationStore($pdo),$keys,static fn($c)=>$c['context']==='worker');
$enc=static fn($app,$owner,$object,$v)=>json_encode(\SharedPlatform\Security\Envelope::encrypt($v,$old,$source,['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$object]),JSON_THROW_ON_ERROR);
$dec=static fn($e,$owner,$object)=>\SharedPlatform\Security\Envelope::decrypt(json_decode($e,true,16,JSON_THROW_ON_ERROR),$next,$target,['applicationId'=>$a,'ownerId'=>$owner,'objectId'=>$object]);
$j1=str_repeat('1',64);$j2=str_repeat('2',64);
foreach([$a,$b] as $appScope){
    $pdo->prepare("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES(?,?,'active',1,1)")->execute([$appScope,$subject]);
    foreach([[$j1,'queued'],[$j2,'processing']] as [$j,$status]){
        $pdo->prepare("INSERT INTO shared_notification_jobs(application_id,job_id,idempotency_digest,channel,kind,rate_key,min_interval_ms,payload_envelope,status,max_attempts,available_at_ms,lease_token,lease_until_ms,created_at_ms,updated_at_ms) VALUES(?,?,?,'email','system',?,0,?,?,3,1,?,?,1,7)")->execute([$appScope,$j,$j,$j,$enc($appScope,'notification-queue',$j,'synthetic'),$status,$status==='processing'?str_repeat('3',64):null,$status==='processing'?100:null]);
    }
    foreach(['telegram','max'] as $channel)foreach(['123','456'] as $bot){
        $col=$channel==='telegram'?'chat':'user';$attempt=str_repeat('4',64);$e=$enc($appScope,$subject,$channel.':'.$bot.':'.$attempt,'123456');
        $pdo->prepare("INSERT INTO shared_{$channel}_bindings(application_id,bot_id,subject_id,attempt_id,{$col}_digest,{$col}_envelope,linked_at) VALUES(?,?,?,?,?,?,7)")->execute([$appScope,$bot,$subject,$attempt,$attempt,$e]);
        $pdo->prepare("INSERT INTO shared_{$channel}_attempts(application_id,bot_id,subject_id,attempt_id,session_digest,issued_at,expires_at,window_started_at,issue_count,attempts_left,{$col}_digest,{$col}_envelope,code_digest) VALUES(?,?,?,?,?,1,601,1,1,5,?,?,?)")->execute([$appScope,$bot,$subject,$attempt,$attempt,$attempt,$e,$attempt]);
    }
}
$input=['kind'=>'queue','sourceKeyId'=>$source,'context'=>'worker','limit'=>1];
$denied=false;try{$rotate->runBatch(array_replace($input,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}mysqlQueueCheck($denied);
mysqlQueueCheck($rotate->runBatch($input)===['rotated'=>1,'remaining'=>1]);
mysqlQueueCheck($rotate->runBatch($input)===['rotated'=>0,'remaining'=>1]);
$s=$pdo->prepare('SELECT payload_envelope,status,updated_at_ms FROM shared_notification_jobs WHERE application_id=? AND job_id=?');$s->execute([$a,$j1]);$r=$s->fetch(PDO::FETCH_ASSOC);
mysqlQueueCheck($dec($r['payload_envelope'],'notification-queue',$j1)==='synthetic'&&$r['status']==='queued'&&(int)$r['updated_at_ms']===7);
$pdo->prepare("UPDATE shared_notification_jobs SET status='retry',lease_token=NULL,lease_until_ms=NULL WHERE application_id=? AND job_id=?")->execute([$a,$j2]);
mysqlQueueCheck($rotate->runBatch($input)===['rotated'=>1,'remaining'=>0]);
$s->execute([$b,$j1]);mysqlQueueCheck(json_decode($s->fetch(PDO::FETCH_ASSOC)['payload_envelope'],true,16,JSON_THROW_ON_ERROR)['keyId']===$source);
foreach(['telegram','max'] as $channel)foreach(['bindings','attempts'] as $type){
    $col=$channel==='telegram'?'chat':'user';$table='shared_'.$channel.'_'.$type;$kind=$channel.'_'.$type;
    mysqlQueueCheck($rotate->runBatch(array_replace($input,['kind'=>$kind,'botId'=>'123']))===['rotated'=>1,'remaining'=>0]);
    $s=$pdo->prepare("SELECT {$col}_envelope AS e,{$col}_digest AS d FROM $table WHERE application_id=? AND bot_id='123' AND subject_id=?");$s->execute([$a,$subject]);$r=$s->fetch(PDO::FETCH_ASSOC);
    mysqlQueueCheck($dec($r['e'],$subject,$channel.':123:'.str_repeat('4',64))==='123456'&&$r['d']===str_repeat('4',64));
    mysqlQueueCheck($rotate->countRemaining(array_replace($input,['kind'=>$kind,'botId'=>'456']))===1);
}
echo "MySQL notification rotation integration passed\n";

$a=$app.'-domain-keys';$b=$a.'-other';$ownerKey=str_repeat(chr(112),32);$idemKey=str_repeat(chr(113),32);$rateMaterial=str_repeat(chr(114),32);
$resolver=static fn($id)=>$id==='key-1'?$key:null;
$q=new NotificationQueue(new PdoNotificationQueueStore($pdo),$a,'key-1',$resolver,$lookup,['email'=>'smtp-primary'],['email'=>1000],5,$ownerKey,$idemKey,$rateMaterial);
$first=$q->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'owner-a','message'=>$message('same@example.test','One')]);
$dup=$q->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'owner-a','message'=>$message('same@example.test','One')]);
mysqlQueueCheck($dup['duplicate']&&$dup['jobId']===$first['jobId']);
$q->enqueue(['idempotencyKey'=>'event-2','message'=>$message('other@example.test','Two')]);
$d=static fn($k,...$parts)=>hash_hmac('sha256',implode("\0",$parts),$k);
$s=$pdo->prepare('SELECT owner_digest,idempotency_digest,rate_key FROM shared_notification_jobs WHERE application_id=? AND job_id=?');$s->execute([$a,$first['jobId']]);$r=$s->fetch(PDO::FETCH_ASSOC);
mysqlQueueCheck($r===['owner_digest'=>$d($ownerKey,'notification-owner-v1',$a,'owner-a'),'idempotency_digest'=>$d($idemKey,'notification-idempotency-v1',$a,'event-1'),'rate_key'=>$d($rateMaterial,'notification-rate-v1',$a,'smtp-primary','email','same@example.test')]);
$prefs=new NotificationPreferences(new PdoNotificationPreferenceStore($pdo),$a,$ownerKey);
$prefs->set('owner-a','channel:email',true);$prefs->set('owner-b','kind:reminder',true);
mysqlQueueCheck(count($q->listHistory('owner-a')['items'])===1&&count($q->listHistory('owner-b')['items'])===0);
$claimed=$q->claim();mysqlQueueCheck($claimed!==null);
$foreign=new NotificationQueue(new PdoNotificationQueueStore($pdo),$b,'key-1',$resolver,$lookup,['email'=>'smtp-primary'],['email'=>1000],5,$ownerKey,$idemKey,$rateMaterial);
$foreign->enqueue(['idempotencyKey'=>'event-1','ownerId'=>'foreign','message'=>$message('foreign@example.test','Other')]);
$inventory=new \SharedPlatform\Notification\NotificationLookupInventory($a,$ownerKey,new \SharedPlatform\Notification\PdoNotificationLookupInventoryStore($pdo),static fn($c)=>$c['context']==='worker');
$denied=false;try{$inventory->inspect(['ownerIds'=>['owner-a'],'context'=>'guest']);}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}mysqlQueueCheck($denied);
$invalid=false;try{$inventory->inspect(['ownerIds'=>['owner-a','owner-a'],'context'=>'worker']);}catch(InvalidArgumentException $e){$invalid=true;}mysqlQueueCheck($invalid);
mysqlQueueCheck($inventory->inspect(['ownerIds'=>[],'context'=>'worker'])===['jobs'=>2,'processing'=>1,'ownerless'=>1,'preferences'=>2,'owners'=>2,'unknownOwners'=>2,'rateBuckets'=>1]);
mysqlQueueCheck($inventory->inspect(['ownerIds'=>['owner-a'],'context'=>'worker'])['unknownOwners']===1);
mysqlQueueCheck($inventory->inspect(['ownerIds'=>['owner-a','owner-b'],'context'=>'worker'])['unknownOwners']===0);
$wrong=new \SharedPlatform\Notification\NotificationLookupInventory($a,$lookup,new \SharedPlatform\Notification\PdoNotificationLookupInventoryStore($pdo),static fn($c)=>true);
mysqlQueueCheck($wrong->inspect(['ownerIds'=>['owner-a','owner-b']])['unknownOwners']===2);
mysqlQueueCheck($q->acknowledge($claimed)&&$inventory->inspect(['ownerIds'=>['owner-a','owner-b'],'context'=>'worker'])['processing']===0);
echo "MySQL notification HMAC inventory passed\n";
