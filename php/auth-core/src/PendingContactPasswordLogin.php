<?php
declare(strict_types=1);
namespace SharedPlatform\\Auth;

use SharedPlatform\\Security\\Envelope;

/**
 * Password re-entry for a pending registration. This service can issue only
 * an onboarding token; it can never issue a normal authenticated session.
 * HTTP boundary must apply source/contact rate limits before calling.
 */
final class PendingContactPasswordLogin
{
    private \\Closure $keyResolver;
    public function __construct(
        private PdoAccountStore $accounts,
        private PdoPendingContactClaimStore $claims,
        private PdoOnboardingSessionStore $sessions,
        private string $applicationId,
        private string $lookupKey,
        callable $keyResolver,
        private string $dummyHash,
        private int $ttlSeconds=3600
    ) {
        if(!preg_match('/\\A[\\x21-\\x7e]{1,256}\\z/D',$applicationId)||strlen($lookupKey)<32||
            $ttlSeconds<60||$ttlSeconds>86400)throw new \\InvalidArgumentException('Invalid pending login configuration');
        $info=password_get_info($dummyHash);
        if($info['algoName']!=='argon2id'||($info['options']['memory_cost']??null)!==65536||
            ($info['options']['time_cost']??null)!==3||($info['options']['threads']??null)!==1)
            throw new \\InvalidArgumentException('Invalid dummy password hash');
        $this->keyResolver=\\Closure::fromCallable($keyResolver);
    }
    private static function validHash(mixed $hash):bool
    {
        if(!is_string($hash)||strlen($hash)>255)return false;
        $i=password_get_info($hash);
        return $i['algoName']==='argon2id'&&($i['options']['memory_cost']??null)===65536&&
            ($i['options']['time_cost']??null)===3&&($i['options']['threads']??null)===1;
    }
    /**
     * contact must already be normalized by the same canonicalizer as ProfileService.
     * lookupKeyTag and lookupDigest must be derived by the trusted server, never client input.
     */
    public function login(array $input):array
    {
        $deny=['authenticated'=>false,'onboarding'=>false];
        $channel=$input['channel']??null;$value=$input['contact']??null;$password=$input['password']??null;
        if(!in_array($channel,['email','phone'],true)||!is_string($value)||$value===''||
            strlen($value)>254||!is_string($password)||strlen($password)<1||strlen($password)>1024||
            !preg_match('//u',$password)) {
            password_verify(is_string($password)?$password:'invalid',$this->dummyHash);
            return $deny;
        }
        $value=trim($value);
        if($channel==='email'){
            if(!filter_var($value,FILTER_VALIDATE_EMAIL))return $deny;
            $value=strtolower($value);
        } else {
            $value=preg_replace('/[ ()-]/','',$value);
            if(!preg_match('/\\A\\+[1-9][0-9]{7,14}\\z/D',$value))return $deny;
        }
        $tag=hash_hmac('sha256',"contact-lookup-staging-v1\\0".$this->applicationId,$this->lookupKey);
        $digest=hash_hmac('sha256',$this->applicationId."\\0".$channel."\\0".$value,$this->lookupKey);
        $claim=$this->claims->findActive($this->applicationId,$channel,$tag,$digest);
        $account=$claim===null?null:$this->accounts->findBySubject($this->applicationId,$claim['subjectId']);
        $hash=$account['passwordHash']??$this->dummyHash;
        $eligible=$claim!==null&&$account!==null&&($account['status']??null)==='pending'&&
            ($account['applicationId']??null)===$this->applicationId&&
            ($account['subjectId']??null)===$claim['subjectId']&&self::validHash($hash)&&
            $claim['attemptCount']<20;
        $match=password_verify($password,$eligible?$hash:$this->dummyHash);
        if(!$eligible||!$match){
            if($claim!==null)$this->claims->incrementAttempt($this->applicationId,$claim['claimId']);
            return $deny;
        }
        try {
            $keyId=$claim['envelope']['keyId']??null;
            if(!is_string($keyId))return $deny;
            $key=($this->keyResolver)($keyId);
            if(!is_string($key)||strlen($key)!==32)return $deny;
            $plain=Envelope::decrypt($claim['envelope'],$key,$keyId,[
                'applicationId'=>$this->applicationId,'ownerId'=>$claim['subjectId'],'objectId'=>$claim['claimId']
            ]);
            $payload=json_decode($plain,true,8,JSON_THROW_ON_ERROR);
            if(!is_array($payload)||($payload['value']??null)!==$value)return $deny;
        } catch(\\Throwable) { return $deny; }
        $session=$this->sessions->issue($this->applicationId,$claim['subjectId'],$this->ttlSeconds);
        if($session===null)return $deny;
        return ['authenticated'=>false,'onboarding'=>true,'subjectId'=>$claim['subjectId'],
            'token'=>$session['token'],'ttlSeconds'=>$session['ttlSeconds'],'scope'=>'onboarding'];
    }
}
