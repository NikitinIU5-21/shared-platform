<?php
declare(strict_types=1);
foreach(['SnapshotHeader','Catalog','DeliveryJobs','PassportJobs','Schedule','Retention','Drills','Holds','Audit','SnapshotWire'] as $name)require_once __DIR__.'/../src/BackupControl'.$name.'.php';
use SharedPlatform\Backup\BackupControlSnapshotWire as Wire;
$a=str_repeat('a',64);$b=str_repeat('b',64);
$v=['schemaVersion'=>1,'applicationId'=>'app','environment'=>'test','snapshotId'=>$a,'generation'=>1,'previousDigest'=>null,'createdAt'=>1,'catalog'=>[],'deliveryJobs'=>[],'passportJobs'=>[],'schedule'=>null,'retention'=>[],'drills'=>[],'holds'=>[],'audit'=>[]];
$expected=[1,1,'app','test',$a,1,null,1,[],[],[],null,[],[],[],[]];
if(Wire::normalize($v)!==$expected||Wire::encode($v)!==json_encode($expected,JSON_THROW_ON_ERROR))throw new RuntimeException('Wire mismatch');
$j=['backupId'=>$a,'manifestId'=>$b,'state'=>'pending','attempts'=>0,'nextAttemptAt'=>1];
$c=['backupId'=>$a,'manifestId'=>$b,'state'=>'recorded','targets'=>['a'],'createdAt'=>1,'updatedAt'=>1];
$valid=array_replace($v,['catalog'=>[$c],'deliveryJobs'=>[$j]]);
if(Wire::normalize($valid)[9]!==[[$a,$b,'pending',0,0,1]])throw new RuntimeException('Linked job mismatch');
$bad=[array_diff_key($v,['audit'=>true]),array_replace($v,['unknown'=>true]),array_replace($v,['deliveryJobs'=>[$j]]),array_replace($valid,['catalog'=>[array_replace($c,['manifestId'=>$a])]]),array_replace($valid,['catalog'=>[array_replace($c,['state'=>'reserved','manifestId'=>null])]])];
foreach($bad as $row){try{Wire::encode($row);}catch(InvalidArgumentException){continue;}throw new RuntimeException('Invalid snapshot accepted');}

$json=Wire::encode($valid);
if(Wire::encode(Wire::decode($json))!==$json)throw new RuntimeException('Round trip mismatch');
foreach([' '.$json,substr($json,0,-1),'{}',str_replace('"pending"','"leased"',$json),str_repeat(' ',8388609)] as $invalid){
    try{Wire::decode($invalid);}catch(InvalidArgumentException|JsonException){continue;}
    throw new RuntimeException('Invalid plaintext accepted');
}
