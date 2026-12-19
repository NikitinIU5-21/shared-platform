<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
use SharedPlatform\Security\Envelope;
final class MediaQuotaObjectVerifier{
 public function __construct(private string $applicationId,private \Closure $findMetadata,private \Closure $findObject,private \Closure $getKey,private \Closure $authorize){
  if(!self::id($applicationId))throw new \InvalidArgumentException('Invalid application');
 }
 private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/',$v)===1;}
 public function verify(array $r):array{
  $owner=$r['ownerId']??null;$id=$r['objectId']??null;
  if(!self::id($owner)||!self::id($id))throw new \InvalidArgumentException('Invalid scope');
  $context=['applicationId'=>$this->applicationId,'ownerId'=>$owner,'objectId'=>$id];
  $scope=$context+['actor'=>$r['actor']??null,'action'=>'media_quota_verify'];
  $gate=function()use($scope){if(($this->authorize)($scope)!==true)throw new \RuntimeException('Verification denied');};
  $gate();$m=($this->findMetadata)($this->applicationId,$id);
  if(!is_array($m)||($m['applicationId']??null)!==$this->applicationId||($m['ownerId']??null)!==$owner||($m['objectId']??null)!==$id||($m['status']??null)!=='active'||!is_int($m['sizeBytes']??null)||$m['sizeBytes']<1||$m['sizeBytes']>10485760)throw new \RuntimeException('Invalid verification metadata');
  $e=($this->findObject)($this->applicationId,$id);
  if(!is_array($e)||!self::id($e['keyId']??null)||$e['keyId']!==($m['keyId']??null)||array_key_exists('rotationTargetKeyId',$m))throw new \RuntimeException('Object unavailable or rotation pending');
  $gate();$key=null;$bytes=null;
  try{
   $key=($this->getKey)($e['keyId']);
   $bytes=Envelope::decrypt($e,$key,$e['keyId'],$context);
   if(strlen($bytes)!==$m['sizeBytes'])throw new \RuntimeException('Verified size mismatch');
   $gate();return $context+['sizeBytes'=>strlen($bytes),'authenticated'=>true,'repairAuthorized'=>false];
  }finally{if(function_exists('sodium_memzero')){if(is_string($key))sodium_memzero($key);if(is_string($bytes))sodium_memzero($bytes);}unset($key,$bytes);}
 }
}
