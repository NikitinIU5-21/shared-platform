<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\EnvelopeRotation;
final class ArchiveRotation
{
    public function __construct(private string $applicationId,private ArchiveRotationStore $store,private KeyProvider $keys,private \Closure $authorize)
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid rotation application');
    }
    public static function validId(mixed $v,int $max=256):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private function scope(array $input,string $action):array
    {
        $target=$this->keys->activeKeyId();
        if(!in_array($input['kind']??null,['archives','stream_seals','stream_chunks'],true)||!self::validId($input['sourceKeyId']??null,128)||$input['sourceKeyId']===$target)throw new \InvalidArgumentException('Invalid archive rotation scope');
        $c=['applicationId'=>$this->applicationId,'kind'=>$input['kind'],'sourceKeyId'=>$input['sourceKeyId'],'targetKeyId'=>$target];
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Archive rotation forbidden');return $c;
    }
    public function countRemaining(array $input):int{return $this->store->countRemaining($this->scope($input,'rotation_count'));}
    public function runBatch(array $input):array
    {
        $limit=$input['limit']??5;if(!is_int($limit)||$limit<1||$limit>20)throw new \InvalidArgumentException('Invalid archive rotation limit');
        $c=$this->scope($input,'rotation_run');$rotated=0;
        for(;$rotated<$limit;$rotated++){
            if(($this->authorize)($c+['action'=>'rotation_run','context'=>$input['context']??null])!==true)throw new \RuntimeException('Archive rotation forbidden');
            $ok=$this->store->rotateOne($c,function(array $r)use($c):array{
                if(!self::validId($r['subjectId']??null)||!is_string($r['archiveId']??null)||preg_match('/\A[a-f0-9]{64}\z/D',$r['archiveId'])!==1||($r['envelope']['keyId']??null)!==$c['sourceKeyId']||($c['kind']==='stream_chunks'&&(!is_int($r['index']??null)||$r['index']<0||$r['index']>255)))throw new \RuntimeException('Invalid archive rotation row');
                $objectId=$c['kind']==='archives'?'export:'.$r['archiveId']:'stream-export:'.$r['archiveId'].':'.($c['kind']==='stream_seals'?'seal':'chunk:'.$r['index']);
                $out=EnvelopeRotation::rotate($r['envelope'],$this->keys,['applicationId'=>$this->applicationId,'ownerId'=>$r['subjectId'],'objectId'=>$objectId]);
                if(!$out['rotated']||$out['envelope']['keyId']!==$c['targetKeyId'])throw new \RuntimeException('Rotation target changed');
                return $out['envelope'];
            });
            if(!$ok)break;
        }
        return ['rotated'=>$rotated,'remaining'=>$this->store->countRemaining($c)];
    }
}
