<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
use SharedPlatform\Security\Envelope;
use SharedPlatform\Security\KeyProvider;
final class BotLookupRotation{
    private array $scope;
    public static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function numeric(mixed $v):bool{return is_string($v)&&preg_match('/\A[1-9][0-9]{0,15}\z/D',$v)===1&&$v<=4503599627370495;}
    public static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public function __construct(private string $applicationId,private string $channel,private string $botId,private string $sourceKey,private string $targetKey,private KeyProvider $keys,private BotLookupRotationStore $store,private \Closure $authorize,private \Closure $canMaintain){
        if(!self::id($applicationId)||!in_array($channel,['telegram','max'],true)||!self::numeric($botId)||strlen($sourceKey)!==32||strlen($targetKey)!==32||hash_equals($sourceKey,$targetKey))throw new \InvalidArgumentException('Invalid bot lookup rotation configuration');
        $marker=implode("\0",['bot-lookup-rotation-v1',$applicationId,$channel,$botId]);
        $this->scope=['applicationId'=>$applicationId,'channel'=>$channel,'botId'=>$botId,'sourceTag'=>hash_hmac('sha256',$marker,$sourceKey),'targetTag'=>hash_hmac('sha256',$marker,$targetKey)];
    }
    private function allow(string $action,mixed $context,bool $maintenance=true):void{
        $c=$this->scope+['action'=>$action,'context'=>$context];
        if(($this->authorize)($c)!==true)throw new \RuntimeException('Bot lookup rotation forbidden');
        if($maintenance&&($this->canMaintain)($c)!==true)throw new \RuntimeException('Bot maintenance barrier required');
    }
    private function transform(array $r):string{
        if(!self::id($r['subjectId']??null)||!self::hex($r['attemptId']??null)||!self::hex($r['digest']??null))throw new \RuntimeException('Invalid bot lookup row');
        $e=$r['envelope'];$key=$this->keys->getKey($e['keyId']);
        try{
            $v=Envelope::decrypt($e,$key,$e['keyId'],['applicationId'=>$this->applicationId,'ownerId'=>$r['subjectId'],'objectId'=>$this->channel.':'.$this->botId.':'.$r['attemptId']]);
            if(!self::numeric($v))throw new \RuntimeException('Invalid bot destination');
            $m=implode("\0",[$this->channel==='telegram'?'telegram-chat-v1':'max-user-v1',$this->applicationId,$this->botId,$v]);
            if(!hash_equals(hash_hmac('sha256',$m,$this->sourceKey),$r['digest']))throw new \RuntimeException('Bot source digest mismatch');
            return hash_hmac('sha256',$m,$this->targetKey);
        }finally{unset($key,$v,$m);}
    }
    public function begin(mixed $context=null):array{$this->allow('bot_lookup_begin',$context);return $this->store->begin($this->scope);}
    public function status(mixed $context=null):array{$this->allow('bot_lookup_status',$context,false);return $this->store->status($this->scope);}
    public function runBatch(array $input=[]):array{
        $limit=$input['limit']??20;$context=$input['context']??null;
        if(!is_int($limit)||$limit<1||$limit>50)throw new \InvalidArgumentException('Invalid rotation limit');
        $this->allow('bot_lookup_run',$context);$n=0;
        for(;$n<$limit;$n++){$this->allow('bot_lookup_run',$context);if(!$this->store->moveOne($this->scope,$this->transform(...)))break;}
        return ['batchMoved'=>$n]+$this->store->status($this->scope);
    }
    public function finish(mixed $context=null):array{$this->allow('bot_lookup_finish',$context);return $this->store->finish($this->scope);}
}
