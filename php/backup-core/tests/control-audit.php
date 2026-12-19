<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlAudit.php';
use SharedPlatform\Backup\BackupControlAudit as Audit;
$a=str_repeat('a',64);$b=str_repeat('b',64);
$r=['eventId'=>$a,'eventType'=>'capture','occurredAt'=>1,'actorRef'=>null];
$s=array_replace($r,['eventId'=>$b,'actorRef'=>$a]);
if(Audit::normalize([$s,$r])!==[[$a,'capture',1,null],[$b,'capture',1,$a]])throw new RuntimeException('Wire mismatch');
$bad=[[$r,$r],[array_diff_key($r,['actorRef'=>true])]];
foreach([['actorRef'=>'bad'],['occurredAt'=>0],['eventType'=>''],['unknown'=>true]] as $p)$bad[]=[array_replace($r,$p)];
foreach($bad as $rows){try{Audit::normalize($rows);}catch(InvalidArgumentException){continue;}throw new RuntimeException('Invalid audit accepted');}
