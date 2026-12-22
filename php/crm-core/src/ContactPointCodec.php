<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use SharedPlatform\Security\Envelope;
final class ContactPointCodec {
 public function __construct(private string $applicationId,private \Closure $keyProvider,private \Closure $authorize){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new \InvalidArgumentException('Invalid identifier');
  return $v;
 }
 private function scope(array $r,string $action):array{
  if(array_key_exists('applicationId',$r)&&$r['applicationId']!==$this->applicationId)throw new \RuntimeException('CRM application mismatch');
  foreach(['workspaceId','contactId','pointId','actorId'] as $k)self::id($r[$k]??null);
  if(!in_array($r['kind']??null,['email','phone','telegram','max','other','displayName'],true))throw new \InvalidArgumentException('Invalid contact point kind');
  $s=['applicationId'=>$this->applicationId,'action'=>$action];
  foreach(['workspaceId','contactId','pointId','actorId','kind'] as $k)$s[$k]=$r[$k];
  if(($this->authorize)($s)!==true)throw new \RuntimeException('CRM access denied');
  return ['applicationId'=>$this->applicationId,'ownerId'=>$r['workspaceId'],'objectId'=>'crm:'.$r['pointId']];
 }
 private function key(string $id):string{
  $key=($this->keyProvider)(self::id($id));
  if(!is_string($key)||strlen($key)!==32)throw new \InvalidArgumentException('Invalid CRM key');
  return $key;
 }
 private static function value(mixed $v):string{
  if(!is_string($v)||strlen($v)>1024||!preg_match('//u',$v)||trim($v)==='')throw new \InvalidArgumentException('Invalid contact point value');
  return $v;
 }
 public function seal(array $r,string $value,string $keyId):array{
  $context=$this->scope($r,'contactPoint.write');
  $bytes=json_encode([$r['contactId'],$r['kind'],self::value($value)],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
  return Envelope::encrypt($bytes,$this->key($keyId),$keyId,$context);
 }
 public function open(array $r,array $envelope):string{
  $context=$this->scope($r,'contactPoint.read');
  if(!is_string($envelope['data']??null)||strlen($envelope['data'])>4096)throw new \InvalidArgumentException('Invalid contact point envelope');
  $id=self::id($envelope['keyId']??null);
  $parsed=json_decode(Envelope::decrypt($envelope,$this->key($id),$id,$context),true,8,JSON_THROW_ON_ERROR);
  if(!is_array($parsed)||!array_is_list($parsed)||count($parsed)!==3||$parsed[0]!==$r['contactId']||$parsed[1]!==$r['kind'])throw new \RuntimeException('Invalid contact point binding');
  return self::value($parsed[2]);
 }
}
