<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class MediaQuotaRepair{
 public function __construct(private string $applicationId,private PdoMediaMaintenanceBarrier $barrier,private PdoMediaQuotaStore $quota,private \Closure $verifyObject,private \Closure $authorize,private \Closure $hasHold,private int $maxObjects=1000,private int $maxBytes=1073741824,private ?\Closure $audit=null){
  if(!self::id($applicationId)||$maxObjects<1||$maxBytes<1||$maxObjects>9007199254740991||$maxBytes>9007199254740991)throw new \InvalidArgumentException('Invalid repair configuration');
 }
 private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/',$v)===1;}
 public function run(array $r):array{
  $owner=$r['ownerId']??null;$id=$r['objectId']??null;
  if(!self::id($owner)||!self::id($id)||($r['approved']??false)!==true)throw new \RuntimeException('Explicit repair approval required');
  $context=['applicationId'=>$this->applicationId,'ownerId'=>$owner,'objectId'=>$id];
  $scope=$context+['actor'=>$r['actor']??null,'action'=>'media_quota_repair'];
  $gate=function()use($scope){if(($this->authorize)($scope)!==true)throw new \RuntimeException('Repair denied');};
  $gate();
  return $this->barrier->withMaintenance($this->applicationId,function($lease)use($context,$scope,$gate){
   $check=function()use($lease,$scope,$gate){$gate();if($lease['assertHeld']()!==true)throw new \RuntimeException('Maintenance barrier lost');if(($this->hasHold)($scope)!==false)throw new \RuntimeException('Object protected or hold unknown');};
   $check();$v=($this->verifyObject)(['ownerId'=>$context['ownerId'],'objectId'=>$context['objectId'],'actor'=>$scope['actor']]);
   $size=$v['sizeBytes']??null;
   if(!is_array($v)||($v['authenticated']??null)!==true||($v['applicationId']??null)!==$context['applicationId']||($v['ownerId']??null)!==$context['ownerId']||($v['objectId']??null)!==$context['objectId']||($v['repairAuthorized']??null)!==false||!is_int($size)||$size<1||$size>10485760)throw new \RuntimeException('Invalid verification evidence');
   $check();$q=$this->quota->findEntry($context);
   if($q!==null&&($q['sizeBytes']!==$size||$q['objectId']!==$context['objectId']||!in_array($q['state'],['reserved','committed'],true)))throw new \RuntimeException('Quota conflict');
   $check();if(($q['state']??null)==='committed')return $context+['changed'=>false,'state'=>'committed'];
   if($this->audit===null)throw new \RuntimeException('Repair audit writer required');
   if(($this->audit)($scope+['phase'=>'started'])!==true)throw new \RuntimeException('Repair audit unavailable');
   try{
   $check();
   if($q===null&&$this->quota->reserve($context+['estimatedBytes'=>$size,'maxObjects'=>$this->maxObjects,'maxBytes'=>$this->maxBytes])!==true)throw new \RuntimeException('Reservation failed');
   $check();if($this->quota->commit($context+['actualBytes'=>$size,'maxBytes'=>$this->maxBytes])!==true)throw new \RuntimeException('Commit failed');
   $check();
   if(($this->audit)($scope+['phase'=>'committed'])!==true)throw new \RuntimeException('Repair audit unavailable');
   return $context+['changed'=>true,'state'=>'committed'];
   }catch(\Throwable $e){try{($this->audit)($scope+['phase'=>'outcome_unknown']);}catch(\Throwable){}throw $e;}
  });
 }
}
