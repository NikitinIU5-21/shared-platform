<?php
declare(strict_types=1);
require_once __DIR__.'/control-snapshot-wire.php';
require_once __DIR__.'/../src/BackupControlSnapshotCodec.php';
use SharedPlatform\Backup\BackupControlSnapshotCodec as Codec;
// Synthetic adapter only; this deliberately does not implement encryption.
$calls=0;
$codec=new Codec(fn(array $x)=>str_repeat('x',35).$x['bytes'],function(array $x)use(&$calls){$calls++;return substr($x['bytes'],35);});
$sealed=$codec->seal($valid);
$input=['applicationId'=>'app','environment'=>'test','snapshotId'=>$a,'generation'=>1,'bytes'=>$sealed['bytes'],'digest'=>$sealed['digest']];
$opened=$codec->open($input);
if($opened['restoreVerified']!==false||$opened['eligibility']!=='unknown'||$opened['ciphertextDigest']!==hash('sha256',$sealed['bytes']))throw new RuntimeException('Open mismatch');
foreach([['digest'=>str_repeat('0',64)],['bytes'=>'short'],['generation'=>0]] as $patch){
    try{$codec->open(array_replace($input,$patch));}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid envelope accepted');
}
if($calls!==1)throw new RuntimeException('Invalid envelope reached decrypt');
try{$codec->open(array_replace($input,['environment'=>'other']));}catch(InvalidArgumentException){return;}
throw new RuntimeException('Wrong scope accepted');
