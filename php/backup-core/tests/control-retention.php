<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlRetention.php';
use SharedPlatform\Backup\BackupControlRetention as Retention;
$a=str_repeat('a',64);$b=str_repeat('b',64);
$r=['backupId'=>$a,'manifestId'=>$b,'targets'=>['z','a'],'startedAt'=>2,'finishedAt'=>null];
if(Retention::normalize([$r])!==[[$a,$b,['a','z'],2,null]])throw new RuntimeException('Wire mismatch');
foreach([['finishedAt'=>1],['startedAt'=>0],['targets'=>['a','a']],['targets'=>[]],['unknown'=>true]] as $p){
    try{Retention::normalize([array_replace($r,$p)]);}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid retention accepted');
}
