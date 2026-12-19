<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class MediaQuotaAudit
{
 public function __construct(private string $applicationId,private \Closure $listEntries,private \Closure $findMetadata,private \Closure $findObject,private \Closure $authorize,private \Closure $canMaintain){
  if(!self::id($applicationId))throw new \InvalidArgumentException('Invalid application');
 }
 private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/',$v)===1;}
 private static function size(mixed $v):bool{return is_int($v)&&$v>0&&$v<=9007199254740991;}
 public function run(array $r):array{
  $owner=$r['ownerId']??null;$after=$r['afterObjectId']??null;$limit=$r['limit']??50;
  if(!self::id($owner)||($after!==null&&!self::id($after))||!is_int($limit)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid audit scope');
  $scope=['applicationId'=>$this->applicationId,'ownerId'=>$owner,'actor'=>$r['actor']??null,'action'=>'media_quota_audit'];
  $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Media quota audit denied');};
  $gate();$page=($this->listEntries)(['applicationId'=>$this->applicationId,'ownerId'=>$owner,'afterObjectId'=>$after,'limit'=>$limit]);
  if(!is_array($page['entries']??null)||!array_is_list($page['entries'])||count($page['entries'])>$limit||!is_bool($page['done']??null)||!array_key_exists('nextAfter',$page))throw new \RuntimeException('Invalid quota page');
  $counts=array_fill_keys(['consistent','reservation_commit_pending','orphan_quota_entry','orphan_object','missing_object','deletion_release_pending','deletion_pending','owner_mismatch','invalid_metadata','size_mismatch'],0);
  $entries=[];$previous=$after;
  foreach($page['entries'] as $q){
   $gate();$id=$q['objectId']??null;$size=$q['sizeBytes']??null;$state=$q['state']??null;
   if(!self::id($id)||($previous!==null&&strcmp($id,$previous)<=0)||!self::size($size)||!in_array($state,['reserved','committed'],true))throw new \RuntimeException('Invalid quota entry');
   $previous=$id;$m=($this->findMetadata)($this->applicationId,$id);$o=($this->findObject)($this->applicationId,$id);
   if(($m!==null&&!is_array($m))||($o!==null&&(!is_array($o)||$o===[])))throw new \RuntimeException('Uncertain storage response');
   if($m!==null&&(($m['applicationId']??null)!==$this->applicationId||($m['ownerId']??null)!==$owner||($m['objectId']??null)!==$id))$category='owner_mismatch';
   elseif($m===null)$category=$o===null?'orphan_quota_entry':'orphan_object';
   elseif(!self::size($m['sizeBytes']??null)||!in_array($m['status']??null,['active','deleting'],true))$category='invalid_metadata';
   elseif($m['status']==='deleting')$category=$o===null?'deletion_release_pending':'deletion_pending';
   elseif($o===null)$category='missing_object';
   elseif($m['sizeBytes']!==$size)$category='size_mismatch';
   else $category=$state==='reserved'?'reservation_commit_pending':'consistent';
   $counts[$category]++;$entry=['objectId'=>$id,'state'=>$state,'sizeBytes'=>$size,'category'=>$category];
   if(self::size($m['sizeBytes']??null))$entry['metadataSizeBytes']=$m['sizeBytes'];
   $entries[]=$entry;
  }
  if($page['done']?$page['nextAfter']!==null:($entries===[]||$page['nextAfter']!==$previous))throw new \RuntimeException('Invalid quota cursor');
  $gate();return ['applicationId'=>$this->applicationId,'ownerId'=>$owner,'entries'=>$entries,'counts'=>$counts,'done'=>$page['done'],'nextAfter'=>$page['nextAfter'],'clean'=>$counts['consistent']===count($entries),'repairPerformed'=>false,'retirementAuthorized'=>false];
 }
}
