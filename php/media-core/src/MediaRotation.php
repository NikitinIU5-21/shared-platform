<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class MediaRotation
{
    public function __construct(private string $applicationId,private MediaRotationStore $store,private MediaObjectStore $objects,private \Closure $replace,private KeyProvider $keys,private \Closure $authorize)
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid rotation application');
    }
    public static function validId(mixed $v,int $max=256):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private function scope(array $input,string $action):array
    {
        $target=$this->keys->activeKeyId();
        if(!self::validId($input['sourceKeyId']??null,128)||$input['sourceKeyId']===$target)throw new \InvalidArgumentException('Invalid media rotation scope');
        $c=['applicationId'=>$this->applicationId,'sourceKeyId'=>$input['sourceKeyId'],'targetKeyId'=>$target];
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Media rotation forbidden');
        return $c;
    }
    public function countRemaining(array $input):int{return $this->store->countRemaining($this->scope($input,'rotation_count'));}
    public function runBatch(array $input):array
    {
        $limit=$input['limit']??5;if(!is_int($limit)||$limit<1||$limit>20)throw new \InvalidArgumentException('Invalid media rotation limit');
        $c=$this->scope($input,'rotation_run');$rotated=0;
        for(;$rotated<$limit;$rotated++){
            if(($this->authorize)($c+['action'=>'rotation_run','context'=>$input['context']??null])!==true)throw new \RuntimeException('Media rotation forbidden');
            $ok=$this->store->rotateOne($c,function(array $r)use($c,$input):void{
                if(!is_string($r['objectId']??null)||preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$r['objectId'])!==1||!self::validId($r['ownerId']??null)||!is_int($r['sizeBytes']??null)||$r['sizeBytes']<12||$r['sizeBytes']>10485760)throw new \RuntimeException('Invalid media rotation row');
                if(($this->authorize)($c+['action'=>'rotation_run','objectId'=>$r['objectId'],'ownerId'=>$r['ownerId'],'context'=>$input['context']??null])!==true)throw new \RuntimeException('Media rotation forbidden');
                $context=['applicationId'=>$this->applicationId,'ownerId'=>$r['ownerId'],'objectId'=>$r['objectId']];
                $e=$this->objects->get($this->applicationId,$r['objectId']);
                if(!$e||!in_array($e['keyId']??null,[$c['sourceKeyId'],$c['targetKeyId']],true))throw new \RuntimeException('Unexpected media rotation envelope');
                $key=$this->keys->getKey($e['keyId']);$plain=null;$active=null;
                try{
                    $plain=Envelope::decrypt($e,$key,$e['keyId'],$context);
                    if(strlen($plain)!==$r['sizeBytes']||MediaService::sniffImage($plain)!==$r['mimeType'])throw new \RuntimeException('Media rotation integrity check failed');
                    $active=$this->keys->activeKey();
                    if($active['keyId']!==$c['targetKeyId'])throw new \RuntimeException('Rotation target changed');
                    $out=Envelope::encrypt($plain,$active['key'],$active['keyId'],$context);
                    if(($this->replace)($this->applicationId,$r['objectId'],$out)!==true)throw new \RuntimeException('Media rotation replacement failed');
                }finally{unset($key,$plain,$active);}
            });
            if(!$ok)break;
        }
        return ['rotated'=>$rotated,'remaining'=>$this->store->countRemaining($c)];
    }
}
