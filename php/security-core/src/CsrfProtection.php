<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class CsrfProtection
{
    private const MAX_TIME=9007199254740991-3600;
    private \Closure $clock;
    public function __construct(private string $applicationId,private string $key,private int $ttlSeconds=900,?\Closure $clock=null)
    {
        if(!self::validId($applicationId)||strlen($key)!==32||$ttlSeconds<60||$ttlSeconds>3600)throw new \InvalidArgumentException('Invalid CSRF configuration');
        $this->clock=$clock??static fn():int=>time();
    }
    private static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    private function now():int{$t=($this->clock)();if(!is_int($t)||$t<0||$t>self::MAX_TIME)throw new \InvalidArgumentException('Invalid timestamp');return $t;}
    private function signature(string $sessionId,int $issuedAt,string $nonce):string{return hash_hmac('sha256',implode("\0",['csrf-v1',$this->applicationId,$sessionId,(string)$issuedAt,$nonce]),$this->key);}
    public function issue(string $sessionId):string
    {
        if(!self::validId($sessionId))throw new \InvalidArgumentException('Invalid session ID');
        $issuedAt=$this->now();$nonce=bin2hex(random_bytes(32));
        return implode('.', ['v1',(string)$issuedAt,$nonce,$this->signature($sessionId,$issuedAt,$nonce)]);
    }
    public function verify(mixed $token,mixed $sessionId):bool
    {
        if(!self::validId($sessionId)||!is_string($token)||strlen($token)>180)return false;
        $parts=explode('.',$token);
        if(count($parts)!==4||$parts[0]!=='v1'||!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',$parts[1])||!preg_match('/\A[a-f0-9]{64}\z/D',$parts[2])||!preg_match('/\A[a-f0-9]{64}\z/D',$parts[3]))return false;
        $parsed=filter_var($parts[1],FILTER_VALIDATE_INT);
        if($parsed===false||(string)$parsed!==$parts[1])return false;
        $issuedAt=(int)$parsed;$time=$this->now();
        if($issuedAt>$time||$time-$issuedAt>=$this->ttlSeconds)return false;
        return hash_equals($this->signature($sessionId,$issuedAt,$parts[2]),$parts[3]);
    }
    public function verifyDoubleSubmit(mixed $cookieToken,mixed $headerToken,mixed $sessionId):bool
    {
        return is_string($cookieToken)&&is_string($headerToken)&&strlen($cookieToken)===strlen($headerToken)&&strlen($cookieToken)<=180&&hash_equals($cookieToken,$headerToken)&&$this->verify($headerToken,$sessionId);
    }
}
