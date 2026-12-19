<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class PdoMediaMaintenanceBarrier
{
 // Factory must return a fresh, dedicated, nonpersistent PDO session.
 public function __construct(private \Closure $connect){}
 public function withMutation(string $id,\Closure $work):mixed{return $this->run($id,false,$work);}
 public function withMaintenance(string $id,\Closure $work):mixed{return $this->run($id,true,$work);}
 private function run(string $id,bool $exclusive,\Closure $work):mixed{
  if(!preg_match('/\A[\x21-\x7e]{1,256}\z/',$id))throw new \InvalidArgumentException('Invalid maintenance scope');
  $db=($this->connect)();
  if(!$db instanceof \PDO||$db->getAttribute(\PDO::ATTR_PERSISTENT)||$db->inTransaction())throw new \RuntimeException('Dedicated nonpersistent PDO required');
  $db->setAttribute(\PDO::ATTR_ERRMODE,\PDO::ERRMODE_EXCEPTION);
  $driver=$db->getAttribute(\PDO::ATTR_DRIVER_NAME);
  $hash=hash('sha256','shared-platform/media-maintenance/v1:'.$id);
  if($driver==='pgsql'){
   if(PHP_INT_SIZE!==8)throw new \RuntimeException('64-bit PHP required');
   $key=(string)unpack('J',hex2bin(substr($hash,0,16)))[1];
   $suffix=$exclusive?'':'_shared';
   $acquire='SELECT CASE WHEN pg_try_advisory_lock'.$suffix.'(CAST(? AS bigint)) THEN 1 ELSE 0 END';
   $release='SELECT CASE WHEN pg_advisory_unlock'.$suffix.'(CAST(? AS bigint)) THEN 1 ELSE 0 END';
   $check="SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND classid::bigint=((CAST(? AS bigint) >> 32) & 4294967295) AND objid::bigint=(CAST(? AS bigint) & 4294967295) AND objsubid=1 AND mode=?) THEN 1 ELSE 0 END";
   $args=[$key,$key,$exclusive?'ExclusiveLock':'ShareLock'];
  }elseif($driver==='mysql'){
   $key=$hash;$acquire='SELECT GET_LOCK(?,0)';$release='SELECT RELEASE_LOCK(?)';
   $check='SELECT IS_USED_LOCK(?) = CONNECTION_ID()';$args=[$key];
  }else throw new \RuntimeException('Unsupported maintenance driver');
  $query=static function(string $sql,array $args)use(&$db):bool{$s=$db->prepare($sql);$s->execute($args);return in_array($s->fetchColumn(),[1,'1',true],true);};
  $active=false;
  $assertHeld=static function()use(&$active,$query,$check,$args):bool{if(!$active||!$query($check,$args))throw new \RuntimeException('Media maintenance barrier lost');return true;};
  try{
   if(!$query($acquire,[$key]))throw new \RuntimeException('Media maintenance barrier busy or unavailable');
   $active=true;$assertHeld();$result=$work(['applicationId'=>$id,'exclusive'=>$exclusive,'assertHeld'=>$assertHeld]);$assertHeld();return $result;
  }finally{
   if($active){$active=false;try{if(!$query($release,[$key]))throw new \RuntimeException('Maintenance unlock failed');}finally{$db=null;}}
   else $db=null;
  }
 }
}
