<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class AccountRegistration
{
    private array $policy;
    public function __construct(
        private AccountStore $store,
        private string $applicationId,
        array $policy,
        private bool $displayNameRequired = false,
        private int $minPasswordLength = 15
    ) {
        if ($minPasswordLength<8 || $minPasswordLength>1024) throw new \InvalidArgumentException('Invalid password minimum');
        if (!preg_match('/\A[\x21-\x7e]{1,256}\z/D', $applicationId)) {
            throw new \InvalidArgumentException('Invalid application ID');
        }
        $this->policy = ['mode'=>$policy['mode'] ?? null, 'allowAdminCreation'=>$policy['allowAdminCreation'] ?? null];
    }

    public function register(array $input, array $context): array
    {
        $invitationDigest = null;
        if (($context['channel'] ?? null) === 'self' && $this->policy['mode'] === 'invitation') {
            $token = $input['invitationToken'] ?? null;
            if (!is_string($token) || !preg_match('/\A[a-f0-9]{64}\z/D', $token)) {
                return ['created'=>false,'reason'=>'denied'];
            }
            $invitationDigest = hash('sha256', $token);
        }
        $decision = RegistrationPolicy::evaluate($this->policy, [
            'channel'=>$context['channel'] ?? null,
            'administratorAuthorized'=>$context['administratorAuthorized'] ?? false,
            'invitationVerified'=>$invitationDigest !== null
        ]);
        if (!$decision['allowed']) { return ['created'=>false,'reason'=>'denied']; }
        $record = $this->prepareAccount($input);
        if (!$this->store->create($record,$invitationDigest)) { return ['created'=>false,'reason'=>'denied']; }
        return ['created'=>true,'account'=>['subjectId'=>$record['subjectId'],'login'=>$record['login'],'displayName'=>$record['displayName'],'status'=>'pending']];
    }
    /** Prepare a pending record without persistence; trusted internal callers must enforce registration policy. */
    public function prepareAccount(array $input): array
    {
        $login = $input['login'] ?? null;
        if (!is_string($login) || !preg_match('/\A[a-zA-Z0-9._-]{3,64}\z/D', $login)) {
            throw new \InvalidArgumentException('Invalid login');
        }
        $login = strtolower($login);
        $name = $input['displayName'] ?? null;
        if ($name !== null) {
            if (!is_string($name) || strlen($name)>160 || !preg_match('//u',$name) || preg_match('/[\x00-\x1f\x7f]/',$name)) {
                throw new \InvalidArgumentException('Invalid display name');
            }
            $name = trim($name, ' ');
            if ($name === '') { $name = null; }
        }
        if ($name === null && $this->displayNameRequired) { throw new \InvalidArgumentException('Display name required'); }
        $password = $input['password'] ?? null;
        if (!is_string($password) || strlen($password)<$this->minPasswordLength || strlen($password)>1024 || !preg_match('//u',$password) ||
            preg_match_all('/./us',$password)<$this->minPasswordLength) { throw new \InvalidArgumentException('Invalid password'); }
        $hash = password_hash($password,PASSWORD_ARGON2ID,['memory_cost'=>65536,'time_cost'=>3,'threads'=>1]);
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 15) | 64);
        $bytes[8] = chr((ord($bytes[8]) & 63) | 128);
        $h = bin2hex($bytes);
        $subject = substr($h,0,8).'-'.substr($h,8,4).'-'.substr($h,12,4).'-'.substr($h,16,4).'-'.substr($h,20);
        return ['applicationId'=>$this->applicationId,'subjectId'=>$subject,'login'=>$login,
            'displayName'=>$name,'passwordHash'=>$hash,'status'=>'pending'];
    }
}
