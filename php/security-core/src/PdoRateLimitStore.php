<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class PdoRateLimitStore implements RateLimitStore
{
    private string $driver;
    public function __construct(private \PDO $pdo,private string $applicationId)
    {
        $this->driver=(string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||
            $pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||
            (bool)$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||
            !self::validApplicationId($applicationId))
            throw new \InvalidArgumentException('Expected exception-mode PDO with native prepares and a valid application ID');
    }
    private static function validApplicationId(mixed $v):bool
    {
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }
    public function increment(string $applicationId,string $bucketDigest,int $windowStart,int $expiresAt,int $maxCount):int
    {
        if(!hash_equals($this->applicationId,$applicationId)||
            !preg_match('/\A[a-f0-9]{64}\z/D',$bucketDigest)||
            $windowStart<0||$expiresAt<=$windowStart||$maxCount<1||$maxCount>1000001)
            throw new \InvalidArgumentException('Invalid rate limit bucket');
        if($this->driver==='mysql'){
            $s=$this->pdo->prepare("INSERT INTO shared_rate_limit_buckets(application_id,bucket_digest,window_start,hit_count,expires_at)
                VALUES(?,?,?,LAST_INSERT_ID(1),?)
                ON DUPLICATE KEY UPDATE hit_count=LAST_INSERT_ID(LEAST(hit_count+1,?)),expires_at=VALUES(expires_at)");
            $s->execute([$applicationId,$bucketDigest,$windowStart,$expiresAt,$maxCount]);
            $count=(int)$this->pdo->query('SELECT LAST_INSERT_ID()')->fetchColumn();
        }else{
            $s=$this->pdo->prepare("INSERT INTO shared_rate_limit_buckets(application_id,bucket_digest,window_start,hit_count,expires_at)
                VALUES(?,?,?,1,?)
                ON CONFLICT(application_id,bucket_digest,window_start)
                DO UPDATE SET hit_count=LEAST(shared_rate_limit_buckets.hit_count+1,?),expires_at=EXCLUDED.expires_at
                RETURNING hit_count");
            $s->execute([$applicationId,$bucketDigest,$windowStart,$expiresAt,$maxCount]);
            $count=(int)$s->fetchColumn();
        }
        if($count<1||$count>$maxCount)throw new \RuntimeException('Invalid persisted rate limit count');
        return $count;
    }
}
