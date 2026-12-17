<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class ContactLookupStaging
{
    private array $scope;
    public function __construct(private string $applicationId,private ContactLookupStagingStore $store,private string $sourceKey,private string $targetKey,private KeyProvider $keys,private \Closure $authorize)
    {
        if(!self::validId($applicationId)||strlen($sourceKey)<32||strlen($targetKey)<32)throw new \InvalidArgumentException('Invalid contact lookup staging configuration');
        $marker="contact-lookup-staging-v1\0".$applicationId;
        $s=hash_hmac('sha256',$marker,$sourceKey);$t=hash_hmac('sha256',$marker,$targetKey);
        if(hash_equals($s,$t))throw new \InvalidArgumentException('Lookup keys must differ');
        $this->scope=['applicationId'=>$applicationId,'sourceTag'=>$s,'targetTag'=>$t];
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private function allow(string $action,mixed $context):void{if(($this->authorize)($this->scope+['action'=>$action,'context'=>$context])!==true)throw new \RuntimeException('Contact lookup staging forbidden');}
    private function transform(array $r):string
    {
        if(!self::validId($r['subjectId']??null)||!self::validId($r['contactId']??null)||strlen($r['contactId'])!==36||!in_array($r['channel']??null,['email','phone','telegram','max'],true)||!self::hex($r['lookupDigest']??null))throw new \RuntimeException('Invalid contact staging row');
        $e=$r['envelope'];$key=$this->keys->getKey($e['keyId']);
        try{
            $plain=Envelope::decrypt($e,$key,$e['keyId'],['applicationId'=>$this->applicationId,'ownerId'=>$r['subjectId'],'objectId'=>$r['contactId']]);
            $value=json_decode($plain,true,16,JSON_THROW_ON_ERROR)['value']??null;
            if(!is_string($value)||$value===''||strlen($value)>256||preg_match('/[\x00-\x1f\x7f]/',$value)||!preg_match('//u',$value))throw new \RuntimeException('Invalid contact payload');
            $message=$this->applicationId."\0".$r['channel']."\0".$value;
            if(!hash_equals(hash_hmac('sha256',$message,$this->sourceKey),$r['lookupDigest']))throw new \RuntimeException('Contact source digest mismatch');
            return hash_hmac('sha256',$message,$this->targetKey);
        }finally{unset($key,$plain,$value,$message);}
    }
    public function status(mixed $context=null):array{$this->allow('lookup_stage_count',$context);return $this->store->count($this->scope);}
    public function runBatch(array $input=[]):array
    {
        $limit=$input['limit']??20;$context=$input['context']??null;
        if(!is_int($limit)||$limit<1||$limit>50)throw new \InvalidArgumentException('Invalid staging limit');
        $this->allow('lookup_stage_run',$context);$staged=0;
        for(;$staged<$limit;$staged++){
            $this->allow('lookup_stage_run',$context);
            if(!$this->store->stageOne($this->scope,$this->transform(...)))break;
        }
        return ['staged'=>$staged]+$this->store->count($this->scope);
    }
}
