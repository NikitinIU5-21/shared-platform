<?php
declare(strict_types=1);
require_once __DIR__.'/control-key-provider.php';
require_once __DIR__.'/../src/BackupControlKeyEnvelope.php';
$revoked=false;$version=1;
$c=$scope+['snapshotId'=>str_repeat('a',64),'generation'=>1];
$e=new SharedPlatform\Backup\BackupControlKeyEnvelope($p);
$plain='synthetic snapshot';
$old=$e->encrypt($c,$plain);
$version=2;$next=$e->encrypt($c,$plain);
if($e->decrypt($c,$old)!==$plain||$e->decrypt($c,$next)!==$plain)throw new RuntimeException('Rotation failed');
foreach([0,12,13,20,32,strlen($old)-1] as $i){
    $bad=$old;$bad[$i]=chr(ord($bad[$i])^1);
    $reject(fn()=>$e->decrypt($c,$bad));
}
$reject(fn()=>$e->decrypt(array_replace($c,['generation'=>2]),$old));
$reject(fn()=>$e->decrypt(array_replace($c,['environment'=>'other']),$old));
$revoked=true;$reject(fn()=>$e->decrypt($c,$old));
if($e->decrypt($c,$next)!==$plain)throw new RuntimeException('Active key failed');
