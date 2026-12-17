<?php
declare(strict_types=1);
require __DIR__.'/../src/PdoKeyInventory.php';
use SharedPlatform\Security\PdoKeyInventory;
if(!getenv('TEST_MYSQL_DSN'))throw new RuntimeException('TEST_MYSQL_DSN required');
$pdo=new PDO(getenv('TEST_MYSQL_DSN'),getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
$app=bin2hex(random_bytes(16));$other=bin2hex(random_bytes(16));
try{
    $account=$pdo->prepare('INSERT INTO shared_auth_accounts(application_id,subject_id,created_at,updated_at) VALUES(?,?,0,0)');
    $profile=$pdo->prepare('INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES(?,?,1,?,0)');
    foreach([[$app,'a','old'],[$app,'b','OLD'],[$app,'c',null],[$app,'d',9],[$app,'e','bad key'],[$other,'a','old']] as [$a,$s,$k]){
        $account->execute([$a,$s]);$profile->execute([$a,$s,json_encode($k===null?(object)[]:['keyId'=>$k],JSON_THROW_ON_ERROR)]);
    }
    $pdo->prepare("INSERT INTO shared_media_objects(application_id,owner_id,object_id,mime_type,size_bytes,width,height,key_id,created_at,rotation_target_key_id) VALUES(?,'a',UUID(),'image/png',1,1,1,'OLD',1,'old')")->execute([$app]);
    $inventory=new PdoKeyInventory($pdo,fn($scope)=>$scope['applicationId']===$app);
    try{$inventory->inspect($other,'old');throw new LogicException('Expected denial');}catch(RuntimeException $e){if($e->getMessage()!=='Key inventory denied')throw $e;}
    $expected=['coverage'=>'partial','authenticated'=>false,'counts'=>[['source'=>'profiles','total'=>'5','matches'=>'1','unknown'=>'3'],['source'=>'contacts','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'notificationJobs','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'telegramBindings','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'telegramAttempts','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'maxBindings','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'maxAttempts','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'exportArchives','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'streamSeals','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'streamChunks','total'=>'0','matches'=>'0','unknown'=>'0'],['source'=>'mediaCurrent','total'=>'1','matches'=>'0','unknown'=>'0'],['source'=>'mediaPending','total'=>'1','matches'=>'1','unknown'=>'0']]];
    if($inventory->inspect($app,'old')!==$expected)throw new RuntimeException('Inventory counts differ');
}finally{$pdo->prepare('DELETE FROM shared_media_objects WHERE application_id=?')->execute([$app]);$pdo->prepare('DELETE FROM shared_auth_accounts WHERE application_id IN (?,?)')->execute([$app,$other]);}
