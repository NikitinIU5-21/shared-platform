<?php
declare(strict_types=1);
require __DIR__.'/../src/PdoMediaQuotaStore.php';
use SharedPlatform\Media\PdoMediaQuotaStore;
function verifyQuota(PDO $pdo,string $app):void{
 $store=new PdoMediaQuotaStore($pdo);$owner='owner';$id='object-1';
 $r=['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id,'estimatedBytes'=>40,'maxObjects'=>2,'maxBytes'=>100];
 if(!$store->reserve($r)||$store->reserve($r))throw new RuntimeException('Reservation semantics failed');
 if(!$store->commit(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id,'actualBytes'=>35,'maxBytes'=>100]))throw new RuntimeException('Commit failed');
 if(!$store->commit(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id,'actualBytes'=>35,'maxBytes'=>100]))throw new RuntimeException('Idempotent commit failed');
 if($store->commit(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id,'actualBytes'=>36,'maxBytes'=>100]))throw new RuntimeException('Conflicting commit accepted');
 if($store->findEntry(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id])!==['objectId'=>$id,'sizeBytes'=>35,'state'=>'committed'])throw new RuntimeException('Exact quota lookup failed');
 if($store->findEntry(['applicationId'=>$app,'ownerId'=>'Owner','objectId'=>$id])!==null)throw new RuntimeException('Quota lookup isolation failed');
 $u=$store->usage(['applicationId'=>$app,'ownerId'=>$owner]);if($u!==['objects'=>1,'bytes'=>35])throw new RuntimeException('Usage mismatch');
 $page=$store->listEntries(['applicationId'=>$app,'ownerId'=>$owner,'limit'=>1]);if($page['done']!==true||count($page['entries'])!==1||$page['entries'][0]!==['objectId'=>$id,'sizeBytes'=>35,'state'=>'committed'])throw new RuntimeException('Quota inventory mismatch');
 if($store->usage(['applicationId'=>$app,'ownerId'=>'Owner'])!==['objects'=>0,'bytes'=>0])throw new RuntimeException('Owner isolation failed');
 if(!$store->release(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id])||!$store->release(['applicationId'=>$app,'ownerId'=>$owner,'objectId'=>$id]))throw new RuntimeException('Release failed');
 if($store->listEntries(['applicationId'=>$app,'ownerId'=>$owner,'limit'=>1])['entries']!==[])throw new RuntimeException('Released quota entry remains in inventory');
}
$dsn=getenv('TEST_MYSQL_DSN');if($dsn){$pdo=new PDO($dsn,getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);$sql=file_get_contents(__DIR__.'/../../../database/mysql/040_media_quotas.sql');foreach(explode(';',$sql) as $q)if(trim($q)!=='')$pdo->exec($q);verifyQuota($pdo,'php-mysql-'.bin2hex(random_bytes(8)));}
$dsn=getenv('TEST_PG_DSN');if($dsn){$pdo=new PDO($dsn,getenv('TEST_PG_USER'),getenv('TEST_PG_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);$sql=file_get_contents(__DIR__.'/../../../database/postgresql/040_media_quotas.sql');$pdo->exec($sql);verifyQuota($pdo,'php-pg-'.bin2hex(random_bytes(8)));}
echo "PHP PDO media quota tests passed\n";

require __DIR__.'/../src/PdoMediaMaintenanceBarrier.php';
foreach(['MYSQL','PG'] as $engine){
 $dsn=getenv('TEST_'.$engine.'_DSN');if(!$dsn)continue;
 $factory=fn()=>new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $a=new SharedPlatform\Media\PdoMediaMaintenanceBarrier($factory);
 $b=new SharedPlatform\Media\PdoMediaMaintenanceBarrier($factory);
 $id='php-barrier-'.bin2hex(random_bytes(8));
 $a->withMaintenance($id,function($lease)use($b,$id){
  if(!$lease['assertHeld']())throw new RuntimeException('Lease missing');
  $called=false;$denied=false;
  try{$b->withMutation($id,function()use(&$called){$called=true;});}catch(RuntimeException $e){if(!str_contains($e->getMessage(),'busy'))throw $e;$denied=true;}
  if($called||!$denied)throw new RuntimeException('Maintenance exclusion failed');
  $b->withMutation($id.'-other',fn()=>true);
 });
 if($b->withMutation($id,fn()=>42)!==42)throw new RuntimeException('Barrier release failed');
}
echo "PHP maintenance barrier tests passed\n";

require __DIR__.'/media.php';
foreach(['MYSQL','PG'] as $engine){
 $dsn=getenv('TEST_'.$engine.'_DSN');if(!$dsn)continue;
 $factory=fn()=>new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $barrier=new SharedPlatform\Media\PdoMediaMaintenanceBarrier($factory);
 $app='php-service-'.bin2hex(random_bytes(8));
 $svc=new SharedPlatform\Media\MediaService($app,$objectStore,$metadataStore,$keys,
 static fn(array $p):array=>['bytes'=>$p['bytes'],'mimeType'=>'image/jpeg','width'=>2,'height'=>2,'reencoded'=>true,'metadataRemoved'=>true],
 static fn(array $p):bool=>true,maintenanceBarrier:$barrier);
 $m=$svc->upload('user-1','user-1',$input);
 $barrier->withMaintenance($app,function()use($svc,$input,$m){
  mediaReject(fn()=>$svc->upload('user-1','user-1',$input));
  mediaReject(fn()=>$svc->delete('user-1',$m['objectId']));
  mediaCheck($svc->get('user-1',$m['objectId'])!==null);
 });
 mediaCheck($svc->delete('user-1',$m['objectId']));
}

foreach(['MYSQL','PG'] as $engine){
 $dsn=getenv('TEST_'.$engine.'_DSN');if(!$dsn)continue;
 $factory=fn()=>new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $session=null;
 $barrier=new SharedPlatform\Media\PdoMediaMaintenanceBarrier(function()use($factory,&$session){return $session=$factory();});
 $id='php-loss-'.bin2hex(random_bytes(8));$entered=false;$failed=false;
 try{
  $barrier->withMaintenance($id,function($lease)use(&$session,$engine,&$entered){
   $lease['assertHeld']();$entered=true;
   // Simulate loss of the actual session's lock, without killing other sessions.
   $session->query($engine==='PG'?'SELECT pg_advisory_unlock_all()':'SELECT RELEASE_ALL_LOCKS()')->closeCursor();
   return 'must not succeed';
  });
 }catch(RuntimeException $e){$failed=true;}
 if(!$entered||!$failed)throw new RuntimeException('Lost PHP maintenance lock reported success');
 $session=null;
 $fresh=new SharedPlatform\Media\PdoMediaMaintenanceBarrier($factory);
 if($fresh->withMutation($id,fn()=>true)!==true)throw new RuntimeException('PHP barrier reacquisition failed');
}

require __DIR__.'/../src/MediaQuotaRecoveryPlan.php';
foreach(['MYSQL','PG'] as $engine){
 $dsn=getenv('TEST_'.$engine.'_DSN');if(!$dsn)continue;
 $factory=fn()=>new PDO($dsn,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $barrier=new SharedPlatform\Media\PdoMediaMaintenanceBarrier($factory);
 $page=fn($entries)=>['entries'=>$entries,'done'=>true,'nextAfter'=>null,'repairPerformed'=>false];
 $planner=new SharedPlatform\Media\MediaQuotaRecoveryPlan('plan-'.bin2hex(random_bytes(8)),$barrier,
 fn()=>$page([['objectId'=>'orphan','category'=>'orphan_quota_entry']]),
 fn()=>$page([['objectId'=>'new','category'=>'metadata_without_quota','metadataSizeBytes'=>40],['objectId'=>'held','category'=>'metadata_without_quota','metadataSizeBytes'=>90]]),
 fn($s)=>$s['actor']==='admin',fn($s)=>$s['objectId']==='held');
 $r=$planner->run(['ownerId'=>'owner','actor'=>'admin']);
 mediaCheck($r['estimate']===['potentialObjects'=>1,'potentialBytes'=>40,'unestimated'=>1,'complete'=>false]);
 mediaCheck($r['repairAuthorized']===false&&$r['candidates'][2]['disposition']==='protected');
 mediaReject(fn()=>$planner->run(['ownerId'=>'owner','actor'=>'guest']));
}

require __DIR__.'/../src/MediaQuotaAudit.php';
$rows=[['objectId'=>'a','state'=>'reserved','sizeBytes'=>40],['objectId'=>'b','state'=>'committed','sizeBytes'=>20],['objectId'=>'c','state'=>'committed','sizeBytes'=>10]];
$audit=new SharedPlatform\Media\MediaQuotaAudit('app',fn()=>['entries'=>$rows,'done'=>true,'nextAfter'=>null],
 fn($app,$id)=>$id==='b'?null:['applicationId'=>$app,'ownerId'=>'owner','objectId'=>$id,'sizeBytes'=>$id==='a'?40:10,'status'=>'active'],
 fn($app,$id)=>$id==='a'?['version'=>1]:null,fn()=>true,fn()=>true);
$r=$audit->run(['ownerId'=>'owner']);
mediaCheck(array_column($r['entries'],'category')===['reservation_commit_pending','orphan_quota_entry','missing_object']);
mediaCheck($r['repairPerformed']===false&&$r['retirementAuthorized']===false);

require __DIR__.'/../src/MediaQuotaObjectVerifier.php';
$ctx=['applicationId'=>'app','ownerId'=>'owner','objectId'=>'object'];
$key=str_repeat(chr(42),32);$plain='synthetic';
$env=SharedPlatform\Security\Envelope::encrypt($plain,$key,'test',$ctx);
$meta=$ctx+['keyId'=>'test','status'=>'active','sizeBytes'=>strlen($plain)];
$v=new SharedPlatform\Media\MediaQuotaObjectVerifier('app',function()use(&$meta){return $meta;},function()use(&$env){return $env;},fn()=>$key,fn($s)=>$s['actor']==='admin');
$req=['ownerId'=>'owner','objectId'=>'object','actor'=>'admin'];
mediaCheck($v->verify($req)['authenticated']===true);
mediaReject(fn()=>$v->verify(array_replace($req,['actor'=>'guest'])));
$meta['sizeBytes']++;mediaReject(fn()=>$v->verify($req));$meta['sizeBytes']--;
$env['tag']=base64_encode(str_repeat(chr(0),16));mediaReject(fn()=>$v->verify($req));
