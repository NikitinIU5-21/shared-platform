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

    /** Insert a nonexclusive claim; caller supplies only sealed destination and digests. */
    public function issue(array $claim, int $ttlSeconds=RegistrationClaimCode::TTL_SECONDS):bool
    {
        if($this->pdo->inTransaction())throw new \LogicException('Nested transaction');
        if(!in_array($claim['channel']??null,['email','phone'],true) ||
            !preg_match('/\A[\x21-\x7e]{1,256}\z/D',$claim['applicationId']??'') ||
            !preg_match('/\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z/D',$claim['claimId']??''))throw new \InvalidArgumentException('Invalid claim');
        foreach(['credentialDigest','destinationDigest','codeDigest'] as $field){
            if(!is_string($claim[$field]??null)||!preg_match('/\A[a-f0-9]{64}\z/D',$claim[$field]))throw new \InvalidArgumentException('Invalid claim digest');
        }
        if(!is_array($claim['destinationEnvelope']??null))throw new \InvalidArgumentException('Missing sealed destination');
        if(!in_array($ttlSeconds,[RegistrationClaimCode::TTL_SECONDS,RegistrationClaimCode::EMAIL_LINK_TTL_SECONDS],true))throw new \InvalidArgumentException('Invalid claim lifetime');
        $lock=null;
        if($ttlSeconds===RegistrationClaimCode::EMAIL_LINK_TTL_SECONDS){
            if($claim['channel']!=='email')throw new \InvalidArgumentException('Email link requires email');
            // Serialize issuance per app and destination, including across PHP workers.
            $name=hash('sha256','registration-email-link:'.$claim['applicationId'].':'.$claim['destinationDigest']);
            if((int)$this->run('SELECT GET_LOCK(?,5)',[$name])->fetchColumn()!==1)return false;
            $lock=$name;
        }
        try{
            if($lock!==null && $this->run('SELECT 1 FROM shared_auth_registration_claims WHERE application_id=? AND channel=? AND destination_digest=? AND expires_at>UNIX_TIMESTAMP()+? LIMIT 1',
                [$claim['applicationId'],'email',$claim['destinationDigest'],$ttlSeconds-60])->fetchColumn()!==false)return false;
            return $this->run('INSERT INTO shared_auth_registration_claims (application_id,claim_id,credential_digest,channel,destination_digest,destination_envelope,code_digest,expires_at,attempts_remaining) VALUES (?,?,?,?,?,?,?,UNIX_TIMESTAMP()+?,?)',
                [$claim['applicationId'],$claim['claimId'],$claim['credentialDigest'],$claim['channel'],$claim['destinationDigest'],json_encode($claim['destinationEnvelope'],JSON_THROW_ON_ERROR),$claim['codeDigest'],$ttlSeconds,RegistrationClaimCode::MAX_ATTEMPTS])->rowCount()===1;
        }catch(\PDOException $e){if(($e->errorInfo[1]??null)===1062)return false;throw $e;}finally{if($lock!==null)$this->run('SELECT RELEASE_LOCK(?)',[$lock]);}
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
