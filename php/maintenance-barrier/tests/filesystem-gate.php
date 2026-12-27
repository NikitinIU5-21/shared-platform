<?php
declare(strict_types=1);
use SharedPlatform\MaintenanceBarrier\FilesystemMaintenanceGate;
require __DIR__.'/../src/FilesystemMaintenanceGate.php';

function check(bool $ok,string $why):void{if(!$ok)throw new RuntimeException($why);}
function rejects(Closure $work,string $expect):void{
 try{$work();}catch(RuntimeException $e){check(str_contains($e->getMessage(),$expect),'Unexpected rejection: '.$e->getMessage());return;}
 throw new RuntimeException('Expected rejection: '.$expect);
}
function mustNotRun():never{throw new LogicException('Rejected callback ran');}
function waitHere():never{echo "READY\n";flush();while(true)usleep(100000);}
function startChild(string $root,string $mode,string $id,string $digest):array{
 $pipes=[];$proc=proc_open([PHP_BINARY,__FILE__,'child',$root,$mode,$id,$digest],[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes);
 if(!is_resource($proc))throw new RuntimeException('Cannot start child');
 fclose($pipes[0]);$read=[$pipes[1]];$write=null;$except=null;
 try{
  if(stream_select($read,$write,$except,5)!==1||fgets($pipes[1])!=="READY\n")throw new RuntimeException('Child did not enter gate');
  return [$proc,$pipes];
 }catch(Throwable $e){stopChild([$proc,$pipes]);throw $e;}
}
function stopChild(array $child):void{
 [$proc,$pipes]=$child;
 $status=proc_get_status($proc);
 if($status['running'])proc_terminate($proc,9);
 fclose($pipes[1]);fclose($pipes[2]);proc_close($proc);
}
if(($argv[1]??null)==='child'){
 $gate=new FilesystemMaintenanceGate($argv[2],'app-a',fn($s)=>true);
 if($argv[3]==='runtime')$gate->withRuntime(fn()=>waitHere());
 elseif($argv[3]==='maintenance')$gate->withMaintenance($argv[4],'ddl',$argv[5],fn()=>waitHere());
 else throw new RuntimeException('Invalid fixture mode');
 exit(1);
}
if(PHP_SAPI!=='cli')exit(1);
$root=sys_get_temp_dir().'/shared-gate-'.bin2hex(random_bytes(12));
if(!mkdir($root,0700))throw new RuntimeException('Cannot create fixture root');
$init=str_repeat('1',32);$first=str_repeat('2',32);$second=str_repeat('3',32);$third=str_repeat('4',32);
$digest=str_repeat('a',64);$wrong=str_repeat('b',64);$authActions=[];
$authorize=function(array $scope)use(&$authActions):bool{$authActions[]=$scope['action'];return true;};
$child=null;
try{
 $a=new FilesystemMaintenanceGate($root,'app-a',$authorize);
 $b=new FilesystemMaintenanceGate($root,'app-b',fn($s)=>true);
 $denied=new FilesystemMaintenanceGate($root,'app-a',fn($s)=>false);
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'Unsafe maintenance file');
 rejects(fn()=>$denied->provision($init,$digest),'denied');
 // An orphaned state record or an incomplete installation must never open admission.
 $orphan=new FilesystemMaintenanceGate($root,'orphan',fn($s)=>true);
 $orphanPrefix=$root.'/maintenance-'.hash('sha256','orphan');
 file_put_contents($orphanPrefix.'.state',json_encode(['version'=>1,'applicationId'=>'orphan','status'=>'open','operationId'=>null,'purpose'=>null,'approvalDigest'=>null]));
 chmod($orphanPrefix.'.state',0600);
 rejects(fn()=>$orphan->provision($init,$digest),'already exists');
 check(!file_exists($orphanPrefix.'.lock'),'Orphaned open state was given a new lock');
 rejects(fn()=>$orphan->withRuntime(fn()=>mustNotRun()),'Unsafe maintenance file');
 $a->provision($init,$digest);
 rejects(fn()=>$a->provision($init,$digest),'already exists');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'closed');
 rejects(fn()=>$a->reopen($first,$digest,fn()=>mustNotRun()),'mismatch');
 rejects(fn()=>$a->reopen($init,$wrong,fn()=>mustNotRun()),'mismatch');
 rejects(fn()=>$denied->reopen($init,$digest,fn()=>mustNotRun()),'denied');
 rejects(fn()=>$a->reopen($init,$digest,fn()=>false),'verification failed');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'closed');
 $a->reopen($init,$digest,fn($s)=>$s['purpose']==='initialize');
 $b->provision($init,$digest);$b->reopen($init,$digest,fn()=>true);
 check($a->withRuntime(fn()=>42)===42,'Runtime not admitted');
 // A live request in another process blocks maintenance but not other readers.
 $child=startChild($root,'runtime',$first,$digest);
 check($a->withRuntime(fn()=>true)===true,'Shared lease not concurrent');
 rejects(fn()=>$a->withMaintenance($first,'ddl',$digest,fn()=>mustNotRun()),'busy');
 stopChild($child);$child=null;
 check($a->withRuntime(fn()=>true)===true,'Contended maintenance changed state');
 rejects(fn()=>$denied->withMaintenance($first,'ddl',$digest,fn()=>mustNotRun()),'denied');
 // Kill a process after it enters exclusive maintenance, without running finally.
 $child=startChild($root,'maintenance',$first,$digest);
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'busy');
 rejects(fn()=>$a->withMaintenance($second,'restore',$digest,fn()=>mustNotRun()),'busy');
 check($b->withRuntime(fn()=>true)===true,'Other application unexpectedly blocked');
 stopChild($child);$child=null;
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'closed');
 rejects(fn()=>$a->withMaintenance($second,'restore',$digest,fn()=>mustNotRun()),'closed');
 rejects(fn()=>$a->withRecovery($first,$wrong,fn()=>mustNotRun()),'mismatch');
 rejects(fn()=>$denied->withRecovery($first,$digest,fn()=>mustNotRun()),'denied');
 check($a->withRecovery($first,$digest,fn()=>123)===123,'Recovery callback not run');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'closed');
 rejects(fn()=>$a->reopen($first,$digest,fn()=>false),'verification failed');
 $a->reopen($first,$digest,fn($s)=>$s['purpose']==='ddl');
 check($a->withRuntime(fn()=>true)===true,'Explicit recovery did not reopen');
 // Maintenance failure and success both require an independent verified reopen.
 rejects(fn()=>$a->withMaintenance($second,'restore',$digest,function(){throw new RuntimeException('synthetic restore failure');}),'synthetic restore failure');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'closed');
 $a->reopen($second,$digest,fn()=>true);
 check($a->withMaintenance($third,'ddl',$digest,fn()=>7)===7,'Maintenance result lost');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'closed');
 $a->reopen($third,$digest,fn()=>true);
 check($a->withRuntime(fn()=>true)===true,'Successful operation not reopened');
 foreach(['maintenance.gate.provision','maintenance.gate.begin','maintenance.gate.recover','maintenance.gate.reopen'] as $action)check(in_array($action,$authActions,true),'Missing authorization: '.$action);
 // Corrupt/missing state, unsafe mode and symlinks never imply an open gate.
 $prefix=$root.'/maintenance-'.hash('sha256','app-a');
 chmod($prefix.'.state',0644);
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'Unsafe maintenance file');
 chmod($prefix.'.state',0600);
 file_put_contents($prefix.'.state','broken');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'Invalid maintenance state');
 rejects(fn()=>$a->reopen($third,$digest,fn()=>mustNotRun()),'Invalid maintenance state');
 unlink($prefix.'.state');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'Unsafe maintenance file');
 rejects(fn()=>$a->provision($init,$digest),'already exists');
 symlink($root.'/maintenance-'.hash('sha256','app-b').'.state',$prefix.'.state');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'Unsafe maintenance file');
 file_put_contents($prefix.'.lock','');
 rejects(fn()=>$a->withRuntime(fn()=>mustNotRun()),'Invalid maintenance lock marker');
 check($b->withRuntime(fn()=>true)===true,'Other application state damaged');
 echo "Filesystem maintenance gate: contention, crash, recovery and fail-closed state passed\n";
}finally{
 if($child!==null)stopChild($child);
 foreach(glob($root.'/*')?:[] as $path)unlink($path);
 rmdir($root);
}
