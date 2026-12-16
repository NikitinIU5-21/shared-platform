<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;
use SharedPlatform\Security\Envelope;

final class ContactVerification
{
    public function __construct(private ContactVerificationStore $store,private string $applicationId,private string $codeKey,
        private \Closure $getEncryptionKey,private \Closure $deliver,private array $enabledChannels=['email','phone'])
    {
        if(!self::id($applicationId)||strlen($codeKey)!==32)throw new \InvalidArgumentException('Invalid verification configuration');
        foreach($enabledChannels as $c)if(!in_array($c,['email','phone'],true))throw new \InvalidArgumentException('Invalid channel');
    }
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    private static function contact(mixed $v):bool{return self::id($v)&&strlen($v)===36;}
    private static function trusted(array $c):bool{return ($c['sessionVerified']??null)===true&&($c['reauthenticated']??null)===true&&self::id($c['subjectId']??null);}
    private function digest(string $subject,string $contact,string $challenge,string $code):string
    {
        return hash_hmac('sha256',implode("\0",['contact-verification-v1',$this->applicationId,$subject,$contact,$challenge,$code]),$this->codeKey);
    }
    public function issue(mixed $contactId,array $context):array
    {
        if(!self::trusted($context)||!self::contact($contactId))return ['issued'=>false];
        $subjectId=$context['subjectId'];$challengeId=bin2hex(random_bytes(32));$code=str_pad((string)random_int(0,99999999),8,'0',STR_PAD_LEFT);
        $r=$this->store->begin(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'contactId'=>$contactId,'challengeId'=>$challengeId,
            'codeDigest'=>$this->digest($subjectId,$contactId,$challengeId,$code),'channels'=>$this->enabledChannels]);
        if($r===null)return ['issued'=>false];
        try{
            $e=$r['envelope'];$key=($this->getEncryptionKey)($e['keyId']);
            $v=json_decode(Envelope::decrypt($e,$key,$e['keyId'],['applicationId'=>$this->applicationId,'ownerId'=>$subjectId,'objectId'=>$contactId]),true,16,JSON_THROW_ON_ERROR);
            if(!in_array($r['channel'],$this->enabledChannels,true)||!is_string($v['value']??null)||$v['value']==='')throw new \RuntimeException('Invalid contact');
            if(($this->deliver)(['channel'=>$r['channel'],'destination'=>$v['value'],'code'=>$code,'expiresAt'=>$r['expiresAt']])!==true)throw new \RuntimeException('Delivery rejected');
        }catch(\Throwable){throw new \RuntimeException('Contact verification delivery failed');}
        return ['issued'=>true,'challengeId'=>$challengeId,'expiresAt'=>$r['expiresAt']];
    }
    public function confirm(array $input,array $context):array
    {
        $contactId=$input['contactId']??null;$challengeId=$input['challengeId']??null;$code=$input['code']??null;
        if(!self::trusted($context)||!self::contact($contactId)||!is_string($challengeId)||!preg_match('/\A[a-f0-9]{64}\z/D',$challengeId)||!is_string($code)||!preg_match('/\A[0-9]{8}\z/D',$code))return ['verified'=>false];
        $subjectId=$context['subjectId'];
        return ['verified'=>$this->store->confirm(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,'contactId'=>$contactId,
            'challengeId'=>$challengeId,'codeDigest'=>$this->digest($subjectId,$contactId,$challengeId,$code),'channels'=>$this->enabledChannels])];
    }
}
