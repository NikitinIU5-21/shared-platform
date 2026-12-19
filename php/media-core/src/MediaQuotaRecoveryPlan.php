<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class MediaQuotaRecoveryPlan
{
 public function __construct(private string $applicationId,private PdoMediaMaintenanceBarrier $barrier,private \Closure $audit,private \Closure $reverseAudit,private \Closure $authorize,private \Closure $hasHold,private ?\Closure $verifyObject=null){
  if(!self::id($applicationId))throw new \InvalidArgumentException('Invalid application');
 }
 private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/',$v)===1;}
 private static function size(mixed $v):bool{return is_int($v)&&$v>0&&$v<=9007199254740991;}
 public function run(array $r):array{
  $owner=$r['ownerId']??null;$limit=$r['limit']??50;
  if(!self::id($owner)||!is_int($limit)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid recovery scope');
  $scope=['applicationId'=>$this->applicationId,'ownerId'=>$owner,'actor'=>$r['actor']??null,'action'=>'media_quota_recovery_plan'];
  $gate=function()use($scope){if(($this->authorize)($scope)!==true)throw new \RuntimeException('Recovery plan denied');};
  $gate();
  return $this->barrier->withMaintenance($this->applicationId,function($lease)use($scope,$gate,$r,$limit,$owner){
   $check=function()use($gate,$lease){$gate();if($lease['assertHeld']()!==true)throw new \RuntimeException('Maintenance barrier lost');};
   $check();$forward=($this->audit)(['ownerId'=>$owner,'actor'=>$scope['actor'],'afterObjectId'=>$r['afterObjectId']??null,'limit'=>$limit]);
   $check();$reverse=($this->reverseAudit)(['ownerId'=>$owner,'actor'=>$scope['actor'],'after'=>$r['after']??null,'limit'=>$limit]);
   $candidates=[];$objects=0;$bytes=0;$unknown=0;
   foreach(['quota'=>$forward,'metadata'=>$reverse] as $direction=>$page){
    if(!is_array($page['entries']??null)||count($page['entries'])>$limit||($page['repairPerformed']??null)!==false)throw new \RuntimeException('Invalid audit page');
    foreach($page['entries'] as $entry){
     $check();$id=$entry['objectId']??null;$category=$entry['category']??null;
     if(!self::id($id)||!is_string($category))throw new \RuntimeException('Invalid audit entry');
     if(in_array($category,['consistent','quota_present'],true))continue;
     $held=($this->hasHold)($scope+['objectId'=>$id]);if(!is_bool($held))throw new \RuntimeException('Hold status unavailable');
     $delta=null;$size=$entry['metadataSizeBytes']??null;
     if(!$held&&$direction==='quota'&&$category==='reservation_commit_pending'&&self::size($size)&&$size===($entry['sizeBytes']??null))$delta=['objects'=>0,'bytes'=>0];
     if(!$held&&$direction==='metadata'&&$category==='metadata_without_quota'&&self::size($size))$delta=['objects'=>1,'bytes'=>$size];
     $authenticated=false;
     if($delta!==null&&$this->verifyObject!==null){
      $check();$verified=($this->verifyObject)(['ownerId'=>$owner,'objectId'=>$id,'actor'=>$scope['actor']]);$check();
      if(!is_array($verified)||($verified['authenticated']??null)!==true||($verified['applicationId']??null)!==$this->applicationId||($verified['ownerId']??null)!==$owner||($verified['objectId']??null)!==$id||($verified['sizeBytes']??null)!==$size||($verified['repairAuthorized']??null)!==false)throw new \RuntimeException('Invalid object verification');
      $authenticated=true;
     }
     if($delta!==null){$objects+=$delta['objects'];$bytes+=$delta['bytes'];if($bytes>9007199254740991)throw new \RuntimeException('Recovery estimate overflow');}elseif(!$held)$unknown++;
     $candidates[]=['direction'=>$direction,'objectId'=>$id,'category'=>$category,'disposition'=>$held?'protected':'manual_review','delta'=>$delta,'authenticated'=>$authenticated];
    }
   }
   $check();
   return ['applicationId'=>$this->applicationId,'ownerId'=>$owner,'candidates'=>$candidates,'estimate'=>['potentialObjects'=>$objects,'potentialBytes'=>$bytes,'unestimated'=>$unknown,'complete'=>false],'forward'=>['done'=>$forward['done'],'nextAfter'=>$forward['nextAfter']],'reverse'=>['done'=>$reverse['done'],'nextAfter'=>$reverse['nextAfter']],'dryRun'=>true,'repairPerformed'=>false,'repairAuthorized'=>false];
  });
 }
}
