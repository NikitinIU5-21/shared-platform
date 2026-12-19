<?php
declare(strict_types=1);
require_once __DIR__.'/control-snapshot-wire.php';
require_once __DIR__.'/../src/BackupControlSnapshotCodec.php';
require_once __DIR__.'/../src/BackupControlAesGcm.php';
use SharedPlatform\Backup\BackupControlSnapshotCodec as Codec;
use SharedPlatform\Backup\BackupControlAesGcm as Cipher;
use SharedPlatform\Backup\BackupControlSnapshotWire as Wire;
$cipher=new Cipher(str_repeat('a',32));
$codec=new Codec($cipher->encrypt(...),$cipher->decrypt(...));
$s=$codec->seal($valid);
$i=['applicationId'=>'app','environment'=>'test','snapshotId'=>$a,'generation'=>1,'bytes'=>$s['bytes'],'digest'=>$s['digest']];
if(Wire::encode(array_intersect_key($codec->open($i),array_flip(array_merge(array_keys($valid),['formatVersion']))))!==Wire::encode($valid))throw new RuntimeException('Round trip mismatch');
if($codec->seal($valid)['bytes']===$s['bytes'])throw new RuntimeException('Repeated ciphertext');
$bad=$s['bytes'];$bad[28]=chr(ord($bad[28])^1);
foreach([['bytes'=>$bad,'digest'=>hash('sha256',$bad)],['environment'=>'other'],['generation'=>2],['applicationId'=>'other'],['snapshotId'=>str_repeat('f',64)]] as $patch){
    try{$codec->open(array_replace($i,$patch));}catch(RuntimeException){continue;}
    throw new RuntimeException('Authentication failure not detected');
}
$wrong=new Cipher(str_repeat('b',32));$other=new Codec($wrong->encrypt(...),$wrong->decrypt(...));
try{$other->open($i);}catch(RuntimeException){return;}
throw new RuntimeException('Wrong key accepted');
