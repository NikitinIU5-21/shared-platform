<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlSchedule.php';
use SharedPlatform\Backup\BackupControlSchedule as Schedule;
$p=str_repeat('a',64);
$r=['revision'=>1,'profileId'=>$p,'enabled'=>false,'intervalSeconds'=>300,'nextRunAt'=>1];
if(Schedule::normalize(null)!==null||Schedule::normalize($r)!==[1,$p,false,300,1])throw new RuntimeException('Wire mismatch');
if(Schedule::normalize(array_replace($r,['intervalSeconds'=>2592000]))[3]!==2592000)throw new RuntimeException('Upper bound mismatch');
foreach([['revision'=>0],['intervalSeconds'=>299],['intervalSeconds'=>2592001],['enabled'=>0],['nextRunAt'=>0],['unknown'=>true]] as $patch){
    try{Schedule::normalize(array_replace($r,$patch));}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid schedule accepted');
}
