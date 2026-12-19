<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class MediaService
{
    private const FORMATS=['image/jpeg','image/png','image/webp'];
    private const MAX_TIME=9007199254740991;
    private \Closure $processor;
    private \Closure $authorize;
    private \Closure $clock;
    public function __construct(
        private string $applicationId,
        private MediaObjectStore $objects,
        private MediaMetadataStore $metadata,
        private KeyProvider $keys,
        \Closure $processor,
        \Closure $authorize,
        private int $maxInputBytes=10485760,
        private int $maxOutputBytes=10485760,
        private int $maxDimension=12000,
        private int $maxPixels=40000000,
        ?\Closure $clock=null,
        private ?PdoMediaMaintenanceBarrier $maintenanceBarrier=null
    ){
        if(!self::validId($applicationId)||$maxInputBytes<12||$maxInputBytes>10485760||
            $maxOutputBytes<12||$maxOutputBytes>10485760||$maxDimension<1||$maxDimension>20000||
            $maxPixels<1||$maxPixels>100000000)throw new \InvalidArgumentException('Invalid media service configuration');
        $this->processor=$processor;$this->authorize=$authorize;$this->clock=$clock??static fn():int=>time();
    }
    private static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function sniffImage(mixed $bytes):string
    {
        if(!is_string($bytes)||strlen($bytes)<12)throw new \InvalidArgumentException('Unsupported image content');
        if(substr($bytes,0,3)==="\xFF\xD8\xFF")return 'image/jpeg';
        if(substr($bytes,0,8)==="\x89PNG\r\n\x1A\n")return 'image/png';
        if(substr($bytes,0,4)==='RIFF'&&substr($bytes,8,4)==='WEBP')return 'image/webp';
        throw new \InvalidArgumentException('Unsupported image content');
    }
    private function now():int
    {
        $t=($this->clock)();if(!is_int($t)||$t<0||$t>self::MAX_TIME)throw new \InvalidArgumentException('Invalid timestamp');return $t;
    }
    private function context(string $ownerId,string $objectId):array{return ['applicationId'=>$this->applicationId,'ownerId'=>$ownerId,'objectId'=>$objectId];}
    private function findAuthorized(mixed $actorId,mixed $objectId,string $action):?array
    {
        if(!self::validId($actorId)||!self::validId($objectId))return null;
        $r=$this->metadata->find($this->applicationId,$objectId);
        if($r===null||($r['applicationId']??null)!==$this->applicationId||($r['objectId']??null)!==$objectId||
            !self::validId($r['ownerId']??null)||!in_array($r['status']??null,['active','deleting'],true))return null;
        if(($this->authorize)(['actorId'=>$actorId,'ownerId'=>$r['ownerId'],'action'=>$action,'object'=>$r])!==true)return null;
        return $r;
    }
    public function upload(mixed $actorId,mixed $ownerId,mixed $bytes):array
    {
        $work=fn()=>$this->uploadInternal($actorId,$ownerId,$bytes);
        return $this->maintenanceBarrier?$this->maintenanceBarrier->withMutation($this->applicationId,$work):$work();
    }
    private function uploadInternal(mixed $actorId,mixed $ownerId,mixed $bytes):array
    {
        if(!self::validId($actorId)||!self::validId($ownerId)||!is_string($bytes)||strlen($bytes)<12||strlen($bytes)>$this->maxInputBytes)
            throw new \InvalidArgumentException('Invalid media upload');
        if(($this->authorize)(['actorId'=>$actorId,'ownerId'=>$ownerId,'action'=>'upload','object'=>null])!==true)
            throw new \RuntimeException('Media access denied');
        $sourceMime=self::sniffImage($bytes);
        $processed=($this->processor)(['bytes'=>$bytes,'sourceMimeType'=>$sourceMime,'maxOutputBytes'=>$this->maxOutputBytes,
            'maxDimension'=>$this->maxDimension,'maxPixels'=>$this->maxPixels,'stripMetadata'=>true]);
        $out=$processed['bytes']??null;$mime=$processed['mimeType']??null;$width=$processed['width']??null;$height=$processed['height']??null;
        if(!is_string($out)||strlen($out)<12||strlen($out)>$this->maxOutputBytes||!in_array($mime,self::FORMATS,true)||
            self::sniffImage($out)!==$mime||($processed['reencoded']??null)!==true||($processed['metadataRemoved']??null)!==true||
            !is_int($width)||$width<1||$width>$this->maxDimension||!is_int($height)||$height<1||$height>$this->maxDimension||
            $width*$height>$this->maxPixels)throw new \InvalidArgumentException('Image processor returned an unsafe result');
        $objectId=self::uuid();$createdAt=$this->now();$sizeBytes=strlen($out);$active=$this->keys->activeKey();
        try{$envelope=Envelope::encrypt($out,$active['key'],$active['keyId'],$this->context($ownerId,$objectId));}
        finally{if(isset($active['key']))unset($active['key']);}
        if(!$this->objects->put($this->applicationId,$objectId,$envelope))throw new \RuntimeException('Private media object was not stored');
        $record=['applicationId'=>$this->applicationId,'objectId'=>$objectId,'ownerId'=>$ownerId,'mimeType'=>$mime,
            'sizeBytes'=>$sizeBytes,'width'=>$width,'height'=>$height,'keyId'=>$envelope['keyId'],
            'createdAt'=>$createdAt,'status'=>'active'];
        try{if(!$this->metadata->insert($record))throw new \RuntimeException('Media metadata was not stored');}
        catch(\Throwable $e){try{$this->objects->delete($this->applicationId,$objectId);}catch(\Throwable){}throw $e;}
        return $record;
    }
    public function get(mixed $actorId,mixed $objectId):?array
    {
        $r=$this->findAuthorized($actorId,$objectId,'read');
        if($r===null||$r['status']!=='active')return null;
        $envelope=$this->objects->get($this->applicationId,$objectId);
        if($envelope===null)throw new \RuntimeException('Private media object is missing');
        if(($envelope['keyId']??null)!==$r['keyId']&&($envelope['keyId']??null)!==($r['rotationTargetKeyId']??null)){
            $fresh=$this->findAuthorized($actorId,$objectId,'read');
            if($fresh===null||$fresh['status']!=='active'||$fresh['ownerId']!==$r['ownerId'])return null;
            $r=$fresh;
        }
        if(!is_string($envelope['keyId']??null)||($envelope['keyId']!==$r['keyId']&&$envelope['keyId']!==($r['rotationTargetKeyId']??null))||!in_array($r['mimeType']??null,self::FORMATS,true)||
            !is_int($r['sizeBytes']??null)||$r['sizeBytes']<1||!is_int($r['width']??null)||$r['width']<1||$r['width']>$this->maxDimension||
            !is_int($r['height']??null)||$r['height']<1||$r['height']>$this->maxDimension||$r['width']*$r['height']>$this->maxPixels)
            throw new \RuntimeException('Stored media metadata is invalid');
        $key=$this->keys->getKey($envelope['keyId']??'');
        try{$bytes=Envelope::decrypt($envelope,$key,$envelope['keyId'],$this->context($r['ownerId'],$objectId));}
        finally{unset($key);}
        if(strlen($bytes)!==$r['sizeBytes']||strlen($bytes)>$this->maxOutputBytes||self::sniffImage($bytes)!==$r['mimeType'])throw new \RuntimeException('Stored media integrity check failed');
        return ['objectId'=>$objectId,'mimeType'=>$r['mimeType'],'width'=>$r['width'],'height'=>$r['height'],'bytes'=>$bytes];
    }
    public function delete(mixed $actorId,mixed $objectId):bool
    {
        $work=fn()=>$this->deleteInternal($actorId,$objectId);
        return $this->maintenanceBarrier?$this->maintenanceBarrier->withMutation($this->applicationId,$work):$work();
    }
    private function deleteInternal(mixed $actorId,mixed $objectId):bool
    {
        $r=$this->findAuthorized($actorId,$objectId,'delete');
        if($r===null)return false;
        if(!$this->metadata->markDeleting($this->applicationId,$objectId,$r['ownerId']))return false;
        if(!$this->objects->delete($this->applicationId,$objectId))throw new \RuntimeException('Private media deletion is pending');
        if(!$this->metadata->delete($this->applicationId,$objectId,$r['ownerId']))throw new \RuntimeException('Media metadata deletion is pending');
        return true;
    }
    private static function uuid():string
    {
        $b=random_bytes(16);$b[6]=chr((ord($b[6])&0x0f)|0x40);$b[8]=chr((ord($b[8])&0x3f)|0x80);
        $h=bin2hex($b);return substr($h,0,8).'-'.substr($h,8,4).'-'.substr($h,12,4).'-'.substr($h,16,4).'-'.substr($h,20);
    }
}
