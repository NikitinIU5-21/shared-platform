<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

/** Cipher callbacks must authenticate all context fields and use a dedicated key purpose. */
final class BackupControlSnapshotCodec
{
    private const MAX_CIPHERTEXT_BYTES=8392704;
    public function __construct(private readonly \Closure $encrypt,private readonly \Closure $decrypt){}
    private static function context(array $s):array{
        return ['applicationId'=>$s['applicationId'],'environment'=>$s['environment'],'snapshotId'=>$s['snapshotId'],'generation'=>$s['generation'],'purpose'=>'backup-control-catalog-v1'];
    }
    private static function checkCiphertext(mixed $bytes):void{
        if(!is_string($bytes)||strlen($bytes)<35||strlen($bytes)>self::MAX_CIPHERTEXT_BYTES)
            throw new \InvalidArgumentException('Invalid snapshot ciphertext');
    }
    public function seal(array $input):array{
        $plain=BackupControlSnapshotWire::encode($input);
        try{
            $snapshot=BackupControlSnapshotWire::decode($plain);
            $bytes=($this->encrypt)(self::context($snapshot)+['bytes'=>$plain]);
            self::checkCiphertext($bytes);
            return ['bytes'=>$bytes,'snapshot'=>$snapshot,'digest'=>hash('sha256',$bytes),'size'=>strlen($bytes)];
        }finally{
            if(function_exists('sodium_memzero'))sodium_memzero($plain);
            else unset($plain);
        }
    }
}
