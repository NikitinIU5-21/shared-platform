<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlSnapshotHeader.php';
use SharedPlatform\Backup\BackupControlSnapshotHeader as Header;
$v=['schemaVersion'=>39,'applicationId'=>'synthetic','environment'=>'test','snapshotId'=>str_repeat('a',64),'generation'=>1,'previousDigest'=>null,'createdAt'=>1];
if(Header::normalize($v)!==[1,39,'synthetic','test',str_repeat('a',64),1,null,1])throw new RuntimeException('Header mismatch');
$next=array_replace($v,['generation'=>2,'previousDigest'=>str_repeat('b',64)]);
if(Header::normalize($next)[6]!==$next['previousDigest'])throw new RuntimeException('Chain mismatch');
foreach([['generation'=>0],['generation'=>2],['previousDigest'=>str_repeat('b',64)],['schemaVersion'=>65536],['createdAt'=>9007199254740992],['applicationId'=>"bad space"],['formatVersion'=>null],['snapshotId'=>str_repeat('A',64)],['generation'=>'1']] as $patch){
    try{Header::normalize(array_replace($v,$patch));}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid header accepted');
}
echo "Control snapshot header OK\n";
