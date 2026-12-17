<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
use SharedPlatform\Security\KeyProvider;

final class BackupChunkCodec
{
    public const MAX_PLAINTEXT_BYTES=4194143;
    private const MAGIC='SBK1';
    public function __construct(private KeyProvider $keys){}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function context(array $c):array{
        if(!self::id($c['applicationId']??null,256)||!self::id($c['environment']??null,128)||!self::hex($c['backupId']??null)||!self::hex($c['streamId']??null)||!is_int($c['index']??null)||$c['index']<0||$c['index']>4294967295)throw new \InvalidArgumentException('Invalid backup chunk context');
        return [$c['applicationId'],$c['environment'],$c['backupId'],$c['streamId'],$c['index']];
    }
    private static function aad(array $c,string $keyId,int $size):string{
        return json_encode(['shared-platform-backup-chunk',1,...$c,$keyId,$size],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
    }
    public function encrypt(array $input,string $bytes):string{
        $c=self::context($input);$size=strlen($bytes);
        if($size<1||$size>self::MAX_PLAINTEXT_BYTES)throw new \InvalidArgumentException('Invalid backup plaintext size');
        try{
            ['keyId'=>$keyId,'key'=>$key]=$this->keys->activeKey();
            if(!self::id($keyId,128)||strlen($key)!==32)throw new \RuntimeException('Invalid backup key');
            $iv=random_bytes(12);$tag='';
            $data=openssl_encrypt($bytes,'aes-256-gcm',$key,OPENSSL_RAW_DATA,$iv,$tag,self::aad($c,$keyId,$size),16);
            if($data===false||strlen($tag)!==16||strlen($data)!==$size)throw new \RuntimeException('Backup encryption failed');
            return self::MAGIC.chr(strlen($keyId)).$keyId.$iv.$tag.$data;
        }catch(\Throwable){throw new \RuntimeException('Backup encryption failed');}
        finally{unset($key);}
    }
    public function decrypt(array $input,string $bytes):string{
        $c=self::context($input);$length=strlen($bytes);
        if($length<35||$length>BackupStorageRouter::MAX_CHUNK_BYTES||substr($bytes,0,4)!==self::MAGIC)throw new \InvalidArgumentException('Invalid encrypted backup chunk');
        $n=ord($bytes[4]);$offset=5+$n;$size=$length-$offset-28;
        if($n<1||$n>128||$size<1||$size>self::MAX_PLAINTEXT_BYTES)throw new \InvalidArgumentException('Invalid encrypted backup chunk');
        $keyId=substr($bytes,5,$n);
        if(!self::id($keyId,128)||(array_key_exists('expectedKeyId',$input)&&$input['expectedKeyId']!==$keyId))throw new \InvalidArgumentException('Invalid encrypted backup chunk');
        try{
            $key=$this->keys->getKey($keyId);
            $plain=openssl_decrypt(substr($bytes,$offset+28),'aes-256-gcm',$key,OPENSSL_RAW_DATA,substr($bytes,$offset,12),substr($bytes,$offset+12,16),self::aad($c,$keyId,$size));
            if($plain===false||strlen($plain)!==$size)throw new \RuntimeException('Backup authentication failed');
            return $plain;
        }catch(\Throwable){throw new \RuntimeException('Backup authentication failed');}
        finally{unset($key);}
    }
}
