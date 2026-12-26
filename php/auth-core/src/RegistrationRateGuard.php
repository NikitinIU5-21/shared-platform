<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

use SharedPlatform\Security\RateLimiter;

/** Trusted request boundary: source identity must come from validated server context. */
final class RegistrationRateGuard
{
    public function __construct(private RateLimiter $limiter){}
    public function allowIssue(string $source,string $channel,string $normalizedDestination):bool
    {
        if(!in_array($channel,['email','phone'],true))return false;
        return $this->limiter->consume('registration.issue.source',$source,10,600)['allowed']
            && $this->limiter->consume('registration.issue.destination',$channel.':'.$normalizedDestination,3,600)['allowed'];
    }
    public function allowConfirm(string $source):bool
    {
        return $this->limiter->consume('registration.confirm.source',$source,30,600)['allowed'];
    }
    public function allowPendingLogin(string $source,string $channel,string $contact):bool
    {
        if(!in_array($channel,['email','phone'],true)||$contact==='')return false;
        $digest=hash('sha256',$channel."\\0".strtolower(trim($contact)));
        return $this->limiter->consume('registration.pending_login.source',$source,10,600)['allowed']
            && $this->limiter->consume('registration.pending_login.contact',$digest,5,600)['allowed'];
    }
    public function allowResume(string $source,string $credentialDigest):bool
    {
        return $this->limiter->consume('registration.resume.source',$source,10,600)['allowed']
            && $this->limiter->consume('registration.resume.credential',$credentialDigest,5,600)['allowed'];
    }
    public function allowBegin(string $source):bool
    {
        return $this->limiter->consume('registration.begin.source',$source,10,600)['allowed'];
    }
}
