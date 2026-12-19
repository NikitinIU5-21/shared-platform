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
    public function open(array $input):array{
        $bytes=$input['bytes']??null;
        self::checkCiphertext($bytes);
        $digest=$input['digest']??null;
        if(!is_string($digest)||!hash_equals(hash('sha256',$bytes),$digest))
            throw new \InvalidArgumentException('Snapshot digest mismatch');
        foreach(['applicationId'=>256,'environment'=>128,'snapshotId'=>64] as $key=>$max){
            $value=$input[$key]??null;
            $pattern=$key==='snapshotId'?'/\A[a-f0-9]{64}\z/D':'/\A[\x21-\x7e]{1,'.$max.'}\z/D';
            if(!is_string($value)||preg_match($pattern,$value)!==1)throw new \InvalidArgumentException('Invalid snapshot scope');
        }
        if(!is_int($input['generation']??null)||$input['generation']<1||$input['generation']>9007199254740991)
            throw new \InvalidArgumentException('Invalid snapshot generation');
        $context=self::context($input);
        $plain=($this->decrypt)($context+['bytes'=>$bytes]);
        try{
            if(!is_string($plain))throw new \InvalidArgumentException('Invalid snapshot plaintext');
            $snapshot=BackupControlSnapshotWire::decode($plain);
            if(self::context($snapshot)!==$context)throw new \InvalidArgumentException('Snapshot scope mismatch');
            return $snapshot+['ciphertextDigest'=>$digest,'ciphertextSize'=>strlen($bytes),'restoreVerified'=>false,'eligibility'=>'unknown'];
        }finally{
            if(is_string($plain)&&function_exists('sodium_memzero'))sodium_memzero($plain);
            else unset($plain);
        }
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
