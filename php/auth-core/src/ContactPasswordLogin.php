<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

/** Internal service. HTTP callers must enforce rate limits before invoking. */
final class ContactPasswordLogin
{
    private ProfileService $profiles;
    private PasswordLogin $passwords;
    public function __construct(private PdoAccountStore $store,private string $applicationId,
        string $keyId,callable $keyResolver,private string $lookupKey,string $dummyHash,int $ttlSeconds=86400)
    {
        $this->profiles=new ProfileService($store,$applicationId,$keyId,$keyResolver,$lookupKey);
        $this->passwords=new PasswordLogin($store,$applicationId,$dummyHash,$ttlSeconds);
    }
    public function login(array $input):array
    {
        $deny=['authenticated'=>false];
        $channel=$input['channel']??null;$value=$input['contact']??null;$password=$input['password']??null;
        if(!in_array($channel,['email','phone'],true)||!is_string($value)||!is_string($password))return $deny;
        try{$contact=$this->profiles->getVerifiedContact($channel,$value);}
        catch(\InvalidArgumentException $e){return $deny;}
        if($contact===null){
            // Exercise the same password verification path without an eligible account.
            return $this->passwords->loginWithVerifiedContact(['login'=>bin2hex(random_bytes(24)),'password'=>$password],['subjectId'=>'']);
        }
        $account=$this->store->findBySubject($this->applicationId,$contact['subjectId']);
        $snapshot=['subjectId'=>$contact['subjectId'],'contactId'=>$contact['contactId'],'channel'=>$channel,
            'lookupDigest'=>hash_hmac('sha256',$this->applicationId."\0".$channel."\0".$contact['value'],$this->lookupKey),
            'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey)];
        return $this->passwords->loginWithVerifiedContact(['login'=>$account['login']??bin2hex(random_bytes(24)),'password'=>$password],$snapshot);
    }
}
