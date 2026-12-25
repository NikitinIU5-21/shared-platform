<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

use SharedPlatform\Security\Envelope;

final class RegistrationClaimIssuer
{
    private RegistrationClaimCode $proof;
    public function __construct(private PdoRegistrationClaimStore $store,
        private string $applicationId,string $codeKey,private string $lookupKey,
        private string $encryptionKey,private string $keyId,private \Closure $deliver)
    {
        $this->proof=new RegistrationClaimCode($applicationId,$codeKey);
        if(strlen($lookupKey)<32||strlen($encryptionKey)!==32||$keyId==='')throw new \InvalidArgumentException('Invalid claim keys');
    }

    /** Caller must enforce request and destination rate limits before issuance. */
    public function issue(string $channel,string $destination):array
    {
        return $this->issueBound($channel,$destination,null);
    }

    public function issueForOnboarding(PdoOnboardingSessionStore $sessions,string $token,string $channel,string $destination):array
    {
        $session=$sessions->resolve($this->applicationId,$token);
        if($session===null)return ['issued'=>false];
        return $this->issueBound($channel,$destination,$session['subjectId']);
    }

    private function issueBound(string $channel,string $destination,?string $onboardingSubject):array
    {
        if(strlen($destination)>254||preg_match('/[\x00-\x1f\x7f]/',$destination))return ['issued'=>false];
        $destination=trim($destination);
        if($channel==='email'){
            if(!filter_var($destination,FILTER_VALIDATE_EMAIL))return ['issued'=>false];
            $destination=strtolower($destination);
        }elseif($channel==='phone'){
            $destination=preg_replace('/[ ()-]/','',$destination);
            if(!preg_match('/\A\+[1-9][0-9]{7,14}\z/D',$destination))return ['issued'=>false];
        }else return ['issued'=>false];
        $p=$this->proof->issue();
        $envelope=Envelope::encrypt(json_encode(['value'=>$destination,'onboardingSubject'=>$onboardingSubject],JSON_THROW_ON_ERROR),$this->encryptionKey,$this->keyId,
            ['applicationId'=>$this->applicationId,'ownerId'=>$p['claimId'],'objectId'=>'registration-destination']);
        if(!$this->store->issue(['applicationId'=>$this->applicationId,'claimId'=>$p['claimId'],'channel'=>$channel,
            'credentialDigest'=>$p['credentialDigest'],'codeDigest'=>$p['codeDigest'],
            'destinationDigest'=>hash_hmac('sha256',$this->applicationId."\0".$channel."\0".$destination,$this->lookupKey),
            'destinationEnvelope'=>$envelope]))return ['issued'=>false];
        try{
            if(($this->deliver)(['channel'=>$channel,'destination'=>$destination,'code'=>$p['code'],'ttlSeconds'=>RegistrationClaimCode::TTL_SECONDS])!==true)
                return ['issued'=>false];
        }catch(\Throwable){return ['issued'=>false];}
        return ['issued'=>true,'claimId'=>$p['claimId'],'credential'=>$p['credential'],'ttlSeconds'=>RegistrationClaimCode::TTL_SECONDS];
    }
}
