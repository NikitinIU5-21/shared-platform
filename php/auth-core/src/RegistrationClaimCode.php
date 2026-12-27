<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class RegistrationClaimCode
{
    public const TTL_SECONDS = 600;
    public const EMAIL_LINK_TTL_SECONDS = 86400;
    public const MAX_ATTEMPTS = 5;

    public function __construct(private string $applicationId, private string $codeKey, private bool $emailLink = false)
    {
        if (!preg_match('/\A[\x21-\x7e]{1,256}\z/D', $applicationId) || strlen($codeKey) !== 32) {
            throw new \InvalidArgumentException('Invalid registration claim configuration');
        }
    }

    public function ttlSeconds(): int
    {
        return $this->emailLink ? self::EMAIL_LINK_TTL_SECONDS : self::TTL_SECONDS;
    }

    public function issue(): array
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 15) | 64);
        $b[8] = chr((ord($b[8]) & 63) | 128);
        $h = bin2hex($b);
        $id = substr($h,0,8).'-'.substr($h,8,4).'-'.substr($h,12,4).'-'.substr($h,16,4).'-'.substr($h,20);
        $credential = bin2hex(random_bytes(32));
        $code = $this->emailLink ? bin2hex(random_bytes(32)) : str_pad((string)random_int(0,999999),6,'0',STR_PAD_LEFT);
        return ['claimId'=>$id,'credential'=>$credential,'code'=>$code,
            'credentialDigest'=>hash('sha256',$credential),'codeDigest'=>$this->digest($id,$code)];
    }

    public function digest(string $claimId,string $code): string
    {
        if (!preg_match('/\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z/D',$claimId)
            || !preg_match($this->emailLink ? '/\A[a-f0-9]{64}\z/D' : '/\A[0-9]{6}\z/D',$code)) {
            throw new \InvalidArgumentException('Invalid registration proof');
        }
        return hash_hmac('sha256',implode("\0",[$this->emailLink ? 'registration-email-link-v1' : 'registration-claim-v1',$this->applicationId,$claimId,$code]),$this->codeKey);
    }

    public function matchesCredential(string $credential,string $digest): bool
    {
        return preg_match('/\A[a-f0-9]{64}\z/D',$credential) === 1
            && hash_equals($digest,hash('sha256',$credential));
    }
}
