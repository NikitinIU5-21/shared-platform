<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class RateLimiter
{
    private const MAX_TIME=9007199254740991-86400;
    private \Closure $clock;
    public function __construct(private RateLimitStore $store,private string $applicationId,private string $lookupKey,?\Closure $clock=null)
    {
        if(!self::validId($applicationId)||strlen($lookupKey)!==32)throw new \InvalidArgumentException('Invalid rate limiter configuration');
        $this->clock=$clock??static fn():int=>time();
    }
    private static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public function consume(mixed $scope,mixed $identity,mixed $limit,mixed $windowSeconds):array
    {
        if(!is_string($scope)||!preg_match('/\A[a-z][a-z0-9_.:-]{0,63}\z/D',$scope)||!is_string($identity)||$identity===''||strlen($identity)>512||!preg_match('//u',$identity)||preg_match('/[\x00-\x1f\x7f]/',$identity)||!is_int($limit)||$limit<1||$limit>1000000||!is_int($windowSeconds)||$windowSeconds<1||$windowSeconds>86400)throw new \InvalidArgumentException('Invalid rate limit request');
        $time=($this->clock)();
        if(!is_int($time)||$time<0||$time>self::MAX_TIME)throw new \InvalidArgumentException('Invalid timestamp');
        $windowStart=intdiv($time,$windowSeconds)*$windowSeconds;$expiresAt=$windowStart+$windowSeconds;
        $material=implode("\0",['rate-limit-v1',$this->applicationId,$scope,$identity]);
        $digest=hash_hmac('sha256',$material,$this->lookupKey);
        $count=$this->store->increment($this->applicationId,$digest,$windowStart,$expiresAt,$limit+1);
        if($count<1||$count>$limit+1)throw new \RuntimeException('Invalid rate limit store result');
        return ['allowed'=>$count<=$limit,'limit'=>$limit,'remaining'=>max(0,$limit-$count),'resetAt'=>$expiresAt,'retryAfterSeconds'=>max(1,$expiresAt-$time)];
    }
}
