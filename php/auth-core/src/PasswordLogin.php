<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class PasswordLogin
{
    private const MAX_TTL = 2592000;
    private const MAX_TIME = 9007199254740991 - self::MAX_TTL;
    private \Closure $clock;

    public function __construct(
        private LoginStore $store,
        private string $applicationId,
        private string $dummyHash,
        private int $ttlSeconds = 86400,
        ?\Closure $clock = null
    ) {
        if (!self::id($applicationId) || !self::validHash($dummyHash) ||
            $ttlSeconds < 60 || $ttlSeconds > self::MAX_TTL) {
            throw new \InvalidArgumentException('Invalid login configuration');
        }
        $this->clock = $clock ?? static fn(): int => time();
    }

    private static function id(mixed $v): bool
    {
        return is_string($v) && preg_match('/\A[\x21-\x7e]{1,256}\z/D', $v) === 1;
    }

    private static function validHash(mixed $hash): bool
    {
        if (!is_string($hash) || strlen($hash)>255) return false;
        $info = password_get_info($hash);
        return $info['algoName'] === 'argon2id' &&
            ($info['options']['memory_cost'] ?? null) === 65536 &&
            ($info['options']['time_cost'] ?? null) === 3 &&
            ($info['options']['threads'] ?? null) === 1;
    }

    public function activate(string $subjectId, array $context): bool
    {
        return ($context['administratorAuthorized'] ?? null) === true &&
            self::id($subjectId) && $this->store->activatePending($this->applicationId,$subjectId);
    }

    public function login(array $input): array
    {
        return $this->authenticate($input,null);
    }

    /** Trusted server entrypoint; contact snapshot must originate from verified lookup. */
    public function loginWithVerifiedContact(array $input,array $contact):array
    {
        if(!$this->store instanceof PdoAccountStore)return ['authenticated'=>false];
        return $this->authenticate($input,$contact);
    }

    private function authenticate(array $input,?array $contact):array
    {
        $deny = ['authenticated'=>false];
        $login = $input['login'] ?? null;
        $password = $input['password'] ?? null;
        if (!is_string($login) || !preg_match('/\A[a-zA-Z0-9._-]{3,64}\z/D',$login) ||
            !is_string($password) || strlen($password)<1 || strlen($password)>1024 ||
            !preg_match('//u',$password)) return $deny;
        $login = strtolower($login);
        $account = $this->store->findByLogin($this->applicationId,$login);
        $eligible = $account !== null && ($account['applicationId'] ?? null)===$this->applicationId &&
            ($account['login'] ?? null)===$login && self::id($account['subjectId'] ?? null) &&
            ($account['status'] ?? null)==='active' && self::validHash($account['passwordHash'] ?? null);
        $match = password_verify($password,$eligible ? $account['passwordHash'] : $this->dummyHash);
        if (!$eligible || !$match || ($contact!==null && ($contact['subjectId']??null)!==$account['subjectId'])) return $deny;
        $createdAt = ($this->clock)();
        if (!is_int($createdAt) || $createdAt<0 || $createdAt>self::MAX_TIME) throw new \InvalidArgumentException('Invalid timestamp');
        $expiresAt = $createdAt + $this->ttlSeconds;
        $token = bin2hex(random_bytes(32));
        $snapshot = ['applicationId'=>$this->applicationId,'subjectId'=>$account['subjectId'],
            'login'=>$login,'passwordHash'=>$account['passwordHash']];
        $session = ['applicationId'=>$this->applicationId,'subjectId'=>$account['subjectId'],
            'digest'=>hash('sha256',$token),'createdAt'=>$createdAt,'expiresAt'=>$expiresAt];
        if($contact!==null)$snapshot['contact']=$contact;
        if (!$this->store->commitSessionIfCurrent($snapshot,$session)) return $deny;
        return ['authenticated'=>true,'subjectId'=>$account['subjectId'],'token'=>$token,'expiresAt'=>$expiresAt];
    }
}
