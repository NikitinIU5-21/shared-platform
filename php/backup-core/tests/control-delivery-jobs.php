<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlDeliveryJobs.php';
use SharedPlatform\Backup\BackupControlDeliveryJobs as Jobs;
$a=str_repeat('a',64);$m=str_repeat('b',64);
$r=['backupId'=>$a,'manifestId'=>$m,'state'=>'leased','attempts'=>2,'nextAttemptAt'=>3];
if(Jobs::normalize([$r])!==[[$a,$m,'pending',2,2,3]])throw new RuntimeException('Wire mismatch');
$bad=[[$r,$r]];
foreach([['totalAttempts'=>1],['attempts'=>-1],['nextAttemptAt'=>0],['state'=>'invalid'],['unknown'=>true]] as $p)$bad[]=[array_replace($r,$p)];
foreach($bad as $rows){try{Jobs::normalize($rows);}catch(InvalidArgumentException){continue;}throw new RuntimeException('Invalid job accepted');}
