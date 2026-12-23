<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
final class DisplayNameCodec {
 private const PREFIX='crm-name:v1:';
 public function __construct(private ContactPointCodec $codec,private \Closure $resolveKeyId){}
 private function scope(array $s,string $id):array{
  return array_replace($s,['contactId'=>$id,'pointId'=>$id,'kind'=>'displayName']);
 }
 public function seal(array $s,string $id,string $value):string{
  $r=$this->scope($s,$id);
  return self::PREFIX.json_encode($this->codec->seal($r,$value,($this->resolveKeyId)($r)),JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);
 }
 public function open(array $s,string $id,string $value):string{
  if(!str_starts_with($value,self::PREFIX)||strlen($value)>8192)throw new \InvalidArgumentException('Invalid protected display name');
  $envelope=json_decode(substr($value,strlen(self::PREFIX)),true,16,JSON_THROW_ON_ERROR);
  if(!is_array($envelope)||array_is_list($envelope))throw new \InvalidArgumentException('Invalid protected display name');
  return $this->codec->open($this->scope($s,$id),$envelope);
 }
}
