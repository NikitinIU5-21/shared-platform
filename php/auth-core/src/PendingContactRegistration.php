<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/**
 * Public registration orchestration for unverified email/phone.
 * All persistence is delegated to one PdoAccountStore transaction.
 */
final class PendingContactRegistration
{
    public function __construct(
        private PdoAccountStore $store,
        private ProfileService $profiles,
        private string $applicationId,
        private array $policy,
        private ?RegistrationRateGuard $guard=null,
        private int $minPasswordLength=15,
        private int $ttlSeconds=3600
    ) {
        if($ttlSeconds<60||$ttlSeconds>86400)throw new \InvalidArgumentException('Invalid onboarding TTL');
    }
    private static function uuid():string
    {
        $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);
        $h=bin2hex($b);return substr($h,0,8).'-'.substr($h,8,4).'-'.substr($h,12,4).'-'.substr($h,16,4).'-'.substr($h,20);
    }
    /** Returns a generic result to avoid disclosing whether a verified contact is already registered. */
    public function begin(array $input,?string $source=null,?\Closure $persistProductData=null):array
    {
        $channel=$input['channel']??null;$contact=$input['contact']??null;
        if(!in_array($channel,['email','phone'],true)||!is_string($contact)||$contact==='')
            return ['created'=>false,'reason'=>'unavailable'];
        try {
            // Normalize before rate limiting so case/format variants share one destination bucket.
            $lookup=$this->profiles->pendingContactLookup($channel,$contact);
        } catch(\InvalidArgumentException|\RuntimeException) {
            return ['created'=>false,'reason'=>'unavailable'];
        }
        if($this->guard!==null&&($source===null||!$this->guard->allowIssue($source,$channel,$lookup['normalizedContact'])))
            return ['created'=>false,'reason'=>'unavailable'];
        $decision=RegistrationPolicy::evaluate($this->policy,[
            'channel'=>'self','administratorAuthorized'=>false,'invitationVerified'=>false
        ]);
        if(!$decision['allowed'])return ['created'=>false,'reason'=>'unavailable'];
        try{
            $registration=new AccountRegistration($this->store,$this->applicationId,$this->policy,false,$this->minPasswordLength);
            $record=$registration->prepareAccount([
                'login'=>bin2hex(random_bytes(24)),
                'displayName'=>$input['displayName']??null,
                'password'=>$input['password']??null
            ]);
            $claim=$this->profiles->preparePendingContactClaim($record['subjectId'],$channel,$lookup['normalizedContact'],self::uuid());
            $session=$this->store->createPendingWithContactClaim($record,$claim,$this->ttlSeconds,$persistProductData);
            return $session===null?['created'=>false,'reason'=>'unavailable']:['created'=>true]+$session;
        }catch(\InvalidArgumentException $e){
            return ['created'=>false,'reason'=>'unavailable'];
        }
    }
}
