<?php
declare(strict_types=1);
namespace SharedPlatform\Notification;
final class NotificationPreferences
{
    public const KEYS=['channel:email','channel:phone','channel:telegram','channel:max','channel:webpush','kind:reminder','kind:system'];
    public function __construct(private NotificationPreferenceStore $store,private string $applicationId,private string $lookupKey,private bool $defaultEnabled=false)
    {
        if(!self::validId($applicationId)||strlen($lookupKey)!==32)throw new \InvalidArgumentException('Invalid notification preferences configuration');
    }
    public static function validId(mixed $v):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;}
    public static function validDigest(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private function owner(string $ownerId):string
    {
        if(!self::validId($ownerId))throw new \InvalidArgumentException('Invalid preference owner');
        return hash_hmac('sha256',implode("\0",['notification-owner-v1',$this->applicationId,$ownerId]),$this->lookupKey);
    }
    private function ownerTag():string{return hash_hmac('sha256',"notification-owner-key-v1\0".$this->applicationId,$this->lookupKey);}
    private function read(string $digest):array
    {
        $raw=$this->store->read($this->applicationId,$digest,$this->ownerTag());$out=[];
        foreach(self::KEYS as $k){
            if(array_key_exists($k,$raw)&&!is_bool($raw[$k]))throw new \UnexpectedValueException('Invalid stored preference');
            $out[$k]=$raw[$k]??$this->defaultEnabled;
        }
        return $out;
    }
    public function get(string $ownerId):array{return $this->read($this->owner($ownerId));}
    public function set(string $ownerId,string $key,mixed $enabled):void
    {
        if(!in_array($key,self::KEYS,true)||!is_bool($enabled))throw new \InvalidArgumentException('Invalid notification preference');
        $this->store->write($this->applicationId,$this->owner($ownerId),$key,$enabled,$this->ownerTag());
    }
    public function allows(array $job):bool
    {
        if(($job['applicationId']??null)!==$this->applicationId)return false;
        $channel='channel:'.($job['message']['channel']??'');$kind=$job['message']['kind']??'';
        if(!in_array($channel,self::KEYS,true))return false;
        if($kind==='password_changed')return true;
        if(!self::validDigest($job['ownerDigest']??null)||!in_array('kind:'.$kind,self::KEYS,true))return false;
        $v=$this->read($job['ownerDigest']);return $v[$channel]&&$v['kind:'.$kind];
    }
}
