<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class MediaQuotaReverseAudit
{
 public function __construct(private string $applicationId,private \Closure $listIds,private \Closure $findMetadata,private \Closure $findQuota,private \Closure $authorize,private \Closure $canMaintain){
  if(!self::id($applicationId))throw new \InvalidArgumentException('Invalid application');
 }
 private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/',$v)===1;}
 private static function uuid(mixed $v):bool{return is_string($v)&&preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/',$v)===1;}
 public function run(array $r):array{
  $owner=$r['ownerId']??null;$after=$r['after']??null;$limit=$r['limit']??50;
  if(!self::id($owner)||($after!==null&&!self::uuid($after))||!is_int($limit)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid reverse audit scope');
  $scope=['applicationId'=>$this->applicationId,'ownerId'=>$owner,'actor'=>$r['actor']??null,'action'=>'media_quota_audit'];
  $gate=function()use($scope):void{if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Media quota audit denied');};
  $gate();
  $ids=($this->listIds)(['applicationId'=>$this->applicationId,'ownerId'=>$owner,'after'=>$after,'limit'=>$limit+1]);
  if(!is_array($ids)||!array_is_list($ids)||count($ids)>$limit+1)throw new \RuntimeException('Invalid metadata inventory');
  $previous=$after;
  foreach($ids as $id){if(!self::uuid($id)||($previous!==null&&strcmp($id,$previous)<=0))throw new \RuntimeException('Invalid metadata inventory order');$previous=$id;}
  $entries=[];
  foreach(array_slice($ids,0,$limit) as $id){
   $gate();$m=($this->findMetadata)($this->applicationId,$id);
   if(!is_array($m)||($m['applicationId']??null)!==$this->applicationId||($m['ownerId']??null)!==$owner||($m['objectId']??null)!==$id||!is_int($m['sizeBytes']??null)||$m['sizeBytes']<1||!in_array($m['status']??null,['active','deleting'],true))throw new \RuntimeException('Metadata inventory changed or invalid');
   $q=($this->findQuota)(['applicationId'=>$this->applicationId,'ownerId'=>$owner,'objectId'=>$id]);
   if($q!==null&&(!is_array($q)||($q['objectId']??null)!==$id||!is_int($q['sizeBytes']??null)||$q['sizeBytes']<1||!in_array($q['state']??null,['reserved','committed'],true)))throw new \RuntimeException('Invalid quota lookup result');
   $entries[]=['objectId'=>$id,'metadataSizeBytes'=>$m['sizeBytes'],'category'=>$q!==null?'quota_present':($m['status']==='deleting'?'deleting_without_quota':'metadata_without_quota')];
  }
  $gate();$done=count($ids)<=$limit;
  return ['entries'=>$entries,'done'=>$done,'nextAfter'=>$done?null:$entries[array_key_last($entries)]['objectId'],'repairPerformed'=>false];
 }
}
