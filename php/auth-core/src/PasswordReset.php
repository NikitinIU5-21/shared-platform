<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class PasswordReset
{
    private const MAX_TTL = 3600;
    private const MAX_TIME = 9007199254740991 - self::MAX_TTL;
    private \Closure $clock;

    public function __construct(private PasswordResetStore $store, private string $applicationId,
        private int $ttlSeconds=900, ?\Closure $clock=null, private int $minPasswordLength=15)
    {
        if ($minPasswordLength<8 || $minPasswordLength>1024) throw new \InvalidArgumentException('Invalid password minimum');
        if (!self::id($applicationId) || $ttlSeconds<60 || $ttlSeconds>self::MAX_TTL) {
            throw new \InvalidArgumentException('Invalid reset configuration');
        }
        $this->clock=$clock ?? static fn(): int => time();
    }

    private static function id(mixed $v): bool
    {
        return is_string($v) && preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }

    private function now(): int
    {
        $t=($this->clock)();
        if (!is_int($t)||$t<0||$t>self::MAX_TIME) throw new \InvalidArgumentException('Invalid timestamp');
        return $t;
    }

    /** Internal server operation; deliver only through a verified recovery channel. */
    public function issue(string $subjectId,array $context): ?array
    {
        if (($context['recoveryAuthorized'] ?? null)!==true || !self::id($subjectId)) return null;
        $createdAt=$this->now(); $expiresAt=$createdAt+$this->ttlSeconds;
        $token=bin2hex(random_bytes(32));
        $record=['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,
            'digest'=>hash('sha256',$token),'createdAt'=>$createdAt,'expiresAt'=>$expiresAt];
        if(isset($context['contact'])){
            if(!$this->store instanceof PdoAccountStore)return null;
            $record['contact']=$context['contact'];
        }
        if (!$this->store->replaceReset($record)) return null;
        return ['token'=>$token,'expiresAt'=>$expiresAt];
    }

    public function redeem(array $input): array
    {
        $deny=['reset'=>false];
        $token=$input['token'] ?? null;
        if (!is_string($token)||!preg_match('/\A[a-f0-9]{64}\z/D',$token)) return $deny;
        $digest=hash('sha256',$token);
        $record=$this->store->findReset($this->applicationId,$digest);
        $time=$this->now();
        if ($record===null||($record['applicationId']??null)!==$this->applicationId||
            ($record['digest']??null)!==$digest||!self::id($record['subjectId']??null)) return $deny;
        $created=$record['createdAt']??null; $expires=$record['expiresAt']??null;
        if (!is_int($created)||!is_int($expires)||$created<0||$created>$time||$expires<=$time||
            $expires-$created>self::MAX_TTL) return $deny;
        $password=$input['newPassword']??null;
        if (!is_string($password)||strlen($password)>1024||!preg_match('//u',$password)||
            preg_match_all('/./us',$password)<$this->minPasswordLength) throw new \InvalidArgumentException('Invalid password');
        $hash=password_hash($password,PASSWORD_ARGON2ID,['memory_cost'=>65536,'time_cost'=>3,'threads'=>1]);
        $ok=$this->store->consumeAndReset(['applicationId'=>$this->applicationId,
            'subjectId'=>$record['subjectId'],'digest'=>$digest,'passwordHash'=>$hash,'now'=>$this->now()]);
        return ['reset'=>$ok];
    }
}
