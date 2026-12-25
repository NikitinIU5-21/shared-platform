<?php
declare(strict_types=1);
namespace SharedPlatform\\Auth;

/**
 * Persistence primitive for pending, unverified contact claims.
 * Encryption and HMAC normalization must be performed by the trusted caller
 * using the same key lifecycle as ProfileService.
 */
final class PdoPendingContactClaimStore
{
    public function __construct(private \\PDO $db)
    {
        if($db->getAttribute(\\PDO::ATTR_DRIVER_NAME)!=='mysql' ||
            $db->getAttribute(\\PDO::ATTR_ERRMODE)!==\\PDO::ERRMODE_EXCEPTION ||
            $db->getAttribute(\\PDO::ATTR_EMULATE_PREPARES))
            throw new \\InvalidArgumentException('Native MySQL PDO required');
    }
    private function run(string $sql,array $args):\\PDOStatement
    {
        $s=$this->db->prepare($sql);$s->execute($args);return $s;
    }
    private static function validId(string $v):bool
    {
        return preg_match('/\\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\\z/D',$v)===1;
    }
    private static function validDigest(string $v):bool
    {
        return preg_match('/\\A[a-f0-9]{64}\\z/D',$v)===1;
    }
    /**
     * Caller must hold the shared contact-lookup lock and verify there is no
     * verified owner across every active lookup-key version before calling.
     * The unique active-owner key is the final concurrency guard.
     */
    public function create(array $claim):bool
    {
        foreach(['applicationId','subjectId','claimId','channel','lookupKeyTag','lookupDigest','envelope'] as $k)
            if(!array_key_exists($k,$claim))throw new \\InvalidArgumentException('Incomplete pending claim');
        if(!is_string($claim['applicationId'])||!preg_match('/\\A[\\x21-\\x7e]{1,256}\\z/D',$claim['applicationId'])||
            !self::validId($claim['claimId'])||!in_array($claim['channel'],['email','phone'],true)||
            !self::validDigest($claim['lookupKeyTag'])||!self::validDigest($claim['lookupDigest'])||
            !is_array($claim['envelope'])||($claim['envelope']['version']??null)!==1||
            !is_string($claim['envelope']['keyId']??null)||
            !is_string($claim['envelope']['iv']??null)||!is_string($claim['envelope']['tag']??null)||
            !is_string($claim['envelope']['data']??null))
            throw new \\InvalidArgumentException('Invalid pending claim');
        $ttl=$claim['ttlSeconds']??3600;
        if(!is_int($ttl)||$ttl<60||$ttl>86400)throw new \\InvalidArgumentException('Invalid claim lifetime');
        try {
            $this->run("INSERT INTO shared_auth_pending_contact_claims
                (application_id,claim_id,subject_id,channel,lookup_key_tag,lookup_digest,contact_envelope,claim_state,attempt_count,created_at,expires_at)
                VALUES (?,?,?,?,?,?,?,'active',0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+?)",
                [$claim['applicationId'],$claim['claimId'],$claim['subjectId'],$claim['channel'],$claim['lookupKeyTag'],$claim['lookupDigest'],json_encode($claim['envelope'],JSON_THROW_ON_ERROR),$ttl]);
            return true;
        } catch(\\PDOException $e) {
            if(($e->errorInfo[1]??null)===1062)return false;
            throw $e;
        }
    }
    /** Returns only the opaque claim and envelope; caller decrypts and verifies ownership. */
    public function findActive(string $app,string $channel,string $keyTag,string $digest):?array
    {
        if(!in_array($channel,['email','phone'],true)||!self::validDigest($keyTag)||!self::validDigest($digest))return null;
        $r=$this->run("SELECT claim_id,subject_id,contact_envelope,attempt_count,created_at,expires_at
            FROM shared_auth_pending_contact_claims
            WHERE application_id=? AND channel=? AND lookup_key_tag=? AND lookup_digest=?
              AND claim_state='active' AND expires_at>UNIX_TIMESTAMP()
            LIMIT 2",[$app,$channel,$keyTag,$digest])->fetchAll(\\PDO::FETCH_ASSOC);
        if(count($r)!==1)return null;
        return ['claimId'=>$r[0]['claim_id'],'subjectId'=>$r[0]['subject_id'],
            'envelope'=>json_decode($r[0]['contact_envelope'],true,16,JSON_THROW_ON_ERROR),
            'attemptCount'=>(int)$r[0]['attempt_count'],'createdAt'=>(int)$r[0]['created_at'],'expiresAt'=>(int)$r[0]['expires_at']];
    }
    /** Increment attempts under row lock; callers must reject after 20 attempts. */
    public function incrementAttempt(string $app,string $claimId):bool
    {
        if(!self::validId($claimId))return false;
        return $this->run("UPDATE shared_auth_pending_contact_claims SET attempt_count=attempt_count+1
            WHERE application_id=? AND claim_id=? AND claim_state='active' AND expires_at>UNIX_TIMESTAMP() AND attempt_count<20",[$app,$claimId])->rowCount()===1;
    }
    public function revoke(string $app,string $claimId):bool
    {
        if(!self::validId($claimId))return false;
        return $this->run("UPDATE shared_auth_pending_contact_claims SET claim_state='revoked',revoked_at=UNIX_TIMESTAMP()
            WHERE application_id=? AND claim_id=? AND claim_state='active'",[$app,$claimId])->rowCount()===1;
    }
    public function consume(string $app,string $claimId):bool
    {
        if(!self::validId($claimId)||!$this->db->inTransaction())throw new \\LogicException('Claim consumption requires caller transaction');
        return $this->run("UPDATE shared_auth_pending_contact_claims SET claim_state='consumed',consumed_at=UNIX_TIMESTAMP()
            WHERE application_id=? AND claim_id=? AND claim_state='active' AND expires_at>UNIX_TIMESTAMP() AND attempt_count<20",[$app,$claimId])->rowCount()===1;
    }
}
