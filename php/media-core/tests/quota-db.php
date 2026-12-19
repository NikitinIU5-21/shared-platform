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
