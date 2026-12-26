<?php
declare(strict_types=1);
namespace SharedPlatform\Auth;

use SharedPlatform\Security\Envelope;

final class ProfileService
{
    private ?array $transition=null;
    private array $allowed;
    private array $required;
    private \Closure $keyResolver;
    private const FIELDS=['firstName','lastName','middleName','birthDate'];
    private const CHANNELS=['email','phone','telegram','max'];

    public function __construct(private ProfileStore $store,private string $applicationId,
        private string $activeKeyId,callable $keyResolver,private string $lookupKey,
        array $allowedFields=['firstName','lastName','middleName','birthDate'],array $requiredFields=[],private ?string $lookupTargetKey=null)
    {
        if(!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)||
            !preg_match('/\A[\x21-\x7e]{1,128}\z/D',$activeKeyId)||strlen($lookupKey)<32)
            throw new \InvalidArgumentException('Invalid profile configuration');
        if($lookupTargetKey!==null){
            if(strlen($lookupTargetKey)<32||!is_callable([$store,'findContactTransition']))throw new \InvalidArgumentException('Invalid contact lookup transition');
            $marker="contact-lookup-staging-v1\0".$applicationId;
            $this->transition=['sourceTag'=>hash_hmac('sha256',$marker,$lookupKey),'targetTag'=>hash_hmac('sha256',$marker,$lookupTargetKey)];
            if(hash_equals($this->transition['sourceTag'],$this->transition['targetTag']))throw new \InvalidArgumentException('Lookup keys must differ');
        }
        foreach($allowedFields as $f)if(!in_array($f,self::FIELDS,true))throw new \InvalidArgumentException('Unknown profile field');
        foreach($requiredFields as $f)if(!in_array($f,$allowedFields,true))throw new \InvalidArgumentException('Invalid required profile field');
        $this->allowed=array_values(array_unique($allowedFields));$this->required=array_values(array_unique($requiredFields));
        $this->keyResolver=\Closure::fromCallable($keyResolver);
    }
    private static function id(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    private function key(string $keyId):string
    {
        $key=($this->keyResolver)($keyId);
        if(!is_string($key)||strlen($key)!==32)throw new \InvalidArgumentException('Invalid encryption key');
        return $key;
    }
    private function seal(array $value,string $owner,string $object):array
    {
        return Envelope::encrypt(json_encode($value,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE),$this->key($this->activeKeyId),
            $this->activeKeyId,['applicationId'=>$this->applicationId,'ownerId'=>$owner,'objectId'=>$object]);
    }
    private function open(array $envelope,string $owner,string $object):array
    {
        $keyId=$envelope['keyId']??null;if(!is_string($keyId))throw new \UnexpectedValueException('Invalid envelope');
        $json=Envelope::decrypt($envelope,$this->key($keyId),$keyId,
            ['applicationId'=>$this->applicationId,'ownerId'=>$owner,'objectId'=>$object]);
        $value=json_decode($json,true,16,JSON_THROW_ON_ERROR);
        if(!is_array($value))throw new \UnexpectedValueException('Invalid profile payload');
        return $value;
    }
    private function validateProfile(array $input):array
    {
        $out=[];
        foreach($input as $k=>$v){
            if(!in_array($k,$this->allowed,true))throw new \InvalidArgumentException('Profile field not enabled');
            if($v===null||$v===''){$out[$k]=null;continue;}
            if($k==='birthDate'){
                if(!is_string($v)||!preg_match('/\A\d{4}-\d{2}-\d{2}\z/D',$v))throw new \InvalidArgumentException('Invalid birth date');
                $d=\DateTimeImmutable::createFromFormat('!Y-m-d',$v);
                if(!$d||$d->format('Y-m-d')!==$v||$d>new \DateTimeImmutable('today',new \DateTimeZone('UTC')))throw new \InvalidArgumentException('Invalid birth date');
                $out[$k]=$v;continue;
            }
            if(!is_string($v)||strlen($v)>200||!preg_match('//u',$v)||preg_match('/[\x00-\x1f\x7f]/',$v))throw new \InvalidArgumentException('Invalid profile field');
            $v=trim($v);
            if(preg_match_all('/./us',$v)>100)throw new \InvalidArgumentException('Invalid profile field');
            $out[$k]=$v===''?null:$v;
        }
        foreach($this->required as $k)if(empty($out[$k]))throw new \InvalidArgumentException('Required profile field missing');
        return $out;
    }
    private function normalizeContact(string $channel,string $value):string
    {
        if(!in_array($channel,self::CHANNELS,true)||strlen($value)>256||!preg_match('//u',$value)||preg_match('/[\x00-\x1f\x7f]/',$value))
            throw new \InvalidArgumentException('Invalid contact');
        $v=trim($value);if($v==='')throw new \InvalidArgumentException('Invalid contact');
        if($channel==='email'){
            if(strlen($v)>254||!filter_var($v,FILTER_VALIDATE_EMAIL))throw new \InvalidArgumentException('Invalid email');
            return strtolower($v);
        }
        if($channel==='phone'){
            $v=preg_replace('/[ ()-]/','',$v);
            if(!preg_match('/\A\+[1-9][0-9]{7,14}\z/D',$v))throw new \InvalidArgumentException('Phone must use E.164 format');
            return $v;
        }
        if(!preg_match('/\A[A-Za-z0-9_.@+-]{2,256}\z/D',$v))throw new \InvalidArgumentException('Invalid messenger identifier');
        return strtolower($v);
    }
    private function digest(string $channel,string $value):string
    {
        return hash_hmac('sha256',$this->applicationId."\0".$channel."\0".$value,$this->lookupKey);
    }
    private function pair(string $channel,string $value):array
    {
        $p=['lookupDigest'=>$this->digest($channel,$value)];
        return $this->transition===null?$p:$p+$this->transition+['targetDigest'=>hash_hmac('sha256',$this->applicationId."\0".$channel."\0".$value,$this->lookupTargetKey)];
    }
    private function find(string $channel,string $value,bool $verifiedOnly):?array
    {
        $p=$this->pair($channel,$value);
        return $this->transition===null?$this->store->findContact($this->applicationId,$channel,$p['lookupDigest'],$verifiedOnly,hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey)):$this->store->findContactTransition($p+['applicationId'=>$this->applicationId,'channel'=>$channel,'verifiedOnly'=>$verifiedOnly]);
    }
    public function getProfile(string $subjectId):array
    {
        if(!self::id($subjectId))throw new \InvalidArgumentException('Invalid account ID');
        $r=$this->store->getProfile($this->applicationId,$subjectId);
        return $r?$this->validateProfile($this->open($r['envelope'],$subjectId,'profile')):[];
    }
    public function saveProfile(string $subjectId,array $patch):bool
    {
        if(!self::id($subjectId))throw new \InvalidArgumentException('Invalid account ID');
        $next=$this->validateProfile(array_replace($this->getProfile($subjectId),$patch));
        return $this->store->putProfile(['applicationId'=>$this->applicationId,'subjectId'=>$subjectId,
            'schemaVersion'=>1,'envelope'=>$this->seal($next,$subjectId,'profile'),'updatedAt'=>time()]);
    }
    public function setContact(string $subjectId,string $channel,string $value,bool $primary=false):?string
    {
        if(!self::id($subjectId))throw new \InvalidArgumentException('Invalid account ID');
        $normalized=$this->normalizeContact($channel,$value);$p=$this->pair($channel,$normalized);$digest=$p['lookupDigest'];
        $existing=$this->find($channel,$normalized,false);
        if($existing!==null&&$existing['subjectId']!==$subjectId)return null;
        $contactId=$existing['contactId']??self::uuid();$now=time();
        $envelope=$this->seal(['value'=>$normalized],$subjectId,$contactId);
        $ok=$this->store->putContact(['applicationId'=>$this->applicationId,'contactId'=>$contactId,'subjectId'=>$subjectId,
            'channel'=>$channel,'lookupDigest'=>$digest,'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey),'envelope'=>$envelope,'isPrimary'=>$primary,
            'verifiedAt'=>$existing['verifiedAt']??null,'createdAt'=>$existing['createdAt']??$now,'updatedAt'=>$now]+($this->transition===null?[]:['lookupTransition'=>$p]));
        return $ok?$contactId:null;
    }
    public function listContacts(string $subjectId):array
    {
        $rows=$this->store->listContacts($this->applicationId,$subjectId);
        return array_map(function(array $r)use($subjectId):array{
            return ['contactId'=>$r['contactId'],'channel'=>$r['channel'],
                'value'=>$this->open($r['envelope'],$subjectId,$r['contactId'])['value'],
                'isPrimary'=>$r['isPrimary'],'verifiedAt'=>$r['verifiedAt']];
        },$rows);
    }
    public function setPendingContact(string $subjectId,string $channel,string $value,bool $primary=false):?string
    {
        if(!self::id($subjectId))throw new \InvalidArgumentException('Invalid account ID');
        if(!$this->store instanceof PdoAccountStore)throw new \LogicException('Pending contacts require the PDO account store');
        $normalized=$this->normalizeContact($channel,$value);$p=$this->pair($channel,$normalized);$digest=$p['lookupDigest'];
        $tag=hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey);
        $existing=$this->store->findPendingContact($this->applicationId,$channel,$digest,$tag);
        if($existing!==null&&$existing['subjectId']!==$subjectId)return null;
        $contactId=$existing['contactId']??self::uuid();$now=time();
        $ok=$this->store->putPendingContact(['applicationId'=>$this->applicationId,'contactId'=>$contactId,'subjectId'=>$subjectId,
            'channel'=>$channel,'lookupDigest'=>$digest,'lookupKeyTag'=>$tag,
            'envelope'=>$this->seal(['value'=>$normalized],$subjectId,$contactId),'isPrimary'=>$primary,
            'verifiedAt'=>null,'createdAt'=>$existing['createdAt']??$now,'updatedAt'=>$now]+($this->transition===null?[]:['lookupTransition'=>$p]));
        return $ok?$contactId:null;
    }
    /** Return an unverified contact claim for the owning pending account only. */
    public function findPendingContact(string $channel,string $value):?array
    {
        if(!$this->store instanceof PdoAccountStore)throw new \LogicException('Pending contacts require the PDO account store');
        $normalized=$this->normalizeContact($channel,$value);
        $tag=hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey);
        $r=$this->store->findPendingContact($this->applicationId,$channel,$this->pair($channel,$normalized)['lookupDigest'],$tag);
        if($r===null||($r['verifiedAt']??null)!==null||($r['channel']??null)!==$channel)return null;
        $payload=$this->open($r['envelope'],$r['subjectId'],$r['contactId']);
        if(($payload['value']??null)!==$normalized)return null;
        return ['subjectId'=>$r['subjectId'],'contactId'=>$r['contactId'],'channel'=>$channel,'value'=>$payload['value']];
    }
    public function getVerifiedContact(string $channel,string $value):?array
    {
        $normalized=$this->normalizeContact($channel,$value);
        $r=$this->find($channel,$normalized,true);
        if($r===null||($r['verifiedAt']??null)===null||($r['channel']??null)!==$channel)return null;
        $payload=$this->open($r['envelope'],$r['subjectId'],$r['contactId']);
        if(($payload['value']??null)!==$normalized)return null;
        return ['subjectId'=>$r['subjectId'],'contactId'=>$r['contactId'],'channel'=>$channel,'value'=>$payload['value']];
    }
    /** Internal recovery snapshot; never expose lookup digests to clients. */
    public function recoveryContext(array $verified):array
    {
        if(!$this->store instanceof PdoAccountStore)return [];
        if($this->transition!==null)throw new \InvalidArgumentException('Recovery unavailable during lookup transition');
        return ['contact'=>['contactId'=>$verified['contactId'],'channel'=>$verified['channel'],
            'lookupDigest'=>$this->digest($verified['channel'],$verified['value']),
            'lookupKeyTag'=>hash_hmac('sha256',"contact-lookup-staging-v1\0".$this->applicationId,$this->lookupKey)]];
    }
    public function findVerifiedContact(string $channel,string $value):?array
    {
        $r=$this->getVerifiedContact($channel,$value);
        return $r?['subjectId'=>$r['subjectId'],'contactId'=>$r['contactId']]:null;
    }
    public function markContactVerified(string $subjectId,string $contactId,array $trustedContext):bool
    {
        if(!self::id($subjectId)||!self::id($contactId)||($trustedContext['verificationAuthorized']??null)!==true)return false;
        return $this->store->markContactVerified($this->applicationId,$subjectId,$contactId,time());
    }
    public function deleteContact(string $subjectId,string $contactId):bool
    {
        return $this->store->deleteContact($this->applicationId,$subjectId,$contactId);
    }
    private static function uuid():string
    {
        $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);
        $h=bin2hex($b);return substr($h,0,8).'-'.substr($h,8,4).'-'.substr($h,12,4).'-'.substr($h,16,4).'-'.substr($h,20);
    }
}
