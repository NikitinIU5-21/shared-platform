<?php
declare(strict_types=1);
use SharedPlatform\MaintenanceBarrier\FilesystemMaintenanceGate;
require __DIR__.'/../src/FilesystemMaintenanceGate.php';

function check(bool $ok,string $why):void{if(!$ok)throw new RuntimeException($why);}
function refused(Closure $work,string $message):void{
 try{$work();}catch(RuntimeException $e){check(str_contains($e->getMessage(),$message),'Unexpected refusal: '.$e->getMessage());return;}
 throw new RuntimeException('Expected refusal: '.$message);
}
if(PHP_SAPI!=='cli'||getenv('CI')!=='true'||$argc!==4)throw new RuntimeException('Synthetic restore fixture only');
[$script,$root,$app,$digest]=$argv;
if(!preg_match('/\Adump-[a-f0-9]{16}\z/D',$app)||!preg_match('/\A[a-f0-9]{64}\z/D',$digest)||realpath($root)!==$root||!str_starts_with($root,sys_get_temp_dir().'/dump-'))throw new RuntimeException('Invalid fixture scope');
$gateDir=$root.'/gate-control';
if(!mkdir($gateDir,0700))throw new RuntimeException('Cannot create gate fixture');
$pointer=$root.'/fixture-active-database';
$init=str_repeat('1',32);$failed=str_repeat('2',32);$successful=str_repeat('3',32);
$gate=new FilesystemMaintenanceGate($gateDir,$app,function(array $s)use($app,$digest,$init,$failed,$successful){
 return $s['applicationId']===$app&&hash_equals($digest,$s['approvalDigest'])
  &&in_array($s['operationId'],[$init,$failed,$successful],true)
  &&in_array($s['action'],['maintenance.gate.provision','maintenance.gate.begin','maintenance.gate.recover','maintenance.gate.reopen'],true);
});
function pointTo(string $path,string $database):void{
 if(!in_array($database,['dump_source','dump_check'],true))throw new RuntimeException('Invalid fixture database');
 $tmp=$path.'.tmp';
 if(file_put_contents($tmp,$database)!==strlen($database)||!chmod($tmp,0600)||!rename($tmp,$path))throw new RuntimeException('Fixture pointer update failed');
}
function sample(string $database):array{
 if(!in_array($database,['dump_source','dump_check'],true))throw new RuntimeException('Invalid fixture database');
 $rows=[];
 foreach(['MYSQL','PG'] as $engine){
  $driver=$engine==='MYSQL'?'mysql':'pgsql';
  $port=$engine==='MYSQL'?3306:5432;
  $db=new PDO($driver.':host=127.0.0.1;port='.$port.';dbname='.$database,getenv('TEST_'.$engine.'_USER'),getenv('TEST_'.$engine.'_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
  $actual=$db->query($engine==='MYSQL'?'SELECT DATABASE()':'SELECT current_database()')->fetchColumn();
  check($actual===$database,'Database identity mismatch');
  $data=$db->query('SELECT id,label FROM sample ORDER BY id')->fetchAll(PDO::FETCH_ASSOC);
  $expected=$engine==='MYSQL'?'mysql-fixture':'postgresql-fixture';
  check(count($data)===1&&(int)$data[0]['id']===7&&$data[0]['label']===$expected,'Restored sample mismatch');
  $rows[$engine]=['database'=>$actual,'label'=>$data[0]['label']];
 }
 return $rows;
}
function routed(string $pointer):array{
 $target=file_get_contents($pointer);
 if(!is_string($target))throw new RuntimeException('Missing fixture pointer');
 return sample($target);
}
$sourceBefore=sample('dump_source');$restoredBefore=sample('dump_check');
pointTo($pointer,'dump_source');
$gate->provision($init,$digest);
$gate->reopen($init,$digest,fn()=>routed($pointer)===$sourceBefore);
check($gate->withRuntime(fn()=>routed($pointer))===$sourceBefore,'Initial routing mismatch');
// Fail after a synthetic routing change. Neither requests nor a new operation may enter.
refused(fn()=>$gate->withMaintenance($failed,'restore',$digest,function()use($pointer,$gate){
 pointTo($pointer,'dump_check');
 refused(fn()=>$gate->withRuntime(fn()=>routed($pointer)),'busy');
 throw new RuntimeException('synthetic cutover failure');
}),'synthetic cutover failure');
refused(fn()=>$gate->withRuntime(fn()=>routed($pointer)),'closed');
refused(fn()=>$gate->reopen($failed,$digest,fn()=>routed($pointer)===$sourceBefore),'verification failed');
refused(fn()=>$gate->withRuntime(fn()=>routed($pointer)),'closed');
$gate->withRecovery($failed,$digest,fn()=>pointTo($pointer,'dump_source'));
$gate->reopen($failed,$digest,fn()=>routed($pointer)===$sourceBefore);
check($gate->withRuntime(fn()=>routed($pointer))===$sourceBefore,'Rollback routing mismatch');
// A separate approved operation switches to the already restored, isolated databases.
$gate->withMaintenance($successful,'restore',$digest,function()use($pointer,$gate,$restoredBefore){
 check(sample('dump_check')===$restoredBefore,'Target changed before cutover');
 pointTo($pointer,'dump_check');
 refused(fn()=>$gate->withRuntime(fn()=>routed($pointer)),'busy');
});
refused(fn()=>$gate->withRuntime(fn()=>routed($pointer)),'closed');
$gate->reopen($successful,$digest,fn()=>routed($pointer)===$restoredBefore&&sample('dump_source')===$sourceBefore);
check($gate->withRuntime(fn()=>routed($pointer))===$restoredBefore,'Verified target routing mismatch');
check(sample('dump_source')===$sourceBefore,'Source database changed');
echo "Synthetic MySQL/PostgreSQL restore cutover: isolated import, closed-on-failure, rollback and verified reopening passed\n";
