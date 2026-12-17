<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class ContactLookupStaging
{
    private array $scope;
    public function __construct(private string $applicationId,private ContactLookupStagingStore $store,private string $sourceKey,private string $targetKey,private KeyProvider $keys,private \Closure $authorize,private ?\Closure $canSwitch=null,private ?\Closure $canActivate=null)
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
    public function restartCampaign(mixed $context=null):array
    {
        $this->allow('lookup_campaign_restart',$context);
        if($this->canActivate===null||!is_callable([$this->store,'restartCampaign'])||($this->canActivate)($this->scope+['context'=>$context])!==true)throw new \RuntimeException('Contact lookup deployment gate required');
        return $this->store->restartCampaign($this->scope);
    }
    private function maintenance(string $action,mixed $context):void
    {
        $this->allow($action,$context);
        if($this->canSwitch===null||($this->canSwitch)($this->scope+['context'=>$context])!==true)throw new \RuntimeException('Contact lookup maintenance barrier required');
    }
    public function consolidationStatus(mixed $context=null):array{$this->allow('lookup_stage_count',$context);return $this->store->consolidationStatus($this->scope);}
    public function beginConsolidation(mixed $context=null):array{$this->maintenance('lookup_consolidation_begin',$context);return $this->store->beginConsolidation($this->scope);}
    public function consolidateBatch(array $input=[]):array
    {
        $limit=$input['limit']??20;$context=$input['context']??null;
        if(!is_int($limit)||$limit<1||$limit>50)throw new \InvalidArgumentException('Invalid consolidation limit');
        $moved=0;
        for(;$moved<$limit;$moved++){
            $this->maintenance('lookup_consolidation_run',$context);
            if(!$this->store->consolidateOne($this->scope,$this->transform(...)))break;
        }
        return ['batchMoved'=>$moved]+$this->store->consolidationStatus($this->scope);
    }
    public function finishConsolidation(mixed $context=null):array{$this->maintenance('lookup_consolidation_finish',$context);return $this->store->finishConsolidation($this->scope);}
    public function onlineStatus(mixed $context=null):array
    {
        $this->allow('lookup_stage_count',$context);
        if(!is_callable([$this->store,'onlineStatus']))throw new \RuntimeException('Online contact lookup unsupported');
        return $this->store->onlineStatus($this->scope);
    }
    public function activateIndex(array $input):array
    {
        $expected=$input['expectedActiveIndex']??null;$active=$input['activeIndex']??null;$context=$input['context']??null;
        if(!in_array($expected,['source','target'],true)||!in_array($active,['source','target'],true)||$expected===$active)throw new \InvalidArgumentException('Invalid online cutover');
        $this->allow('lookup_online_activate',$context);
        $c=$this->scope+['expectedActiveIndex'=>$expected,'activeIndex'=>$active];
        if($this->canActivate===null||!is_callable([$this->store,'activateIndex'])||($this->canActivate)($c+['context'=>$context])!==true)throw new \RuntimeException('Contact lookup deployment gate required');
        return $this->store->activateIndex($c);
    }
    public function switchIndex(array $input):array
    {
        $count=$input['expectedCount']??null;$context=$input['context']??null;
        if(!is_int($count)||$count<0||$count>500)throw new \InvalidArgumentException('Invalid cutover count (maximum 500)');
        $this->allow('lookup_stage_switch',$context);
        if($this->canSwitch===null||!is_callable([$this->store,'switchIndex'])||($this->canSwitch)($this->scope+['expectedCount'=>$count,'context'=>$context])!==true)throw new \RuntimeException('Contact lookup maintenance barrier required');
        return $this->store->switchIndex($this->scope+['expectedCount'=>$count],$this->transform(...));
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
