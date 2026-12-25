<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\RateLimiter;

final class TelegramProofRateGuard
{
    public function __construct(private RateLimiter $limiter){}
    public function allowIssue(string $source,string $phone):bool
    {
        if(!preg_match('/\A\+[1-9][0-9]{6,14}\z/D',$phone))return false;
        return $this->limiter->consume('telegram.proof.issue.source',$source,10,600)['allowed']
            &&$this->limiter->consume('telegram.proof.issue.phone',$phone,3,600)['allowed'];
    }
    public function allowChat(string $chat):bool
    {
        if(!preg_match('/\A[1-9][0-9]{0,15}\z/D',$chat)||$chat>4503599627370495)return false;
        return $this->limiter->consume('telegram.proof.webhook.chat',$chat,20,600)['allowed'];
    }
    public function allowFinish(string $source):bool
    {
        return $this->limiter->consume('telegram.proof.finish.source',$source,30,600)['allowed'];
    }
}
