<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class RateKeyRotation{
    private array $scope;
    public function __construct(string $applicationId,string $sourceKey,string $targetKey,private RateKeyRotationStore $store,private \Closure $authorize,private \Closure $canMaintain){
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||strlen($sourceKey)!==32||strlen($targetKey)!==32||hash_equals($sourceKey,$targetKey))throw new \InvalidArgumentException('Invalid rate key rotation');
        $marker="notification-rate-key-v1\0".$applicationId;
        $this->scope=['applicationId'=>$applicationId,'sourceTag'=>hash_hmac('sha256',$marker,$sourceKey),'targetTag'=>hash_hmac('sha256',$marker,$targetKey)];
    }
    private function allow(string $action,mixed $context,bool $maintenance=false):void{
        $s=$this->scope+['action'=>$action,'context'=>$context];
        if(($this->authorize)($s)!==true)throw new \RuntimeException('Rate key rotation forbidden');
        if($maintenance&&($this->canMaintain)($s)!==true)throw new \RuntimeException('Rate key maintenance barrier required');
    }
    public function status(mixed $context=null):array{$this->allow('rate_key_status',$context);return $this->store->status($this->scope);}
    public function switchKey(mixed $context=null):array{$this->allow('rate_key_switch',$context,true);return $this->store->switchKey($this->scope);}
}
