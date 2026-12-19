<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlPassportJobs.php';
use SharedPlatform\Backup\BackupControlPassportJobs as Jobs;
$a=str_repeat('a',64);$m=str_repeat('b',64);$p=str_repeat('c',64);
$r=['backupId'=>$a,'manifestId'=>$m,'passportDigest'=>$p,'targets'=>['z','a'],'verifiedTargets'=>['z'],'state'=>'leased','attempts'=>1,'nextAttemptAt'=>2];
if(Jobs::normalize([$r])!==[[$a,$m,$p,['z','a'],['z'],'pending',1,1,2]])throw new RuntimeException('Wire mismatch');
foreach([['verifiedTargets'=>['a']],['state'=>'completed'],['verifiedTargets'=>['z','a']],['targets'=>['z','z']],['totalAttempts'=>0]] as $patch){
    try{Jobs::normalize([array_replace($r,$patch)]);}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid passport accepted');
}
