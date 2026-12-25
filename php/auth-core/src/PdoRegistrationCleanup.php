<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Trusted maintenance job. Does not delete accounts or active credentials. */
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
}
