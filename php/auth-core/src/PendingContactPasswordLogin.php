<?php
declare(strict_types=1);
namespace SharedPlatform\\Auth;

/** Ordinary contact/password login for a pending account; returns only an onboarding session. */
final class PendingContactPasswordLogin
{
    private ProfileService $profiles;
    public function __construct(
        private PdoAccountStore $accounts,
        private PdoOnboardingSessionStore $sessions,
        private string $applicationId,
        string $keyId,
        callable $keyResolver,
        string $lookupKey,
        private string $dummyHash,
        private RegistrationRateGuard $guard,
        private int $ttlSeconds=3600
    ) {
        if(!preg_match('/\\A[\\x21-\\x7e]{1,256}\\z/D',$applicationId)||$ttlSeconds<60||$ttlSeconds>86400)
            throw new \\InvalidArgumentException('Invalid pending login configuration');
        $info=password_get_info($dummyHash);
        if(($info['algoName']??null)!=='argon2id'||($info['options']['memory_cost']??null)!==65536||
            ($info['options']['time_cost']??null)!==3||($info['options']['threads']??null)!==1)
            throw new \\InvalidArgumentException('Invalid dummy password hash');
        $this->profiles=new ProfileService($accounts,$applicationId,$keyId,$keyResolver,$lookupKey);
    }
    public function login(string $source,string $channel,string $contact,string $password):array
    {
        $deny=['authenticated'=>false,'onboarding'=>false];
        if(!in_array($channel,['email','phone'],true)||strlen($password)<1||strlen($password)>1024||!preg_match('//u',$password))
            return $deny;
        if(!$this->guard->allowPendingLogin($source,$channel,$contact))return $deny;
        try{$claim=$this->profiles->findPendingContact($channel,$contact);}
        catch(\\InvalidArgumentException){$claim=null;}
        $account=$claim===null?null:$this->accounts->findBySubject($this->applicationId,$claim['subjectId']);
        $eligible=$account!==null&&($account['applicationId']??null)===$this->applicationId&&
            ($account['subjectId']??null)===$claim['subjectId']&&($account['status']??null)==='pending'&&
            is_string($account['passwordHash']??null);
        $match=password_verify($password,$eligible?$account['passwordHash']:$this->dummyHash);
        if(!$eligible||!$match)return $deny;
        $session=$this->sessions->issue($this->applicationId,$claim['subjectId'],$this->ttlSeconds);
        return $session===null?$deny:['authenticated'=>false,'onboarding'=>true]+$session;
    }
}
