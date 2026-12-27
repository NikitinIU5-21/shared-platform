<?php
declare(strict_types=1);
use SharedPlatform\MaintenanceBarrier\FilesystemMaintenanceGate;
require __DIR__.'/../src/FilesystemMaintenanceGate.php';

function check(bool $ok,string $why):void{if(!$ok)throw new RuntimeException($why);}
function blocked(Closure $work):void{
 try{$work();}catch(RuntimeException $e){check(str_contains($e->getMessage(),'Maintenance gate busy')||str_contains($e->getMessage(),'Maintenance gate closed'),'Unexpected refusal: '.$e->getMessage());return;}
 throw new RuntimeException('Runtime unexpectedly admitted');
}
$dsn=getenv('TEST_MYSQL_DSN');
if(PHP_SAPI!=='cli'||getenv('CI')!=='true'||!$dsn)throw new RuntimeException('Synthetic MySQL CI only');
$db=new PDO($dsn,getenv('TEST_MYSQL_USER'),getenv('TEST_MYSQL_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
if($db->query('SELECT DATABASE()')->fetchColumn()!=='session_test')throw new RuntimeException('Synthetic database required');
$root=sys_get_temp_dir().'/shared-ddl-gate-'.bin2hex(random_bytes(12));
if(!mkdir($root,0700))throw new RuntimeException('Cannot create fixture root');
$table='maintenance_ddl_probe_'.bin2hex(random_bytes(8));
$init=str_repeat('1',32);$op=str_repeat('2',32);$digest=str_repeat('a',64);
$gate=new FilesystemMaintenanceGate($root,'ddl-fixture',fn($s)=>true);
$created=false;
try{
 $gate->provision($init,$digest);
 $gate->reopen($init,$digest,fn()=>true);
 try{
  $gate->withMaintenance($op,'ddl',$digest,function()use($db,$table,$gate,&$created){
   $db->beginTransaction();
   $db->exec('CREATE TABLE '.$table.' (probe_id INT PRIMARY KEY) ENGINE=InnoDB');
   $created=true;
   check(!$db->inTransaction(),'MySQL DDL did not implicitly commit as expected');
   blocked(fn()=>$gate->withRuntime(fn()=>true));
   throw new RuntimeException('synthetic error after DDL commit');
  });
  throw new LogicException('Expected synthetic DDL error');
 }catch(RuntimeException $e){check($e->getMessage()==='synthetic error after DDL commit','Unexpected DDL result: '.$e->getMessage());}
 $exists=$db->prepare('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?');
 $exists->execute([$table]);check((int)$exists->fetchColumn()===1,'DDL result must remain for recovery');
 blocked(fn()=>$gate->withRuntime(fn()=>true));
 $gate->withRecovery($op,$digest,function()use($db,$table,&$created){
  $db->exec('DROP TABLE '.$table);$created=false;
 });
 blocked(fn()=>$gate->withRuntime(fn()=>true));
 $gate->reopen($op,$digest,function()use($exists,$table){
  $exists->execute([$table]);return (int)$exists->fetchColumn()===0;
 });
 check($gate->withRuntime(fn()=>true)===true,'Verified reopening failed');
 echo "MySQL DDL gate: implicit commit, interrupted maintenance and verified recovery passed\n";
}finally{
 if($created)$db->exec('DROP TABLE IF EXISTS '.$table);
 foreach(glob($root.'/*')?:[] as $p)unlink($p);
 rmdir($root);
}
