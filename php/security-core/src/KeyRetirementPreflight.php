<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

// Advisory preflight only; the host owns all secret-manager operations.
final class KeyRetirementPreflight
{
    private const CHECKS=['inventoryComplete','inactiveInAllRuntimes','liveReferencesAbsent','rotationAndReplayComplete','backupsRecoverableWithoutKey','maintenanceFenceActive'];
    public function __construct(private \Closure $authorize,private \Closure $inspect){}
    public function assess(string $applicationId,string $environment,string $purpose,string $keyId,mixed $actor=null):array
    {
        foreach([[$applicationId,256],[$environment,128],[$purpose,128],[$keyId,128]] as [$id,$max]){
            if(preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$id)!==1)throw new \InvalidArgumentException('Invalid retirement scope');
        }
        $scope=compact('applicationId','environment','purpose','keyId');
        if(($this->authorize)($scope,$actor)!==true)throw new \RuntimeException('Retirement assessment denied');
        try{$evidence=($this->inspect)($scope);}catch(\Throwable){return ['ready'=>false,'blockers'=>['evidenceUnavailable']];}
        $blockers=[];
        foreach(self::CHECKS as $check){
            if(!is_array($evidence)||($evidence[$check]??null)!==true)$blockers[]=$check;
        }
        return ['ready'=>$blockers===[],'blockers'=>$blockers];
    }
}
