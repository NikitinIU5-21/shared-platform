<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../src/MediaMetadataStore.php';
require __DIR__.'/../src/PdoMediaMetadataStore.php';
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
    if(!is_string($target['dsn'])||$target['dsn']==='')throw new RuntimeException('Both MySQL and PostgreSQL test DSNs are required');
    $pdo=new PDO($target['dsn'],$target['user'],$target['password'],[
        PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false
    ]);
    $pdo->exec($target['driver']==='mysql'
        ?"CREATE TABLE IF NOT EXISTS shared_media_objects (application_id VARBINARY(256) NOT NULL, object_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, owner_id VARBINARY(256) NOT NULL, mime_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, size_bytes BIGINT UNSIGNED NOT NULL, width INT UNSIGNED NOT NULL, height INT UNSIGNED NOT NULL, key_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, created_at BIGINT UNSIGNED NOT NULL, status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'active', PRIMARY KEY(application_id,object_id)) ENGINE=InnoDB"
        :"CREATE TABLE IF NOT EXISTS shared_media_objects (application_id varchar(256) NOT NULL, object_id varchar(36) NOT NULL, owner_id varchar(256) NOT NULL, mime_type varchar(32) NOT NULL, size_bytes bigint NOT NULL, width integer NOT NULL, height integer NOT NULL, key_id varchar(128) NOT NULL, created_at bigint NOT NULL, status varchar(16) NOT NULL DEFAULT 'active', PRIMARY KEY(application_id,object_id))");
    applySql($pdo,$target['migration']);
    $store=new PdoMediaMetadataStore($pdo);$app='media-it-'.bin2hex(random_bytes(8));
    $id='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';
    $metadata=['applicationId'=>$app,'objectId'=>$id,'ownerId'=>'user-1','mimeType'=>'image/webp','sizeBytes'=>1234,
        'width'=>100,'height'=>200,'keyId'=>'media-key-1','createdAt'=>1700000000,'status'=>'active'];
    try{
        metadataCheck($store->insert($metadata));
        metadataCheck(!$store->insert($metadata));
        metadataCheck($store->find($app,$id)===$metadata);
        metadataCheck($store->find('other-app',$id)===null);
        metadataCheck(!$store->markDeleting($app,$id,'wrong-owner'));
        metadataCheck($store->markDeleting($app,$id,'user-1'));
        metadataCheck($store->markDeleting($app,$id,'user-1'));
        metadataCheck(($store->find($app,$id)['status']??null)==='deleting');
        metadataCheck(!$store->delete($app,$id,'wrong-owner'));
        metadataCheck($store->delete($app,$id,'user-1'));
        metadataCheck(!$store->delete($app,$id,'user-1'));
        metadataCheck($store->find($app,$id)===null);
        try{$store->insert(array_merge($metadata,['objectId'=>'../../escape']));throw new RuntimeException('Invalid object ID accepted');}
        catch(InvalidArgumentException){}
        try{$store->insert(array_merge($metadata,['sizeBytes'=>0]));throw new RuntimeException('Invalid size accepted');}
        catch(InvalidArgumentException){}
    }finally{
        $pdo->prepare('DELETE FROM shared_media_objects WHERE application_id=?')->execute([$app]);
    }
}
echo "MySQL and PostgreSQL media metadata stores passed\n";
