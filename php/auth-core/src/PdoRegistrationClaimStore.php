<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class PdoRegistrationClaimStore
{
    public function __construct(private \PDO $pdo)
    {
        if ($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql' ||
            $pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION ||
            $pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)) {
            throw new \InvalidArgumentException('Expected native MySQL PDO');
        }
    }

    private function run(string $sql,array $params): \PDOStatement
    {
        $s=$this->pdo->prepare($sql);
        $s->execute($params);
        return $s;
    }

    /**
     * Trusted finalizer must use the supplied connection, must not commit,
     * and must return true only after account and verified contact insertion.
     */
    public function confirm(string $applicationId,string $claimId,string $credential,
        string $code,RegistrationClaimCode $proof,callable $finalize): bool
    {
        if ($this->pdo->inTransaction()) throw new \LogicException('Nested transaction');
        try { $digest=$proof->digest($claimId,$code); }
        catch (\InvalidArgumentException) { return false; }
        $this->pdo->beginTransaction();
        try {
            $row=$this->run(
                'SELECT *, UNIX_TIMESTAMP() AS db_now FROM shared_auth_registration_claims WHERE application_id=? AND claim_id=? FOR UPDATE',
                [$applicationId,$claimId])->fetch(\PDO::FETCH_ASSOC);
            if (!$row || $row['consumed_at']!==null ||
                (int)$row['expires_at']<=(int)$row['db_now'] ||
                (int)$row['attempts_remaining']<=0 ||
                !$proof->matchesCredential($credential,$row['credential_digest'])) {
                $this->pdo->rollBack();
                return false;
            }
            if (!hash_equals($row['code_digest'],$digest)) {
                $this->run('UPDATE shared_auth_registration_claims SET attempts_remaining=attempts_remaining-1 WHERE application_id=? AND claim_id=?',
                    [$applicationId,$claimId]);
                $this->pdo->commit();
                return false;
            }
            if ($finalize($this->pdo,$row)!==true) {
                $this->pdo->rollBack();
                return false;
            }
            $changed=$this->run('UPDATE shared_auth_registration_claims SET consumed_at=UNIX_TIMESTAMP() WHERE application_id=? AND claim_id=? AND consumed_at IS NULL AND expires_at>UNIX_TIMESTAMP()',
                [$applicationId,$claimId])->rowCount();
            if ($changed!==1) {
                $this->pdo->rollBack();
                return false;
            }
            $this->pdo->commit();
            return true;
        } catch (\Throwable $e) {
            if ($this->pdo->inTransaction()) $this->pdo->rollBack();
            throw $e;
        }
    }
}
