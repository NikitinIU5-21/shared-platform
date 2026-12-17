<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
use SharedPlatform\Security\KeyProvider;
use SharedPlatform\Security\EnvelopeRotation;
final class NotificationRotation
{
    public function __construct(private string $applicationId,private NotificationRotationStore $store,private KeyProvider $keys,private \Closure $authorize)
    {
        if(!self::validId($applicationId))throw new \InvalidArgumentException('Invalid rotation application');
    }
    public static function validId(mixed $v,int $max=256):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    public static function validBot(mixed $v):bool{return is_string($v)&&preg_match('/\A[1-9][0-9]{0,15}\z/D',$v)===1;}
    private function scope(array $input,string $action):array
    {
        $target=$this->keys->activeKeyId();$kind=$input['kind']??null;$bot=$input['botId']??null;
        if(!in_array($kind,['queue','telegram_bindings','telegram_attempts','max_bindings','max_attempts'],true)||!self::validId($input['sourceKeyId']??null,128)||$input['sourceKeyId']===$target||($kind==='queue'?$bot!==null:!self::validBot($bot)))throw new \InvalidArgumentException('Invalid rotation scope');
        $c=['applicationId'=>$this->applicationId,'kind'=>$kind,'botId'=>$bot,'sourceKeyId'=>$input['sourceKeyId'],'targetKeyId'=>$target];
        if(($this->authorize)($c+['action'=>$action,'context'=>$input['context']??null])!==true)throw new \RuntimeException('Notification rotation forbidden');
        return $c;
    }
    public function countRemaining(array $input):int{return $this->store->countRemaining($this->scope($input,'rotation_count'));}
    public function runBatch(array $input):array
    {
        $limit=$input['limit']??20;if(!is_int($limit)||$limit<1||$limit>50)throw new \InvalidArgumentException('Invalid rotation limit');
        $c=$this->scope($input,'rotation_run');$rotated=0;
        for(;$rotated<$limit;$rotated++){
            if(($this->authorize)($c+['action'=>'rotation_run','context'=>$input['context']??null])!==true)throw new \RuntimeException('Notification rotation forbidden');
            $ok=$this->store->rotateOne($c,function(array $r)use($c):array{
                if(!is_string($r['recordId']??null)||preg_match('/\A[a-f0-9]{64}\z/D',$r['recordId'])!==1||($r['envelope']['keyId']??null)!==$c['sourceKeyId']||($c['kind']!=='queue'&&(!self::validId($r['subjectId']??null)||($r['botId']??null)!==$c['botId'])))throw new \RuntimeException('Invalid rotation row');
                $context=$c['kind']==='queue'?['applicationId'=>$this->applicationId,'ownerId'=>'notification-queue','objectId'=>$r['recordId']]:['applicationId'=>$this->applicationId,'ownerId'=>$r['subjectId'],'objectId'=>explode('_',$c['kind'])[0].':'.$c['botId'].':'.$r['recordId']];
                $out=EnvelopeRotation::rotate($r['envelope'],$this->keys,$context);
                if(!$out['rotated']||$out['envelope']['keyId']!==$c['targetKeyId'])throw new \RuntimeException('Rotation target changed');
                return $out['envelope'];
            });
            if(!$ok)break;
        }
        return ['rotated'=>$rotated,'remaining'=>$this->store->countRemaining($c)];
    }
}
