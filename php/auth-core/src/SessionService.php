<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class SessionService
{
    private const MAX_TTL = 2592000;
    private const MAX_TIME = 9007199254740991 - self::MAX_TTL;
    private \Closure $clock;

    public function __construct(
        private SessionStore $store,
        private string $applicationId,
        private int $ttlSeconds = 86400,
        ?\Closure $clock = null
    ) {
        self::id($applicationId);
        if ($ttlSeconds < 60 || $ttlSeconds > self::MAX_TTL) {
            throw new \InvalidArgumentException('Invalid TTL');
        }
        $this->clock = $clock ?? static fn(): int => time();
    }

    private static function id(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/\A[\x21-\x7e]{1,256}\z/D', $value)) {
            throw new \InvalidArgumentException('Invalid identifier');
        }
        return $value;
    }

    private function now(): int
    {
        $value = ($this->clock)();
        if (!is_int($value) || $value < 0 || $value > self::MAX_TIME) {
            throw new \InvalidArgumentException('Invalid timestamp');
        }
        return $value;
    }

    private static function digest(mixed $token): ?string
    {
        return is_string($token) && preg_match('/\A[a-f0-9]{64}\z/D', $token)
            ? hash('sha256', $token) : null;
    }

    public function issue(string $subjectId): array
    {
        self::id($subjectId);
        $createdAt = $this->now();
        $expiresAt = $createdAt + $this->ttlSeconds;
        $token = bin2hex(random_bytes(32));
        $this->store->insert([
            'applicationId' => $this->applicationId, 'subjectId' => $subjectId,
            'digest' => self::digest($token), 'createdAt' => $createdAt, 'expiresAt' => $expiresAt
        ]);
        return ['token' => $token, 'expiresAt' => $expiresAt];
    }

    public function issueForExternalIdentity(string $subjectId,string $provider,string $providerSubject):?array
    {
        self::id($subjectId);self::id($provider);
        if(!is_string($providerSubject)||strlen($providerSubject)<1||strlen($providerSubject)>256||
            preg_match('/[\x00-\x20\x7f]/',$providerSubject)===1)
            throw new \InvalidArgumentException('Invalid external identity');
        if(!($this->store instanceof ExternalSessionStore))
            throw new \RuntimeException('External session store is not configured');
        $createdAt=$this->now();$expiresAt=$createdAt+$this->ttlSeconds;$token=bin2hex(random_bytes(32));
        $record=['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'digest'=>self::digest($token),
            'createdAt'=>$createdAt,'expiresAt'=>$expiresAt];
        if(!$this->store->insertForExternalIdentity($record,$provider,$providerSubject))return null;
        return ['token'=>$token,'expiresAt'=>$expiresAt];
    }

    public function verify(mixed $token): ?array
    {
        $digest = self::digest($token);
        if ($digest === null) { return null; }
        $record = $this->store->find($this->applicationId, $digest);
        $now = $this->now();
        if ($record === null || ($record['accountStatus'] ?? null) !== 'active' || isset($record['revokedAt']) ||
            ($record['applicationId'] ?? null) !== $this->applicationId ||
            ($record['digest'] ?? null) !== $digest) { return null; }
        $created = $record['createdAt'] ?? null;
        $expires = $record['expiresAt'] ?? null;
        if (!is_int($created) || !is_int($expires) || $created < 0 ||
            $created > $now || $expires <= $now || $expires <= $created ||
            $expires - $created > self::MAX_TTL) { return null; }
        try { $subject = self::id($record['subjectId'] ?? null); }
        catch (\InvalidArgumentException) { return null; }
        return ['subjectId' => $subject, 'expiresAt' => $expires];
    }

    public function revoke(mixed $token): void
    {
        $digest = self::digest($token);
        if ($digest !== null) { $this->store->revoke($this->applicationId, $digest); }
    }
}
