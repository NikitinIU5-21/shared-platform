<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlKeyEnvelope
{
    private const MAX=8388608;
    public function __construct(private readonly BackupControlKeyProvider $provider){}
    private static function aad(array $c,string $header):string{
        return $header.json_encode([$c['applicationId'],$c['environment'],$c['snapshotId'],$c['generation'],$c['purpose']],JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
    }
    public function encrypt(array $c,string $bytes):string{
        if(strlen($bytes)<1||strlen($bytes)>self::MAX)throw new \InvalidArgumentException('Invalid plaintext size');
        $k=$this->provider->active($c);
        try{
            $header='BCK2'.chr(strlen($k['keyId'])).pack('J',$k['version']).$k['keyId'];
            $iv=random_bytes(12);$tag='';
            $body=openssl_encrypt($bytes,'aes-256-gcm',$k['key'],OPENSSL_RAW_DATA,$iv,$tag,self::aad($c,$header),16);
            if($body===false||strlen($tag)!==16)throw new \RuntimeException('Encryption failed');
            return $header.$iv.$tag.$body;
        }finally{if(function_exists('sodium_memzero'))sodium_memzero($k['key']);}
    }
    public function decrypt(array $c,string $bytes):string{
        $len=strlen($bytes);
        if($len<43||$len>self::MAX+105||substr($bytes,0,4)!=='BCK2')throw new \InvalidArgumentException('Invalid envelope');
        $n=ord($bytes[4]);$end=13+$n;
        if($n<1||$n>64||$len<=$end+28||$len-$end-28>self::MAX)throw new \InvalidArgumentException('Invalid envelope size');
        $v=unpack('Jversion',substr($bytes,5,8))['version'];$id=substr($bytes,13,$n);
        if($v<1||$v>9007199254740991||!preg_match('/\A[A-Za-z0-9_-]{1,64}\z/D',$id))throw new \InvalidArgumentException('Invalid key reference');
        $k=$this->provider->resolve($c,$id,$v);
        try{
            $plain=openssl_decrypt(substr($bytes,$end+28),'aes-256-gcm',$k['key'],OPENSSL_RAW_DATA,substr($bytes,$end,12),substr($bytes,$end+12,16),self::aad($c,substr($bytes,0,$end)));
            if($plain===false)throw new \RuntimeException('Authentication failed');
            return $plain;
        }finally{if(function_exists('sodium_memzero'))sodium_memzero($k['key']);}
    }
}
