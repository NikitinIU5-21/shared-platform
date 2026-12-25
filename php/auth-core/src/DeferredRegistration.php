<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

final class DeferredRegistration
{
    public function __construct(private PdoAccountStore $accounts,private string $applicationId,
        private array $policy,private int $minPasswordLength=15,private int $ttl=3600,private ?RegistrationRateGuard $guard=null,private ?int $resumeTtl=null)
    {
        if($ttl<60||$ttl>86400||($resumeTtl!==null&&($guard===null||$resumeTtl<$ttl||$resumeTtl>604800)))throw new \InvalidArgumentException('Invalid onboarding TTL');
    }
    /** Trusted server boundary; enforce rate limits and request security before calling. */
    public function begin(array $input,?string $source=null,?\Closure $persistProductData=null):array
    {
        if(!RegistrationPolicy::evaluate($this->policy,['channel'=>'self','administratorAuthorized'=>false,'invitationVerified'=>false])['allowed'])
            return ['created'=>false];
        if($this->guard!==null&&($source===null||!$this->guard->allowBegin($source)))return ['created'=>false];
        $registration=new AccountRegistration($this->accounts,$this->applicationId,$this->policy,true,$this->minPasswordLength);
        $record=$registration->prepareAccount(['login'=>bin2hex(random_bytes(24)),
            'displayName'=>$input['displayName']??null,'password'=>$input['password']??null]);
        $session=$this->accounts->createPendingWithOnboarding($record,$this->ttl,$persistProductData,$this->resumeTtl);
        return $session===null?['created'=>false]:['created'=>true]+$session;
    }
}
