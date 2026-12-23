<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use SharedPlatform\Security\Envelope;
final class TaskCodec {
 public function __construct(private string $applicationId,private \Closure $keyProvider,private \Closure $authorize){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new \InvalidArgumentException('Invalid identifier');
  return $v;
 }
 private function scope(array $r,string $action):array{
  if(($r['applicationId']??null)!==$this->applicationId)throw new \RuntimeException('CRM application mismatch');
  foreach(['workspaceId','contactId','taskId','actorId'] as $k)self::id($r[$k]??null);
  $s=['applicationId'=>$this->applicationId,'action'=>$action];
  foreach(['workspaceId','contactId','taskId','actorId'] as $k)$s[$k]=$r[$k];
  if(($this->authorize)($s)!==true)throw new \RuntimeException('CRM access denied');
  return ['applicationId'=>$this->applicationId,'ownerId'=>$r['workspaceId'],'objectId'=>'task:'.$r['taskId']];
 }
 private function key(string $id,array $context):string{
  $key=($this->keyProvider)(self::id($id),['applicationId'=>$this->applicationId,'workspaceId'=>$context['ownerId'],'purpose'=>'crm.task']);
  if(!is_string($key)||strlen($key)!==32)throw new \InvalidArgumentException('Invalid CRM key');
  return $key;
 }
 private static function value(mixed $v):string{
  if(!is_string($v)||strlen($v)>4096||!preg_match('//u',$v)||trim($v)==='')throw new \InvalidArgumentException('Invalid task value');
  return $v;
 }
 public function seal(array $r,string $value,string $keyId):array{
  $context=$this->scope($r,'task.write');
  $bytes=json_encode([$r['contactId'],self::value($value)],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
  return Envelope::encrypt($bytes,$this->key($keyId,$context),$keyId,$context);
 }
 public function open(array $r,array $envelope):string{
  $context=$this->scope($r,'task.read');
  if(!is_string($envelope['data']??null)||strlen($envelope['data'])>35000)throw new \InvalidArgumentException('Invalid task envelope');
  $id=self::id($envelope['keyId']??null);
  $parsed=json_decode(Envelope::decrypt($envelope,$this->key($id,$context),$id,$context),true,8,JSON_THROW_ON_ERROR);
  if(!is_array($parsed)||!array_is_list($parsed)||count($parsed)!==2||$parsed[0]!==$r['contactId'])throw new \RuntimeException('Invalid task binding');
  return self::value($parsed[1]);
 }
}
