<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class KeyProvider
{
    public function __construct(private string $activeKeyId,private \Closure $resolveKey)
    {
        self::validateId($activeKeyId,128);
        $key=$this->getKey($activeKeyId);
        unset($key);
    }
    private static function validateId(string $id,int $max):void
    {
        if(preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$id)!==1)throw new \InvalidArgumentException('Invalid key ID');
    }
    public function activeKeyId():string{return $this->activeKeyId;}
    public function getKey(string $keyId):string
    {
        self::validateId($keyId,128);
        try{$key=($this->resolveKey)($keyId);}catch(\Throwable){throw new \RuntimeException('Encryption key unavailable');}
        if(!is_string($key)||strlen($key)!==32)throw new \RuntimeException('Encryption key unavailable');
        return $key;
    }
    public function activeKey():array{return ['keyId'=>$this->activeKeyId,'key'=>$this->getKey($this->activeKeyId)];}
}
