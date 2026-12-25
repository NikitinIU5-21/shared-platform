<?php
declare(strict_types=1);
namespace SharedPlatform\Consent;

/** Host policy must check request, legal holds, retention and durable write barrier. */
final class ConsentDeletionStep
{
    public function __construct(private \PDO $pdo,private string $applicationId,private \Closure $policy,private int $limit=100)
    {
        new ConsentLifecycle($pdo,$applicationId);
        if($limit<1||$limit>500)throw new \InvalidArgumentException('Invalid batch size');
    }
    private function allowed(array $scope):bool
    {
        return ($scope['applicationId']??null)===$this->applicationId
            && is_string($scope['subjectId']??null)
            && ($this->policy)($scope)===true;
    }
    /** Pass to PdoAccountLifecycleStore; invoked under its account lock. */
    public function finalEraseGuard():\Closure
    {
        return function(array $scope,\PDO $pdo):bool{
            if($pdo!==$this->pdo||!$pdo->inTransaction()||!$this->allowed($scope))return false;
            $q=$pdo->prepare('SELECT event_id FROM shared_consent_events WHERE application_id=? AND subject_id=? LIMIT 1 FOR UPDATE');
            $q->execute([$this->applicationId,$scope['subjectId']]);
            return $q->fetchColumn()===false;
        };
    }
    public function definition():array
    {
        $lifecycle=new ConsentLifecycle($this->pdo,$this->applicationId);
        return ['name'=>'consent-events',
            'run'=>function(array $scope)use($lifecycle):bool{
                if(!$this->allowed($scope))return false;
                if($this->pdo->inTransaction())throw new \LogicException('Worker requires own transaction');
                $this->pdo->beginTransaction();
                try{
                    $q=$this->pdo->prepare('SELECT status FROM shared_auth_accounts WHERE application_id=? AND subject_id=? FOR UPDATE');
                    $q->execute([$this->applicationId,$scope['subjectId']]);
                    if($q->fetchColumn()!=='disabled'||!$this->allowed($scope)){
                        $this->pdo->rollBack();return false;
                    }
                    $lifecycle->eraseBatch($scope['subjectId'],fn()=> $this->allowed($scope),$this->limit);
                    $done=$lifecycle->isEmpty($scope['subjectId']);
                    $this->pdo->commit();return $done;
                }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
            },
            'verify'=>fn(array $scope):bool=>$this->allowed($scope)&&$lifecycle->isEmpty($scope['subjectId'])];
    }
}
