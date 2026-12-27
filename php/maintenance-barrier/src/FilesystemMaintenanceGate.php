<?php
declare(strict_types=1);
namespace SharedPlatform\MaintenanceBarrier;

use Closure;
use RuntimeException;

/**
 * Single-host PHP admission gate. All DB-using requests/workers must hold the shared
 * lease for their full operation. The private root must be outside release/restore trees.
 */
final class FilesystemMaintenanceGate {
 private string $lockPath;
 private string $statePath;
 private array $rootIdentity;
 public function __construct(private string $root,private string $applicationId,private Closure $authorize){
  if(!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$applicationId))throw new RuntimeException('Invalid gate application');
  if(PHP_OS_FAMILY!=='Linux'||!function_exists('fsync'))throw new RuntimeException('Unsupported gate host');
  $this->rootIdentity=$this->directory();
  $prefix=$root.'/maintenance-'.hash('sha256',$applicationId);
  $this->lockPath=$prefix.'.lock';
  $this->statePath=$prefix.'.state';
 }
 private function directory():array{
  clearstatcache(true,$this->root);
  $s=@lstat($this->root);
  if($s===false||realpath($this->root)!==$this->root||($s['mode']&0177777)!==0040700)throw new RuntimeException('Unsafe maintenance root');
  return ['dev'=>$s['dev'],'ino'=>$s['ino']];
 }
 private function assertRoot():void{
  if($this->directory()!==$this->rootIdentity)throw new RuntimeException('Maintenance root replaced');
 }
 private function assertFile(string $path,$handle=null):void{
  $this->assertRoot();
  clearstatcache(true,$path);
  $s=@lstat($path);
  if($s===false||($s['mode']&0177777)!==0100600||$s['nlink']!==1)throw new RuntimeException('Unsafe maintenance file');
  if($handle!==null){
   $f=fstat($handle);
   if($f===false||$f['dev']!==$s['dev']||$f['ino']!==$s['ino']||($f['mode']&0177777)!==0100600||$f['nlink']!==1)throw new RuntimeException('Maintenance file replaced');
  }
 }
 private function checkedOpen(string $path,string $mode){
  $this->assertFile($path);
  $h=@fopen($path,$mode);
  if($h===false)throw new RuntimeException('Maintenance file unavailable');
  try{$this->assertFile($path,$h);return $h;}catch(\Throwable $e){fclose($h);throw $e;}
 }
 private function createFile(string $path){
  $this->assertRoot();
  $previous=umask(0077);
  try{$h=@fopen($path,'x+b');}finally{umask($previous);}
  if($h===false)throw new RuntimeException('Maintenance gate already exists or unavailable');
  try{$this->assertFile($path,$h);return $h;}catch(\Throwable $e){fclose($h);throw $e;}
 }
 private function lease(bool $exclusive,Closure $work):mixed{
  $lock=$this->checkedOpen($this->lockPath,$exclusive?'r+b':'rb');
  try{
   if(!flock($lock,($exclusive?LOCK_EX:LOCK_SH)|LOCK_NB))throw new RuntimeException('Maintenance gate busy');
   $this->assertFile($this->lockPath,$lock);
   if(!rewind($lock)||stream_get_contents($lock,256)!==$this->lockMarker())throw new RuntimeException('Invalid maintenance lock marker');
   return $work($lock);
  }finally{fclose($lock);}
 }
 private function lockMarker():string{return 'shared-maintenance-gate-v1:'.hash('sha256',$this->applicationId)."\n";}
 private static function operation(string $id,string $digest):void{
  if(!preg_match('/\A[a-f0-9]{32}\z/D',$id)||!preg_match('/\A[a-f0-9]{64}\z/D',$digest))throw new RuntimeException('Invalid maintenance approval');
 }
 private function permit(string $action,string $operationId,string $purpose,string $digest):void{
  self::operation($operationId,$digest);
  if(($this->authorize)(['applicationId'=>$this->applicationId,'action'=>$action,'operationId'=>$operationId,'purpose'=>$purpose,'approvalDigest'=>$digest])!==true)throw new RuntimeException('Maintenance gate denied');
 }
 private function closed(string $id,string $purpose,string $digest):array{
  return ['version'=>1,'applicationId'=>$this->applicationId,'status'=>'closed','operationId'=>$id,'purpose'=>$purpose,'approvalDigest'=>$digest];
 }
 private function opened():array{
  return ['version'=>1,'applicationId'=>$this->applicationId,'status'=>'open','operationId'=>null,'purpose'=>null,'approvalDigest'=>null];
 }
 private function readState($file):array{
  $this->assertFile($this->statePath,$file);
  if(!rewind($file))throw new RuntimeException('Maintenance state unavailable');
  $raw=stream_get_contents($file,4097);
  if(!is_string($raw)||strlen($raw)>4096)throw new RuntimeException('Invalid maintenance state');
  try{$state=json_decode($raw,true,8,JSON_THROW_ON_ERROR);}catch(\Throwable){throw new RuntimeException('Invalid maintenance state');}
  if(!is_array($state))throw new RuntimeException('Invalid maintenance state');
  if($state===$this->opened())return $state;
  if(($state['status']??null)!=='closed'||!is_string($state['operationId']??null)||!is_string($state['approvalDigest']??null)||!in_array($state['purpose']??null,['initialize','ddl','restore'],true))throw new RuntimeException('Invalid maintenance state');
  self::operation($state['operationId'],$state['approvalDigest']);
  if($state!==$this->closed($state['operationId'],$state['purpose'],$state['approvalDigest']))throw new RuntimeException('Invalid maintenance state');
  return $state;
 }
 private function writeState($file,array $state):void{
  $this->assertFile($this->statePath,$file);
  $raw=json_encode($state,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES)."\n";
  // A torn/empty state is deliberately invalid and blocks admission.
  // Never run maintenance work before the closed state has been flushed and fsynced.
  if(!ftruncate($file,0)||!rewind($file)||fwrite($file,$raw)!==strlen($raw)||!fflush($file)||!fsync($file))throw new RuntimeException('Maintenance state write failed');
  if($this->readState($file)!==$state)throw new RuntimeException('Maintenance state verification failed');
 }
 /** Explicit first installation only. Starts closed; a missing state is never repaired automatically. */
 public function provision(string $operationId,string $approvalDigest):void{
  $this->permit('maintenance.gate.provision',$operationId,'initialize',$approvalDigest);
  $this->assertRoot();
  clearstatcache(true,$this->lockPath);clearstatcache(true,$this->statePath);
  if(@lstat($this->lockPath)!==false||@lstat($this->statePath)!==false)throw new RuntimeException('Maintenance gate already exists or incomplete');
  $lock=$this->createFile($this->lockPath);
  try{
   if(!flock($lock,LOCK_EX|LOCK_NB))throw new RuntimeException('Maintenance gate busy');
   $this->assertFile($this->lockPath,$lock);
   $file=$this->createFile($this->statePath);
   try{$this->writeState($file,$this->closed($operationId,'initialize',$approvalDigest));}finally{fclose($file);}
   // Mark provisioning complete only after the closed state has been synced.
   $marker=$this->lockMarker();
   if(fwrite($lock,$marker)!==strlen($marker)||!fflush($lock)||!fsync($lock))throw new RuntimeException('Maintenance lock initialization failed');
  }finally{fclose($lock);}
 }
 /** Request/worker admission. No authorization bypass or automatic installation. */
 public function withRuntime(Closure $work):mixed{
  return $this->lease(false,function($lock)use($work){
   $file=$this->checkedOpen($this->statePath,'rb');
   try{
    if($this->readState($file)!==$this->opened())throw new RuntimeException('Maintenance gate closed');
    $result=$work();
    $this->assertFile($this->lockPath,$lock);
    $this->assertFile($this->statePath,$file);
    return $result;
   }finally{fclose($file);}
  });
 }
 /** Approved DDL/restore work. Even successful work leaves the gate closed. */
 public function withMaintenance(string $operationId,string $purpose,string $approvalDigest,Closure $work):mixed{
  if(!in_array($purpose,['ddl','restore'],true))throw new RuntimeException('Invalid maintenance purpose');
  $this->permit('maintenance.gate.begin',$operationId,$purpose,$approvalDigest);
  return $this->lease(true,function($lock)use($operationId,$purpose,$approvalDigest,$work){
   $file=$this->checkedOpen($this->statePath,'r+b');
   try{
    if($this->readState($file)!==$this->opened())throw new RuntimeException('Maintenance gate closed');
    $state=$this->closed($operationId,$purpose,$approvalDigest);
    $this->writeState($file,$state);
    $result=$work();
    $this->assertFile($this->lockPath,$lock);
    if($this->readState($file)!==$state)throw new RuntimeException('Maintenance state changed');
    return $result;
   }finally{fclose($file);}
  });
 }
 private function closedOperation($file,string $operationId,string $approvalDigest):array{
  self::operation($operationId,$approvalDigest);
  $state=$this->readState($file);
  if($state['status']!=='closed'||$state['operationId']!==$operationId||!hash_equals($state['approvalDigest'],$approvalDigest))throw new RuntimeException('Maintenance operation mismatch');
  return $state;
 }
 /** Explicit recovery of the same interrupted operation, never an automatic retry. */
 public function withRecovery(string $operationId,string $approvalDigest,Closure $work):mixed{
  return $this->lease(true,function($lock)use($operationId,$approvalDigest,$work){
   $file=$this->checkedOpen($this->statePath,'r+b');
   try{
    $state=$this->closedOperation($file,$operationId,$approvalDigest);
    $this->permit('maintenance.gate.recover',$operationId,$state['purpose'],$approvalDigest);
    $result=$work();
    $this->assertFile($this->lockPath,$lock);
    if($this->readState($file)!==$state)throw new RuntimeException('Maintenance state changed');
    return $result;
   }finally{fclose($file);}
  });
 }
 /** Independently authorized, verified reopening of exactly the recorded operation. */
 public function reopen(string $operationId,string $approvalDigest,Closure $verify):void{
  $this->lease(true,function($lock)use($operationId,$approvalDigest,$verify){
   $file=$this->checkedOpen($this->statePath,'r+b');
   try{
    $state=$this->closedOperation($file,$operationId,$approvalDigest);
    $this->permit('maintenance.gate.reopen',$operationId,$state['purpose'],$approvalDigest);
    if($verify($state)!==true)throw new RuntimeException('Maintenance verification failed');
    $this->assertFile($this->lockPath,$lock);
    if($this->readState($file)!==$state)throw new RuntimeException('Maintenance state changed');
    try{$this->writeState($file,$this->opened());}
    catch(\Throwable $e){
     // The verification succeeded, but a failed state update must not report a successful reopen.
     try{$this->writeState($file,$state);}catch(\Throwable){}
     throw $e;
    }
   }finally{fclose($file);}
  });
 }
}
