<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
final class RetentionRunner
{
    public const KINDS=['sessions','password_resets','invitations','notification_history'];
    public function __construct(private string $applicationId,private RetentionStore $store,private array $retentionDays,private \Closure $authorize,private \Closure $canPrune)
    {
        if(!AccountLifecycle::validId($applicationId))throw new \InvalidArgumentException('Invalid retention application');
        foreach($retentionDays as $kind=>$days)if(!in_array($kind,self::KINDS,true)||!is_int($days)||$days<0||$days>36500||($kind==='notification_history'&&$days<1))throw new \InvalidArgumentException('Invalid retention policy');
    }
    public function runBatch(string $kind,mixed $context,int $limit=100):array
    {
        if(!in_array($kind,self::KINDS,true)||$limit<1||$limit>1000)throw new \InvalidArgumentException('Invalid retention request');
        $scope=['applicationId'=>$this->applicationId,'kind'=>$kind,'action'=>'retention_prune','context'=>$context];
        if(($this->authorize)($scope)!==true)throw new \RuntimeException('Retention forbidden');
        if(!array_key_exists($kind,$this->retentionDays))return ['status'=>'not_configured','removed'=>0];
        $days=$this->retentionDays[$kind];
        if(($this->canPrune)($scope+['days'=>$days])!==true)return ['status'=>'held','removed'=>0];
        $removed=$this->store->prune(['applicationId'=>$this->applicationId,'kind'=>$kind,'days'=>$days,'limit'=>$limit]);
        if($removed<0||$removed>$limit)throw new \RuntimeException('Invalid retention result');
        return ['status'=>'pruned','removed'=>$removed];
    }
}
