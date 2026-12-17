<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;

final class MediaIntegrityInspector
{
    private static function id(mixed $v,int $max=256):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function result(string $status,bool $verified=false,?bool $usesKey=null):array{return compact('status','verified','usesKey');}
    public function __construct(private string $applicationId,private MediaMetadataStore $metadata,private MediaObjectStore $objects,private KeyProvider $keys,private \Closure $authorize){
        if(!self::id($applicationId))throw new \InvalidArgumentException('Invalid media inspection configuration');
    }
    public function inspect(string $objectId,string $keyId,mixed $actor=null):array{
        if(!preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$objectId)||!self::id($keyId,128))throw new \InvalidArgumentException('Invalid inspection scope');
        $applicationId=$this->applicationId;$scope=compact('applicationId','objectId','keyId','actor')+['action'=>'integrity_inspect'];
        if(($this->authorize)($scope)!==true)throw new \RuntimeException('Media inspection denied');
        try{$row=$this->metadata->find($applicationId,$objectId);}catch(\Throwable){return self::result('metadata_unavailable');}
        if(!$row)return self::result('metadata_missing');
        $target=$row['rotationTargetKeyId']??null;
        if(($row['applicationId']??null)!==$applicationId||($row['objectId']??null)!==$objectId||!self::id($row['ownerId']??null)||!self::id($row['keyId']??null,128)||!in_array($row['status']??null,['active','deleting'],true)||!is_int($row['sizeBytes']??null)||$row['sizeBytes']<12||$row['sizeBytes']>10485760||!in_array($row['mimeType']??null,['image/jpeg','image/png','image/webp'],true)||($target!==null&&(!self::id($target,128)||$target===$row['keyId'])))return self::result('metadata_invalid');
        if(($this->authorize)($scope+['ownerId'=>$row['ownerId']])!==true)throw new \RuntimeException('Media inspection denied');
        try{$e=$this->objects->get($applicationId,$objectId);}catch(\Throwable){return self::result('object_unavailable');}
        if($e===null)return self::result('object_missing');
        if(!self::id($e['keyId']??null,128)||!in_array($e['keyId'],[$row['keyId'],$target],true))return self::result('key_mismatch');
        try{$key=$this->keys->getKey($e['keyId']);}catch(\Throwable){return self::result('key_unavailable');}
        try{
            $plain=Envelope::decrypt($e,$key,$e['keyId'],['applicationId'=>$applicationId,'objectId'=>$objectId,'ownerId'=>$row['ownerId']]);
            if(strlen($plain)!==$row['sizeBytes']||MediaService::sniffImage($plain)!==$row['mimeType'])return self::result('content_invalid');
            return self::result($row['status']==='deleting'||$target!==null?'pending':'verified',true,$e['keyId']===$keyId);
        }catch(\Throwable){return self::result('authentication_failed');}
        finally{unset($key,$plain);}
    }
}
