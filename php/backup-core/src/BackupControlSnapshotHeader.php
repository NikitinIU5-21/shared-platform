<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

/** Draft v1 header contract; does not validate snapshot collections. */
final class BackupControlSnapshotHeader
{
    public const FORMAT_VERSION=1;
    public const MAX_SAFE_INTEGER=9007199254740991;
    private static function id(mixed $v,int $max):bool{
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;
    }
    private static function hex(mixed $v):bool{
        return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;
    }
    private static function integer(mixed $v,int $max=self::MAX_SAFE_INTEGER):bool{
        return is_int($v)&&$v>=1&&$v<=$max;
    }
    public static function normalize(array $v):array{
        if((array_key_exists('formatVersion',$v)&&$v['formatVersion']!==1)
            ||!self::integer($v['schemaVersion']??null,65535)
            ||!self::id($v['applicationId']??null,256)
            ||!self::id($v['environment']??null,128)
            ||!self::hex($v['snapshotId']??null)
            ||!self::integer($v['generation']??null)
            ||!self::integer($v['createdAt']??null)
            ||!array_key_exists('previousDigest',$v)
            ||($v['generation']===1?$v['previousDigest']!==null:!self::hex($v['previousDigest'])))
            throw new \InvalidArgumentException('Invalid backup control snapshot header');
        return [1,$v['schemaVersion'],$v['applicationId'],$v['environment'],$v['snapshotId'],$v['generation'],$v['previousDigest'],$v['createdAt']];
    }
}
