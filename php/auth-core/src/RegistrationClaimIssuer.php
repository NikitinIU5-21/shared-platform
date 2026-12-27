<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

use SharedPlatform\Security\Envelope;

final class RegistrationClaimIssuer
{
    private RegistrationClaimCode $proof;
    public function __construct(private PdoRegistrationClaimStore $store,
        private string $applicationId,string $codeKey,private string $lookupKey,
        private string $encryptionKey,private string $keyId,private \Closure $deliver,private ?RegistrationRateGuard $guard=null,private bool $emailLink=false)
    {
        $this->proof=new RegistrationClaimCode($applicationId,$codeKey,$emailLink);
        if(strlen($lookupKey)<32||strlen($encryptionKey)!==32||$keyId==='')throw new \InvalidArgumentException('Invalid claim keys');
    }

    /** Caller must enforce request and destination rate limits before issuance. */
    public function issue(string $channel,string $destination,?string $source=null):array
    {
        return $this->issueBound($channel,$destination,null,$source);
    }

    public function issueForOnboarding(PdoOnboardingSessionStore $sessions,string $token,string $channel,string $destination,?string $source=null):array
    {
        $session=$sessions->resolve($this->applicationId,$token);
        if($session===null)return ['issued'=>false];
        return $this->issueBound($channel,$destination,$session['subjectId'],$source);
    }

    private function issueBound(string $channel,string $destination,?string $onboardingSubject,?string $source):array
    {
        if($this->emailLink&&($channel!=='email'||$onboardingSubject===null||$this->guard===null))return ['issued'=>false];
        if(strlen($destination)>254||preg_match('/[\x00-\x1f\x7f]/',$destination))return ['issued'=>false];
        $destination=trim($destination);
        if($channel==='email'){
            if(!filter_var($destination,FILTER_VALIDATE_EMAIL))return ['issued'=>false];
            $destination=strtolower($destination);
        }elseif($channel==='phone'){
            $destination=preg_replace('/[ ()-]/','',$destination);
            if(!preg_match('/\A\+[1-9][0-9]{7,14}\z/D',$destination))return ['issued'=>false];
        }else return ['issued'=>false];
        if($this->guard!==null&&($source===null||!$this->guard->allowIssue($source,$channel,$destination)))return ['issued'=>false];
        $p=$this->proof->issue();
        $envelope=Envelope::encrypt(json_encode(['value'=>$destination,'onboardingSubject'=>$onboardingSubject],JSON_THROW_ON_ERROR),$this->encryptionKey,$this->keyId,
            ['applicationId'=>$this->applicationId,'ownerId'=>$p['claimId'],'objectId'=>'registration-destination']);
        if(!$this->store->issue(['applicationId'=>$this->applicationId,'claimId'=>$p['claimId'],'channel'=>$channel,
            'credentialDigest'=>$p['credentialDigest'],'codeDigest'=>$p['codeDigest'],
            'destinationDigest'=>hash_hmac('sha256',$this->applicationId."\0".$channel."\0".$destination,$this->lookupKey),
            'destinationEnvelope'=>$envelope],$this->proof->ttlSeconds()))return ['issued'=>false];
        try{
            $message=['channel'=>$channel,'destination'=>$destination,'code'=>$p['code'],'ttlSeconds'=>$this->proof->ttlSeconds()];
            if($this->emailLink)$message+=['claimId'=>$p['claimId'],'credential'=>$p['credential']];
            if(($this->deliver)($message)!==true)
                return ['issued'=>false];
        }catch(\Throwable){return ['issued'=>false];}
        if($this->emailLink)return ['issued'=>true,'ttlSeconds'=>$this->proof->ttlSeconds()];
        return ['issued'=>true,'claimId'=>$p['claimId'],'credential'=>$p['credential'],'ttlSeconds'=>RegistrationClaimCode::TTL_SECONDS];
    }
}
