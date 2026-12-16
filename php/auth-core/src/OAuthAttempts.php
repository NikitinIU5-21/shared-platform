<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class OAuthAttempts
{
    private const MAX_TTL=900;
    private const MAX_TIME=9007199254740991-self::MAX_TTL;
    private \Closure $clock;
    private array $providers;

    public function __construct(private OAuthAttemptStore $store, private string $applicationId,
        array $providers, private int $ttlSeconds=300, ?\Closure $clock=null)
    {
        if (!self::id($applicationId)||!$providers||$ttlSeconds<60||$ttlSeconds>self::MAX_TTL)
            throw new \InvalidArgumentException('Invalid OAuth configuration');
        foreach($providers as $provider) if(!self::id($provider)) throw new \InvalidArgumentException('Invalid provider');
        $this->providers=array_values($providers);
        $this->clock=$clock??static fn():int=>time();
    }

    private static function b64(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes),'+/','-_'),'=');
    }
    private static function random(): string {return self::b64(random_bytes(32));}
    public static function browserBinding(): string {return self::random();}
    private static function id(mixed $v): bool
    {
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }
    private static function secret(mixed $v): bool
    {
        if(!is_string($v)||!preg_match('/\A[A-Za-z0-9_-]{43}\z/D',$v))return false;
        $decoded=base64_decode(strtr($v,'-_','+/').'=',true);
        return $decoded!==false&&strlen($decoded)===32&&self::b64($decoded)===$v;
    }
    private function now(): int
    {
        $t=($this->clock)();
        if(!is_int($t)||$t<0||$t>self::MAX_TIME)throw new \InvalidArgumentException('Invalid timestamp');
        return $t;
    }
    public function begin(string $provider,string $browserBinding): array
    {
        if(!in_array($provider,$this->providers,true)||!self::secret($browserBinding))throw new \InvalidArgumentException('Invalid OAuth attempt');
        $state=self::random();$verifier=self::random();$nonce=self::random();
        $created=$this->now();$expires=$created+$this->ttlSeconds;
        $ok=$this->store->insert(['applicationId'=>$this->applicationId,'provider'=>$provider,
            'stateDigest'=>hash('sha256',$state),'browserDigest'=>hash('sha256',$browserBinding),
            'verifier'=>$verifier,'nonce'=>$nonce,'createdAt'=>$created,'expiresAt'=>$expires]);
        if(!$ok)throw new \RuntimeException('OAuth attempt not stored');
        return ['state'=>$state,'codeChallenge'=>self::b64(hash('sha256',$verifier,true)),
            'codeChallengeMethod'=>'S256','nonce'=>$nonce,'expiresAt'=>$expires];
    }
    public function consume(mixed $provider,mixed $state,mixed $browserBinding): ?array
    {
        if(!in_array($provider,$this->providers,true)||!self::secret($state)||!self::secret($browserBinding))return null;
        $time=$this->now();$stateDigest=hash('sha256',$state);$browserDigest=hash('sha256',$browserBinding);
        $r=$this->store->consume(['applicationId'=>$this->applicationId,'provider'=>$provider,
            'stateDigest'=>$stateDigest,'browserDigest'=>$browserDigest,'now'=>$time]);
        if($r===null||($r['applicationId']??null)!==$this->applicationId||
            ($r['provider']??null)!==$provider||($r['stateDigest']??null)!==$stateDigest||
            ($r['browserDigest']??null)!==$browserDigest||!self::secret($r['verifier']??null)||!self::secret($r['nonce']??null))return null;
        $created=$r['createdAt']??null;$expires=$r['expiresAt']??null;
        if(!is_int($created)||!is_int($expires)||$created<0||$created>$time||$expires<=$time||$expires-$created>self::MAX_TTL)return null;
        return ['verifier'=>$r['verifier'],'nonce'=>$r['nonce']];
    }
}
