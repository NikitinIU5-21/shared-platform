<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class IdempotencyRotation{
    private array $scope;
    public function __construct(string $applicationId,string $sourceKey,string $targetKey,private IdempotencyRotationStore $store,private \Closure $authorize,private \Closure $canMaintain,private \Closure $canRetire){
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||strlen($sourceKey)!==32||strlen($targetKey)!==32||hash_equals($sourceKey,$targetKey))throw new \InvalidArgumentException('Invalid idempotency rotation');
        $marker="notification-idempotency-key-v1\0".$applicationId;
        $this->scope=['applicationId'=>$applicationId,'sourceTag'=>hash_hmac('sha256',$marker,$sourceKey),'targetTag'=>hash_hmac('sha256',$marker,$targetKey)];
    }
    private function allow(string $action,mixed $context,bool $maintenance=true):void{
        $s=$this->scope+['action'=>$action,'context'=>$context];
        if(($this->authorize)($s)!==true)throw new \RuntimeException('Idempotency rotation forbidden');
        if($maintenance&&($this->canMaintain)($s)!==true)throw new \RuntimeException('Idempotency maintenance barrier required');
        if($action==='idempotency_finish'&&($this->canRetire)($s)!==true)throw new \RuntimeException('Idempotency replay barrier required');
    }
    public function begin(mixed $context=null):array{$this->allow('idempotency_begin',$context);return $this->store->begin($this->scope);}
    public function status(mixed $context=null):array{$this->allow('idempotency_status',$context,false);return $this->store->status($this->scope);}
    public function finish(mixed $context=null):array{$this->allow('idempotency_finish',$context);return $this->store->finish($this->scope);}
}
