<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Trusted maintenance job. Purges expired claims/sessions and aged unverified pending accounts only. */
final class PdoRegistrationCleanup
{
    public function __construct(private \PDO $pdo)
    {
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))
            throw new \InvalidArgumentException('Expected native MySQL PDO');
    }
    public function purgeExpired(string $applicationId,int $batch=500):array
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||$batch<1||$batch>1000||$this->pdo->inTransaction())
            throw new \InvalidArgumentException('Invalid cleanup request');
        $this->pdo->beginTransaction();
        try{
            $counts=[];
            foreach(['claims'=>'shared_auth_registration_claims','onboarding'=>'shared_auth_onboarding_sessions'] as $name=>$table){
                $stmt=$this->pdo->prepare("DELETE FROM ".$table." WHERE application_id=? AND expires_at<=UNIX_TIMESTAMP() ORDER BY expires_at LIMIT ".$batch);
                $stmt->execute([$applicationId]);
                $counts[$name]=$stmt->rowCount();
            }
            $this->pdo->commit();
            return $counts;
        }catch(\Throwable $e){
            if($this->pdo->inTransaction())$this->pdo->rollBack();
            throw $e;
        }
    }
    /**
     * Remove abandoned unverified pending accounts after an application-selected retention period.
     * Application-owned rows are removed by the callback in the same transaction.
     * Active accounts and accounts with a verified contact are never selected.
     */
    public function purgeAbandonedPending(string $applicationId,int $retentionSeconds=2592000,int $batch=100,?\Closure $beforeDelete=null):array
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||$retentionSeconds<86400||$retentionSeconds>31536000||$batch<1||$batch>500||$this->pdo->inTransaction())
            throw new \InvalidArgumentException('Invalid abandoned registration cleanup request');
        $this->pdo->beginTransaction();
        try{
            $q=$this->pdo->prepare("SELECT a.subject_id FROM shared_auth_accounts a WHERE a.application_id=? AND a.status='pending' AND a.created_at<=UNIX_TIMESTAMP()-? AND NOT EXISTS (SELECT 1 FROM shared_auth_contacts c WHERE c.application_id=a.application_id AND c.subject_id=a.subject_id AND c.verified_at IS NOT NULL) ORDER BY a.created_at,a.subject_id LIMIT ".$batch." FOR UPDATE");
            $q->execute([$applicationId,$retentionSeconds]);
            $subjects=$q->fetchAll(\PDO::FETCH_COLUMN);
            $deleted=0;
            foreach($subjects as $subject){
                if($beforeDelete!==null&&$beforeDelete($this->pdo,$applicationId,$subject)!==true)
                    throw new \RuntimeException('Application cleanup callback refused');
                $this->pdo->prepare('DELETE FROM shared_auth_onboarding_sessions WHERE application_id=? AND subject_id=?')->execute([$applicationId,$subject]);
                $d=$this->pdo->prepare("DELETE FROM shared_auth_accounts WHERE application_id=? AND subject_id=? AND status='pending' AND created_at<=UNIX_TIMESTAMP()-? AND NOT EXISTS (SELECT 1 FROM shared_auth_contacts c WHERE c.application_id=shared_auth_accounts.application_id AND c.subject_id=shared_auth_accounts.subject_id AND c.verified_at IS NOT NULL)");
                $d->execute([$applicationId,$subject,$retentionSeconds]);
                $deleted+=$d->rowCount();
            }
            $this->pdo->commit();
            return ['accounts'=>$deleted,'batchSize'=>count($subjects)];
        }catch(\Throwable $e){
            if($this->pdo->inTransaction())$this->pdo->rollBack();
            throw $e;
        }
    }

}
