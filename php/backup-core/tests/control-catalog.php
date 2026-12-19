<?php
declare(strict_types=1);
require_once __DIR__.'/../src/BackupControlCatalog.php';
use SharedPlatform\Backup\BackupControlCatalog as Catalog;
$a=str_repeat('a',64);$b=str_repeat('b',64);$m=str_repeat('c',64);
$r=['backupId'=>$a,'state'=>'recorded','manifestId'=>$m,'targets'=>['z','a'],'createdAt'=>1,'updatedAt'=>2];
$s=array_replace($r,['backupId'=>$b,'state'=>'reserved','manifestId'=>null]);
if(Catalog::normalize([$s,$r])!==[[$a,'recorded',$m,['a','z'],1,2],[$b,'reserved',null,['a','z'],1,2]])throw new RuntimeException('Canonical catalog mismatch');
$bad=[[$r,$r]];
foreach([['manifestId'=>null],['state'=>'reserved'],['targets'=>['a','a']],['targets'=>['A']],['updatedAt'=>0],['unknown'=>true],['createdAt'=>'1']] as $patch)$bad[]=[array_replace($r,$patch)];
foreach($bad as $rows){
    try{Catalog::normalize($rows);}catch(InvalidArgumentException){continue;}
    throw new RuntimeException('Invalid catalog accepted');
}
echo "Control catalog OK\n";
