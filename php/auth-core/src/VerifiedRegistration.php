<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;

final class VerifiedRegistration
{
    private RegistrationClaimCode $proof;
    public function __construct(private \PDO $pdo,private string $applicationId,string $codeKey,
        private string $lookupKey,private string $keyId,private \Closure $keyResolver,
        private array $policy,private int $minPasswordLength=15,private ?RegistrationRateGuard $guard=null,private bool $emailLink=false)
    {
        $this->proof=new RegistrationClaimCode($applicationId,$codeKey,$emailLink);
        if(strlen($lookupKey)<32||$keyId===''||$minPasswordLength<8||$minPasswordLength>1024)
            throw new \InvalidArgumentException('Invalid registration configuration');
    }
    /** Internal service; caller enforces rate limits and request security. */
    public function confirm(string $claimId,string $credential,string $code,array $input,?string $source=null):array
    {
        if($this->emailLink)return ['created'=>false];
        if(!RegistrationPolicy::evaluate($this->policy,['channel'=>'self','administratorAuthorized'=>false,'invitationVerified'=>false])['allowed'])
            return ['created'=>false];
        if($this->guard!==null&&($source===null||!$this->guard->allowConfirm($source)))return ['created'=>false];
        $accounts=new PdoAccountStore($this->pdo);
        $registration=new AccountRegistration($accounts,$this->applicationId,$this->policy,true,$this->minPasswordLength);
        $record=$registration->prepareAccount(['login'=>bin2hex(random_bytes(24)),
            'displayName'=>$input['displayName']??null,'password'=>$input['password']??null]);
        $claims=new PdoRegistrationClaimStore($this->pdo);
        $ok=$claims->confirm($this->applicationId,$claimId,$credential,$code,$this->proof,
            function(\PDO $db,array $row)use($accounts,$record,$claimId):bool{
                $e=json_decode($row['destination_envelope'],true,16,JSON_THROW_ON_ERROR);
                $oldKey=($this->keyResolver)($e['keyId']);
                $payload=json_decode(Envelope::decrypt($e,$oldKey,$e['keyId'],
                    ['applicationId'=>$this->applicationId,'ownerId'=>$claimId,'objectId'=>'registration-destination']),true,16,JSON_THROW_ON_ERROR);
                if(($payload['onboardingSubject']??null)!==null)return false;
                $value=$payload['value']??null;
                if(!is_string($value)||!in_array($row['channel'],['email','phone'],true))return false;
                $digest=hash_hmac('sha256',$this->applicationId."\0".$row['channel']."\0".$value,$this->lookupKey);
                if(!hash_equals($row['destination_digest'],$digest))return false;
                $contactId=$claimId;
                $envelope=Envelope::encrypt(json_encode(['value'=>$value],JSON_THROW_ON_ERROR),($this->keyResolver)($this->keyId),$this->keyId,
                    ['applicationId'=>$this->applicationId,'ownerId'=>$record['subjectId'],'objectId'=>$contactId]);
                return $accounts->insertVerifiedRegistration($record,['applicationId'=>$this->applicationId,
                    'subjectId'=>$record['subjectId'],'contactId'=>$contactId,'channel'=>$row['channel'],
                    'lookupDigest'=>$digest,'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey),
                    'envelope'=>$envelope]);
            });
        return $ok?['created'=>true,'subjectId'=>$record['subjectId']]:['created'=>false];
    }
    /** Trusted server boundary; rate limit and protect requests before invoking. */
    public function activate(string $onboardingToken,string $claimId,string $credential,string $code,?string $source=null):array
    {
        if($this->emailLink&&$this->guard===null)return ['activated'=>false];
        if($this->guard!==null&&($source===null||!$this->guard->allowConfirm($source)))return ['activated'=>false];
        $session=(new PdoOnboardingSessionStore($this->pdo))->resolve($this->applicationId,$onboardingToken);
        if($session===null)return ['activated'=>false];
        $subject=$session['subjectId'];
        $token=bin2hex(random_bytes(32));
        $accounts=new PdoAccountStore($this->pdo);
        $claims=new PdoRegistrationClaimStore($this->pdo);
        $ok=$claims->confirm($this->applicationId,$claimId,$credential,$code,$this->proof,
            function(\PDO $db,array $row)use($accounts,$subject,$claimId,$onboardingToken,$token):bool{
                $e=json_decode($row['destination_envelope'],true,16,JSON_THROW_ON_ERROR);
                $payload=json_decode(Envelope::decrypt($e,($this->keyResolver)($e['keyId']),$e['keyId'],
                    ['applicationId'=>$this->applicationId,'ownerId'=>$claimId,'objectId'=>'registration-destination']),true,16,JSON_THROW_ON_ERROR);
                if(($payload['onboardingSubject']??null)!==$subject||($this->emailLink&&$row['channel']!=='email'))return false;
                $value=$payload['value']??null;
                if(!is_string($value)||!in_array($row['channel'],['email','phone'],true))return false;
                $digest=hash_hmac('sha256',$this->applicationId."\0".$row['channel']."\0".$value,$this->lookupKey);
                if(!hash_equals($row['destination_digest'],$digest))return false;
                $envelope=Envelope::encrypt(json_encode(['value'=>$value],JSON_THROW_ON_ERROR),($this->keyResolver)($this->keyId),$this->keyId,
                    ['applicationId'=>$this->applicationId,'ownerId'=>$subject,'objectId'=>$claimId]);
                return $accounts->activatePendingWithContact(['applicationId'=>$this->applicationId,'subjectId'=>$subject,
                    'contactId'=>$claimId,'channel'=>$row['channel'],'lookupDigest'=>$digest,
                    'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey),
                    'envelope'=>$envelope],$onboardingToken,hash('sha256',$token));
            });
        return $ok?['activated'=>true,'subjectId'=>$subject,'token'=>$token,'ttlSeconds'=>86400]:['activated'=>false];
    }


    /** Trusted server boundary: proof consumption and activation share one transaction.
     * Caller must supply a store scoped to this application and the configured bot.
     */
    public function activateTelegram(string $onboardingToken,string $challenge,string $phone,PdoTelegramPhoneProofStore $proof,?string $source=null):array
    {
        if($this->guard!==null&&($source===null||!$this->guard->allowConfirm($source)))return ['activated'=>false];
        if(!$proof->belongsTo($this->applicationId,$this->pdo))return ['activated'=>false];
        $session=(new PdoOnboardingSessionStore($this->pdo))->resolve($this->applicationId,$onboardingToken);
        if($session===null)return ['activated'=>false];
        $subject=$session['subjectId'];$token=bin2hex(random_bytes(32));$contactId=bin2hex(random_bytes(16));
        $this->pdo->beginTransaction();
        try{
            $chat=$proof->consume($challenge,hash('sha256',$onboardingToken),$phone);
            if($chat===null){$this->pdo->rollBack();return ['activated'=>false];}
            $digest=hash_hmac('sha256',$this->applicationId."\0phone\0".$phone,$this->lookupKey);
            $envelope=Envelope::encrypt(json_encode(['value'=>$phone],JSON_THROW_ON_ERROR),($this->keyResolver)($this->keyId),$this->keyId,
                ['applicationId'=>$this->applicationId,'ownerId'=>$subject,'objectId'=>$contactId]);
            $ok=(new PdoAccountStore($this->pdo))->activatePendingWithContact(['applicationId'=>$this->applicationId,'subjectId'=>$subject,
                'contactId'=>$contactId,'channel'=>'phone','lookupDigest'=>$digest,
                'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey),
                'envelope'=>$envelope],$onboardingToken,hash('sha256',$token));
            if(!$ok){$this->pdo->rollBack();return ['activated'=>false];}
            $this->pdo->commit();
            return ['activated'=>true,'subjectId'=>$subject,'token'=>$token,'ttlSeconds'=>86400];
        }catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
}
