<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlDrills.php';
use SharedPlatform\Backup\BackupControlDrills as Drills;
$a=str_repeat('a',64);$b=str_repeat('b',64);$c=str_repeat('c',64);$d=str_repeat('d',64);
$r=['backupId'=>$a,'drillId'=>$b,'manifestId'=>$c,'policyId'=>$d,'requiredChecks'=>['z','a'],'state'=>'running','startedAt'=>2,'finishedAt'=>null];
if(Drills::normalize([$r])!==[[$a,$b,$c,$d,['a','z'],'running',2,null]])throw new RuntimeException('Wire mismatch');
foreach([['state'=>'passed'],['finishedAt'=>3],['state'=>'failed','finishedAt'=>1],['requiredChecks'=>['a','a']],['requiredChecks'=>['a b']],['unknown'=>true]] as $p){
    try{Drills::normalize([array_replace($r,$p)]);}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid drill accepted');
}
