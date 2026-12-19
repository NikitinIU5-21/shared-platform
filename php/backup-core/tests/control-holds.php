<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlHolds.php';
use SharedPlatform\Backup\BackupControlHolds as Holds;
$a=str_repeat('a',64);$b=str_repeat('b',64);
$r=['backupId'=>$a,'holdId'=>$b,'reasonCode'=>'policy','createdAt'=>1,'active'=>true];
if(Holds::normalize([$r])!==[[$a,$b,'policy',1,true]])throw new RuntimeException('Wire mismatch');
$bad=[[$r,$r]];
foreach([['active'=>1],['createdAt'=>0],['reasonCode'=>''],['reasonCode'=>'a b'],['unknown'=>true]] as $p)$bad[]=[array_replace($r,$p)];
foreach($bad as $rows){try{Holds::normalize($rows);}catch(InvalidArgumentException){continue;}throw new RuntimeException('Invalid hold accepted');}
