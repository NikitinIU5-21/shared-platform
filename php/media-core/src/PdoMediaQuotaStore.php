<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class PdoMediaQuotaStore
{
 private string $driver;
 public function __construct(private \PDO $pdo){
  $this->driver=(string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
  if(!in_array($this->driver,['mysql','pgsql'],true))throw new \InvalidArgumentException('Unsupported quota database driver');
 }
 private static function id(mixed $v):bool{return is_string($v)&&preg_match('/^[\x21-\x7e]{1,256}$/D',$v)===1;}
 private static function positive(mixed $v):bool{return is_int($v)&&$v>0&&$v<=9007199254740991;}
 private function transaction(array $r,callable $fn):mixed{
  if(!self::id($r['applicationId']??null)||!self::id($r['ownerId']??null))throw new \InvalidArgumentException('Invalid quota scope');
  $this->pdo->beginTransaction();
  try{
   if($this->driver==='pgsql')$this->pdo->prepare('INSERT INTO shared_media_quota_scopes(application_id,owner_id) VALUES(?,?) ON CONFLICT DO NOTHING')->execute([$r['applicationId'],$r['ownerId']]);
   else $this->pdo->prepare('INSERT INTO shared_media_quota_scopes(application_id,owner_id) VALUES(?,?) ON DUPLICATE KEY UPDATE owner_id=VALUES(owner_id)')->execute([$r['applicationId'],$r['ownerId']]);
   $lock=$this->pdo->prepare('SELECT owner_id FROM shared_media_quota_scopes WHERE application_id=? AND owner_id=? FOR UPDATE');
   $lock->execute([$r['applicationId'],$r['ownerId']]);
   if($lock->fetchColumn()===false)throw new \RuntimeException('Quota scope lock unavailable');
   $result=$fn([$r['applicationId'],$r['ownerId']]);
   $this->pdo->commit();return $result;
  }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
 }
 private function usageFor(array $scope):array{
  $s=$this->pdo->prepare('SELECT COUNT(*) AS objects,COALESCE(SUM(size_bytes),0) AS bytes FROM shared_media_quota_entries WHERE application_id=? AND owner_id=?');
  $s->execute($scope);$r=$s->fetch(\PDO::FETCH_ASSOC);
  $objects=filter_var($r['objects']??null,FILTER_VALIDATE_INT);$bytes=filter_var($r['bytes']??null,FILTER_VALIDATE_INT);
  if($objects===false||$bytes===false||$objects<0||$bytes<0||$bytes>9007199254740991)throw new \RuntimeException('Invalid quota totals');
  return ['objects'=>$objects,'bytes'=>$bytes];
 }
 public function reserve(array $r):bool{
  if(!self::id($r['objectId']??null)||!self::positive($r['estimatedBytes']??null)||!self::positive($r['maxObjects']??null)||!self::positive($r['maxBytes']??null))throw new \InvalidArgumentException('Invalid quota reservation');
  return $this->transaction($r,function(array $scope)use($r):bool{
   $u=$this->usageFor($scope);if($u['objects']>=$r['maxObjects']||$r['estimatedBytes']>$r['maxBytes']-$u['bytes'])return false;
   $check=$this->pdo->prepare('SELECT 1 FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?');$check->execute([...$scope,$r['objectId']]);
   if($check->fetchColumn()!==false)return false;
   $s=$this->pdo->prepare("INSERT INTO shared_media_quota_entries(application_id,owner_id,object_id,size_bytes,state) VALUES(?,?,?,?,'reserved')");
   return $s->execute([...$scope,$r['objectId'],$r['estimatedBytes']]);
  });
 }
 public function commit(array $r):bool{
  if(!self::id($r['objectId']??null)||!self::positive($r['actualBytes']??null)||!self::positive($r['maxBytes']??null))throw new \InvalidArgumentException('Invalid quota commit');
  return $this->transaction($r,function(array $scope)use($r):bool{
   $s=$this->pdo->prepare('SELECT size_bytes,state FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?');$s->execute([...$scope,$r['objectId']]);$old=$s->fetch(\PDO::FETCH_ASSOC);
   if(!$old)return false;
   $oldBytes=(int)$old['size_bytes'];if($old['state']==='committed')return $oldBytes===$r['actualBytes'];
   $u=$this->usageFor($scope);if($r['actualBytes']>$r['maxBytes']-$u['bytes']+$oldBytes)return false;
   $s=$this->pdo->prepare("UPDATE shared_media_quota_entries SET size_bytes=?,state='committed' WHERE application_id=? AND owner_id=? AND object_id=? AND state='reserved'");
   $s->execute([$r['actualBytes'],...$scope,$r['objectId']]);return $s->rowCount()===1;
  });
 }
 public function release(array $r):bool{
  if(!self::id($r['objectId']??null))throw new \InvalidArgumentException('Invalid quota object');
  return $this->transaction($r,function(array $scope)use($r):bool{$s=$this->pdo->prepare('DELETE FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?');$s->execute([...$scope,$r['objectId']]);return true;});
 }
 public function findEntry(array $r):?array{
  foreach(['applicationId','ownerId','objectId'] as $k)if(!self::id($r[$k]??null))throw new \InvalidArgumentException('Invalid quota lookup');
  $s=$this->pdo->prepare('SELECT object_id,size_bytes,state FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?');
  $s->execute([$r['applicationId'],$r['ownerId'],$r['objectId']]);$row=$s->fetch(\PDO::FETCH_ASSOC);
  if($row===false)return null;
  $size=filter_var($row['size_bytes'],FILTER_VALIDATE_INT);
  if($row['object_id']!==$r['objectId']||!self::positive($size)||!in_array($row['state'],['reserved','committed'],true))throw new \RuntimeException('Invalid quota lookup row');
  return ['objectId'=>$row['object_id'],'sizeBytes'=>$size,'state'=>$row['state']];
 }
 public function listEntries(array $r):array{
  if(!self::id($r['applicationId']??null)||!self::id($r['ownerId']??null)||
   (($r['afterObjectId']??null)!==null&&!self::id($r['afterObjectId']))||
   !is_int($r['limit']??null)||$r['limit']<1||$r['limit']>200)throw new \InvalidArgumentException('Invalid quota inventory page');
  $after=$r['afterObjectId']??null;$limit=$r['limit'];
  $sql='SELECT object_id,size_bytes,state FROM shared_media_quota_entries WHERE application_id=? AND owner_id=?';$args=[$r['applicationId'],$r['ownerId']];
  if($after!==null){$sql.=' AND object_id>?';$args[]=$after;}
  $sql.=' ORDER BY object_id LIMIT '.($limit+1);
  $s=$this->pdo->prepare($sql);$s->execute($args);
  $rows=$s->fetchAll(\PDO::FETCH_ASSOC);$page=array_slice($rows,0,$limit);$entries=[];
  foreach($page as $row){
   $size=filter_var($row['size_bytes']??null,FILTER_VALIDATE_INT);
   if(!self::id($row['object_id']??null)||$size===false||$size<1||!in_array($row['state'],['reserved','committed'],true))throw new \RuntimeException('Invalid quota inventory row');
   $entries[]=['objectId'=>$row['object_id'],'sizeBytes'=>$size,'state'=>$row['state']];
  }
  $done=count($rows)<=$limit;
  return ['entries'=>$entries,'done'=>$done,'nextAfter'=>$done?null:$entries[array_key_last($entries)]['objectId']];
 }
 public function usage(array $r):array{return $this->transaction($r,fn(array $scope):array=>$this->usageFor($scope));}
}
