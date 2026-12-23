<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use SharedPlatform\Security\Envelope;
final class ActivityCodec {
 public function __construct(private string $applicationId,private \Closure $keyProvider,private \Closure $authorize){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new \InvalidArgumentException('Invalid identifier');
  return $v;
 }
 private function scope(array $r,string $action):array{
  if(($r['applicationId']??null)!==$this->applicationId)throw new \RuntimeException('CRM application mismatch');
  foreach(['workspaceId','contactId','activityId','actorId'] as $k)self::id($r[$k]??null);
  if(!in_array($r['kind']??null,['call','meeting','message','note'],true))throw new \InvalidArgumentException('Invalid activity kind');
  $s=['applicationId'=>$this->applicationId,'action'=>$action];
  foreach(['workspaceId','contactId','activityId','actorId','kind'] as $k)$s[$k]=$r[$k];
  if(($this->authorize)($s)!==true)throw new \RuntimeException('CRM access denied');
  return ['applicationId'=>$this->applicationId,'ownerId'=>$r['workspaceId'],'objectId'=>'activity:'.$r['activityId']];
 }
 private function key(string $id,array $context):string{
  $key=($this->keyProvider)(self::id($id),['applicationId'=>$this->applicationId,'workspaceId'=>$context['ownerId'],'purpose'=>'crm.activity']);
  if(!is_string($key)||strlen($key)!==32)throw new \InvalidArgumentException('Invalid CRM key');
  return $key;
 }
 private static function value(mixed $v):string{
  if(!is_string($v)||strlen($v)>4096||!preg_match('//u',$v)||trim($v)==='')throw new \InvalidArgumentException('Invalid activity value');
  return $v;
 }
 public function seal(array $r,string $value,string $keyId):array{
  $context=$this->scope($r,'activity.write');
  $bytes=json_encode([$r['contactId'],$r['kind'],self::value($value)],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
  return Envelope::encrypt($bytes,$this->key($keyId,$context),$keyId,$context);
 }
 public function open(array $r,array $envelope):string{
  $context=$this->scope($r,'activity.read');
  if(!is_string($envelope['data']??null)||strlen($envelope['data'])>35000)throw new \InvalidArgumentException('Invalid activity envelope');
  $id=self::id($envelope['keyId']??null);
  $parsed=json_decode(Envelope::decrypt($envelope,$this->key($id,$context),$id,$context),true,8,JSON_THROW_ON_ERROR);
  if(!is_array($parsed)||!array_is_list($parsed)||count($parsed)!==3||$parsed[0]!==$r['contactId']||$parsed[1]!==$r['kind'])throw new \RuntimeException('Invalid activity binding');
  return self::value($parsed[2]);
 }
}
