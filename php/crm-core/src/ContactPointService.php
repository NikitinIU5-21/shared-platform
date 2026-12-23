<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
final class ContactPointService {
 public function __construct(private string $applicationId,private PdoContactPointStore $store,private ContactPointCodec $codec,private \Closure $authorize,private \Closure $activeKeyId){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new \InvalidArgumentException('Invalid identifier');
  return $v;
 }
 private function scope(array $ctx,string $contactId,string $pointId,string $kind,string $action):array{
  if(!in_array($kind,['email','phone','telegram','max','other','displayName'],true))throw new \InvalidArgumentException('Invalid kind');
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'contactId'=>self::id($contactId),'pointId'=>self::id($pointId),'kind'=>$kind];
  if(($this->authorize)($s+['action'=>$action])!==true)throw new \RuntimeException('CRM access denied');
  return $s;
 }
 private function view(array $s,array $r):array{
  foreach(['contactId','pointId','kind'] as $k)if(($r[$k]??null)!==$s[$k])throw new \RuntimeException('Invalid point binding');
  $r['value']=$this->codec->open($s,$r['envelope']);unset($r['envelope']);return $r;
 }
 private static function now():string{return (new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');}
 public function create(array $ctx,string $contactId,string $kind,string $value):array{
  $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);
  $id=vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));
  $s=$this->scope($ctx,$contactId,$id,$kind,'contactPoint.create');
  $envelope=$this->codec->seal($s,$value,self::id(($this->activeKeyId)($s)));
  return $this->view($s,$this->store->insert($s,['envelope'=>$envelope,'createdAt'=>self::now()]));
 }
 public function get(array $ctx,string $contactId,string $pointId,string $kind):?array{
  $s=$this->scope($ctx,$contactId,$pointId,$kind,'contactPoint.read');$r=$this->store->get($s);
  return $r===null?null:$this->view($s,$r);
 }
 public function update(array $ctx,string $contactId,string $pointId,string $kind,int $revision,string $value):array{
  if($revision<1||$revision>=9007199254740991)throw new \InvalidArgumentException('Invalid revision');
  $s=$this->scope($ctx,$contactId,$pointId,$kind,'contactPoint.update');
  $envelope=$this->codec->seal($s,$value,self::id(($this->activeKeyId)($s)));
  return $this->view($s,$this->store->update($s,$revision,['envelope'=>$envelope,'updatedAt'=>self::now()]));
 }
}
