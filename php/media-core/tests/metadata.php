<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../../security-core/src/Envelope.php';
require __DIR__.'/../../security-core/src/KeyProvider.php';
require __DIR__.'/../src/MediaObjectStore.php';
require __DIR__.'/../src/FilesystemMediaObjectStore.php';
require __DIR__.'/../src/MediaService.php';
require __DIR__.'/../src/MediaRotationStore.php';
require __DIR__.'/../src/MediaRotation.php';
require __DIR__.'/../src/PdoMediaRotationStore.php';
require __DIR__.'/../src/MediaMetadataStore.php';
require __DIR__.'/../src/PdoMediaMetadataStore.php';
require __DIR__.'/../src/MediaHoldStore.php';
require __DIR__.'/../src/MediaHolds.php';
require __DIR__.'/../src/PdoMediaHoldStore.php';
use SharedPlatform\Media\MediaHolds;
use SharedPlatform\Media\PdoMediaHoldStore;
use SharedPlatform\Media\PdoMediaMetadataStore;
function metadataCheck(bool $ok):void{if(!$ok)throw new RuntimeException('PDO media metadata test failed');}
function applySql(PDO $pdo,string $path):void{
    foreach(explode(';',(string)file_get_contents($path)) as $sql){$sql=trim($sql);if($sql!=='')$pdo->exec($sql);}
}
$targets=[
    ['dsn'=>getenv('TEST_MYSQL_DSN'),'user'=>getenv('TEST_MYSQL_USER'),'password'=>getenv('TEST_MYSQL_PASSWORD'),
        'migration'=>__DIR__.'/../../../database/mysql/008_media.sql','driver'=>'mysql'],
    ['dsn'=>getenv('TEST_PG_DSN'),'user'=>getenv('TEST_PG_USER'),'password'=>getenv('TEST_PG_PASSWORD'),
        'migration'=>__DIR__.'/../../../database/postgresql/008_media.sql','driver'=>'pgsql']
];
foreach($targets as $target){
    if(!is_string($target['dsn'])||$target['dsn']===''||!is_string($target['user'])||!is_string($target['password']))
        throw new RuntimeException('Both MySQL and PostgreSQL test DSNs are required');
    $pdo=new PDO($target['dsn'],$target['user'],$target['password'],[
        PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false
    ]);
    if($target['driver']==='mysql'){
        $exists=(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_media_objects'")->fetchColumn()>0;
    }else{
        $present=$pdo->query("SELECT to_regclass('public.shared_media_objects') IS NOT NULL")->fetchColumn();
        $exists=$present===true||$present===1||$present==='1'||$present==='t';
    }
    if(!$exists)applySql($pdo,$target['migration']);
    $held=$target['driver']==='mysql'?(int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='shared_media_holds'")->fetchColumn()>0:in_array($pdo->query("SELECT to_regclass('public.shared_media_holds') IS NOT NULL")->fetchColumn(),[true,1,'1','t'],true);
    if(!$held)applySql($pdo,dirname($target['migration']).'/014_media_holds.sql');
    $schema=$target['driver']==='mysql'?'DATABASE()':"'public'";
    if(!(int)$pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=$schema AND table_name='shared_media_objects' AND column_name='rotation_target_key_id'")->fetchColumn())applySql($pdo,dirname($target['migration']).'/017_media_rotation.sql');
    $store=new PdoMediaMetadataStore($pdo);$app='media-it-'.bin2hex(random_bytes(8));
    $id='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';
    $metadata=['applicationId'=>$app,'objectId'=>$id,'ownerId'=>'user-1','mimeType'=>'image/webp','sizeBytes'=>1234,
        'width'=>100,'height'=>200,'keyId'=>'media-key-1','createdAt'=>1700000000,'status'=>'active'];
    try{
        metadataCheck($store->insert($metadata));
        metadataCheck(!$store->insert($metadata));
        metadataCheck($store->find($app,$id)===$metadata);
        metadataCheck($store->find('other-app',$id)===null);
        $holds=new MediaHolds($app,new PdoMediaHoldStore($pdo),static fn($c)=>$c['context']==='admin');
        $input=['objectId'=>$id,'context'=>'admin'];
        $h1=$holds->place($input);$h2=$holds->place($input);
        metadataCheck(count($holds->list($input))===2);
        metadataCheck(!$store->markDeleting($app,$id,'user-1'));
        foreach(["UPDATE shared_media_objects SET status='deleting'","DELETE FROM shared_media_objects"] as $sql){
            $blocked=false;try{$pdo->prepare($sql.' WHERE application_id=? AND object_id=?')->execute([$app,$id]);}catch(PDOException $e){$blocked=str_starts_with($e->getCode(),'23');}metadataCheck($blocked);
        }
        metadataCheck($holds->release($input+['holdId'=>$h1['holdId']]));
        metadataCheck(!$store->markDeleting($app,$id,'user-1'));
        metadataCheck($holds->release($input+['holdId'=>$h2['holdId']]));
        metadataCheck(!$store->markDeleting($app,$id,'wrong-owner'));
        metadataCheck($store->markDeleting($app,$id,'user-1'));
        metadataCheck($store->markDeleting($app,$id,'user-1'));
        metadataCheck(($store->find($app,$id)['status']??null)==='deleting');
        metadataCheck($holds->place($input)===null);
        metadataCheck(!$store->delete($app,$id,'wrong-owner'));
        metadataCheck($store->delete($app,$id,'user-1'));
        metadataCheck(!$store->delete($app,$id,'user-1'));
        metadataCheck($store->find($app,$id)===null);
        try{$store->insert(array_merge($metadata,['objectId'=>'../../escape']));throw new RuntimeException('Invalid object ID accepted');}
        catch(InvalidArgumentException){}
        try{$store->insert(array_merge($metadata,['sizeBytes'=>0]));throw new RuntimeException('Invalid size accepted');}
        catch(InvalidArgumentException){}

        $root=sys_get_temp_dir().'/media-rotation-'.bin2hex(random_bytes(8));$other=$app.'-other';
        try{
            $files=new \SharedPlatform\Media\FilesystemMediaObjectStore($root);
            $old=str_repeat(chr(21),32);$next=str_repeat(chr(22),32);
            $keys=static fn($k)=>new \SharedPlatform\Security\KeyProvider($k,static fn($id)=>$id==='old'?$old:($id==='new'?$next:null));
            $bytes=hex2bin('89504e470d0a1a0a000102030405');
            $processor=static fn($c)=>['bytes'=>$bytes,'mimeType'=>'image/png','width'=>1,'height'=>1,'reencoded'=>true,'metadataRemoved'=>true];
            $service=static fn($a,$k)=>new \SharedPlatform\Media\MediaService($a,$files,$store,$keys($k),$processor,static fn($c)=>$c['actorId']===$c['ownerId']);
            $before=$service($app,'old')->upload('u','u',$bytes);$after=$service($app,'new');
            $held=$service($app,'old')->upload('u','u',$bytes);$foreign=$service($other,'old')->upload('u','u',$bytes);
            $h=$holds->place(['objectId'=>$held['objectId'],'context'=>'admin']);
            $rotationStore=new \SharedPlatform\Media\PdoMediaRotationStore($pdo);
            $allow=static fn($c)=>$c['context']==='worker';
            $rotation=new \SharedPlatform\Media\MediaRotation($app,$rotationStore,$files,$files->replace(...),$keys('new'),$allow);
            $input=['sourceKeyId'=>'old','limit'=>1,'context'=>'worker'];
            $denied=false;try{$rotation->runBatch(array_replace($input,['context'=>'guest']));}catch(RuntimeException $e){$denied=str_contains($e->getMessage(),'forbidden');}metadataCheck($denied);
            $interrupted=new \SharedPlatform\Media\MediaRotation($app,$rotationStore,$files,static function($a,$id,$e)use($files){$files->replace($a,$id,$e);throw new RuntimeException('simulated crash after replacement');},$keys('new'),$allow);
            $failed=false;try{$interrupted->runBatch($input);}catch(RuntimeException $e){$failed=str_contains($e->getMessage(),'simulated crash');}metadataCheck($failed);
            $pending=$store->find($app,$before['objectId']);
            metadataCheck($pending['keyId']==='old'&&$pending['rotationTargetKeyId']==='new'&&$files->get($app,$before['objectId'])['keyId']==='new');
            metadataCheck($after->get('u',$before['objectId'])['bytes']===$bytes&&$after->get('guest',$before['objectId'])===null);
            metadataCheck($rotation->runBatch($input)===['rotated'=>1,'remaining'=>1]);
            $done=$store->find($app,$before['objectId']);metadataCheck($done['keyId']==='new'&&!isset($done['rotationTargetKeyId'])&&$done['createdAt']===$before['createdAt']);
            metadataCheck($rotation->runBatch($input)===['rotated'=>0,'remaining'=>1]&&$files->get($other,$foreign['objectId'])['keyId']==='old');
            metadataCheck($holds->release(['objectId'=>$held['objectId'],'holdId'=>$h['holdId'],'context'=>'admin']));
            metadataCheck($rotation->runBatch($input)===['rotated'=>1,'remaining'=>0]);
            metadataCheck($after->delete('u',$before['objectId'])&&$after->delete('u',$held['objectId'])&&$service($other,'old')->delete('u',$foreign['objectId']));
        }finally{
            $pdo->prepare('DELETE FROM shared_media_holds WHERE application_id=?')->execute([$other]);
            $pdo->prepare('DELETE FROM shared_media_objects WHERE application_id=?')->execute([$other]);
            if(is_dir($root)){
                $iter=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
                foreach($iter as $path){if($path->isDir())rmdir($path->getPathname());else unlink($path->getPathname());}rmdir($root);
            }
        }
    }finally{
        $pdo->prepare('DELETE FROM shared_media_holds WHERE application_id=?')->execute([$app]);
        $pdo->prepare('DELETE FROM shared_media_objects WHERE application_id=?')->execute([$app]);
    }
}
echo "MySQL and PostgreSQL media metadata stores passed\n";

foreach(['PdoMediaQuotaStore','PdoMediaMaintenanceBarrier','MediaQuotaAudit','MediaQuotaReverseAudit','MediaQuotaRecoveryPlan','MediaQuotaObjectVerifier','MediaQuotaRepair'] as $class)require_once __DIR__.'/../src/'.$class.'.php';
foreach($targets as $target){
 $factory=fn()=>new PDO($target['dsn'],$target['user'],$target['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
 $pdo=$factory();$app='audit-'.bin2hex(random_bytes(8));$owner='owner';
 $root=sys_get_temp_dir().'/quota-audit-'.bin2hex(random_bytes(8));
 $files=new SharedPlatform\Media\FilesystemMediaObjectStore($root);
 $meta=new PdoMediaMetadataStore($pdo);$quota=new SharedPlatform\Media\PdoMediaQuotaStore($pdo);
 $barrier=new SharedPlatform\Media\PdoMediaMaintenanceBarrier($factory);
 $bytes=hex2bin('89504e470d0a1a0a000102030405');
 $keys=new SharedPlatform\Security\KeyProvider('test',fn()=>str_repeat(chr(42),32));
 $service=new SharedPlatform\Media\MediaService($app,$files,$meta,$keys,fn()=>['bytes'=>$bytes,'mimeType'=>'image/png','width'=>1,'height'=>1,'reencoded'=>true,'metadataRemoved'=>true],fn()=>true,maintenanceBarrier:$barrier);
 $live=null;
 try{
  $live=$service->upload($owner,$owner,$bytes);
  $verify=new SharedPlatform\Media\MediaQuotaObjectVerifier($app,fn($a,$id)=>$meta->find($a,$id),fn($a,$id)=>$files->get($a,$id),fn($id)=>$keys->getKey($id),fn($s)=>$s['actor']==='admin');
  $request=['ownerId'=>$owner,'objectId'=>$live['objectId'],'actor'=>'admin'];
  metadataCheck($verify->verify($request)['authenticated']===true);
  $denied=false;try{$verify->verify(array_merge($request,['actor'=>'guest']));}catch(RuntimeException $e){$denied=true;}metadataCheck($denied);
  $envelope=$files->get($app,$live['objectId']);
  $bad=$envelope;$tag=base64_decode($bad['tag'],true);$tag[0]=chr(ord($tag[0])^1);$bad['tag']=base64_encode($tag);
  metadataCheck($files->replace($app,$live['objectId'],$bad));
  $rejected=false;try{$verify->verify($request);}catch(Throwable $e){$rejected=true;}finally{metadataCheck($files->replace($app,$live['objectId'],$envelope));}
  metadataCheck($rejected);
  metadataCheck($verify->verify($request)['authenticated']===true);
  $audit=new SharedPlatform\Media\MediaQuotaAudit($app,fn($s)=>$quota->listEntries($s),fn($a,$id)=>$meta->find($a,$id),fn($a,$id)=>$files->get($a,$id),fn()=>true,fn()=>true);
  $reverse=new SharedPlatform\Media\MediaQuotaReverseAudit($app,fn($s)=>$meta->listOwnerIdsPage($s),fn($a,$id)=>$meta->find($a,$id),fn($s)=>$quota->findEntry($s),fn()=>true,fn()=>true);
  $plan=new SharedPlatform\Media\MediaQuotaRecoveryPlan($app,$barrier,fn($r)=>$audit->run($r),fn($r)=>$reverse->run($r),fn()=>true,fn()=>false,fn($r)=>$verify->verify($r));
  $r=$plan->run(['ownerId'=>$owner,'actor'=>'admin']);
  metadataCheck($r['candidates'][0]['authenticated']===true&&$r['repairAuthorized']===false);
  metadataCheck($files->replace($app,$live['objectId'],$bad));
  $failed=false;try{$plan->run(['ownerId'=>$owner,'actor'=>'admin']);}catch(Throwable $e){$failed=true;}finally{metadataCheck($files->replace($app,$live['objectId'],$envelope));}
  metadataCheck($failed);
  metadataCheck(count($r['candidates'])===1&&$r['candidates'][0]['category']==='metadata_without_quota');
  metadataCheck($r['estimate']['potentialBytes']===strlen($bytes)&&$r['repairPerformed']===false);
  metadataCheck($quota->usage(['applicationId'=>$app,'ownerId'=>$owner])===['objects'=>0,'bytes'=>0]);
  metadataCheck($service->get($owner,$live['objectId'])!==null);
  $events=[];$auditAvailable=false;
  $repair=new SharedPlatform\Media\MediaQuotaRepair($app,$barrier,$quota,fn($r)=>$verify->verify($r),fn($r)=>$r['actor']==='admin',fn()=>false,audit:function($event)use(&$events,&$auditAvailable){if(!$auditAvailable)return false;$events[]=$event['phase'];return true;});
  $req=$request+['approved'=>true];
  $denied=false;try{$repair->run($request);}catch(RuntimeException $e){$denied=true;}metadataCheck($denied);
  $failed=false;try{$repair->run($req);}catch(RuntimeException $e){$failed=str_contains($e->getMessage(),'audit unavailable');}metadataCheck($failed);
  metadataCheck($quota->usage(['applicationId'=>$app,'ownerId'=>$owner])===['objects'=>0,'bytes'=>0]);
  $auditAvailable=true;
  metadataCheck($repair->run($req)['changed']===true);
  metadataCheck($repair->run($req)['changed']===false);
  metadataCheck($events===['started','committed']);
  metadataCheck($quota->usage(['applicationId'=>$app,'ownerId'=>$owner])===['objects'=>1,'bytes'=>strlen($bytes)]);
  metadataCheck($quota->release(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$live['objectId']]));
 }finally{
  if($live!==null)$service->delete($owner,$live['objectId']);
  $it=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
  foreach($it as $entry){if($entry->isDir())rmdir($entry->getPathname());else unlink($entry->getPathname());}rmdir($root);
 }
}
