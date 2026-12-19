<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

/** Experimental adapter matching the disposable PostgreSQL Node fixture.
 * Caller must supply a dedicated 32-byte control-recovery key.
 */
final class BackupControlAesGcm
{
    public function __construct(private readonly string $key){
        if(strlen($key)!==32)throw new \InvalidArgumentException('Invalid control recovery key');
    }
    private static function aad(array $c):string{
        if(($c['purpose']??null)!=='backup-control-catalog-v1')throw new \InvalidArgumentException('Invalid cipher purpose');
        return json_encode([$c['applicationId'],$c['environment'],$c['snapshotId'],$c['generation'],$c['purpose']],JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
    }
    public function encrypt(array $c):string{
        $iv=random_bytes(12);$tag='';
        $body=openssl_encrypt($c['bytes'],'aes-256-gcm',$this->key,OPENSSL_RAW_DATA,$iv,$tag,self::aad($c),16);
        if($body===false||strlen($tag)!==16)throw new \RuntimeException('Control encryption failed');
        return $iv.$tag.$body;
    }
    public function decrypt(array $c):string{
        $bytes=$c['bytes'];
        if(!is_string($bytes)||strlen($bytes)<35||strlen($bytes)>8392704)throw new \InvalidArgumentException('Invalid ciphertext');
        $plain=openssl_decrypt(substr($bytes,28),'aes-256-gcm',$this->key,OPENSSL_RAW_DATA,substr($bytes,0,12),substr($bytes,12,16),self::aad($c));
        if($plain===false)throw new \RuntimeException('Control authentication failed');
        return $plain;
    }
}
