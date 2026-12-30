<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Trusted server entrypoint. Source and binding are derived from server context. */
final class TelegramProofIssuer
{
    public function __construct(private PdoTelegramPhoneProofStore $store,private TelegramProofRateGuard $guard,private string $botUsername)
    {
        if(!preg_match('/\A[A-Za-z][A-Za-z0-9_]{4,31}\z/D',$botUsername))throw new \InvalidArgumentException('Invalid bot username');
    }
    public function issue(string $source,string $binding,string $phone,string $purpose):?array
    {
        if(!in_array($purpose,['registration','recovery','profile_change'],true)||!$this->guard->allowIssue($source,$phone))return null;
        $token=$this->store->begin($binding,$phone,$purpose);
        return ['challenge'=>$token,'url'=>'https://t.me/'.$this->botUsername.'?start='.$token,'ttlSeconds'=>600];
    }
}
