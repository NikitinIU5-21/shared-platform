<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Repeat entry into the existing deferred registration; never active authentication. */
final class OnboardingResume
{
    public function __construct(private PdoOnboardingSessionStore $sessions,
        private string $applicationId,private RegistrationRateGuard $guard,
        private string $dummyHash,private int $ttl=3600)
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||$ttl<60||$ttl>86400)
            throw new \InvalidArgumentException('Invalid resume configuration');
    }
    public function resume(string $source,string $credential,string $password):array
    {
        $deny=['authenticated'=>false,'onboarding'=>false];
        if(strlen($credential)!==67||!preg_match('/\Ar1_[a-f0-9]{64}\z/D',$credential))return $deny;
        if(!$this->guard->allowResume($source,PdoOnboardingSessionStore::resumeDigest($credential)))return $deny;
        $session=$this->sessions->resume($this->applicationId,$credential,$password,$this->dummyHash,$this->ttl);
        return $session===null?$deny:['authenticated'=>false,'onboarding'=>true]+$session;
    }
}
