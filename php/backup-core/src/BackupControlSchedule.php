<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlSchedule
{
    private static function integer(mixed $v,int $min=1,int $max=9007199254740991):bool{return is_int($v)&&$v>=$min&&$v<=$max;}
    public static function normalize(mixed $v):?array{
        if($v===null)return null;
        if(!is_array($v)||array_diff(array_keys($v),['revision','profileId','enabled','intervalSeconds','nextRunAt'])
            ||!self::integer($v['revision']??null)
            ||!is_string($v['profileId']??null)||preg_match('/\A[a-f0-9]{64}\z/D',$v['profileId'])!==1
            ||!is_bool($v['enabled']??null)
            ||!self::integer($v['intervalSeconds']??null,300,2592000)
            ||!self::integer($v['nextRunAt']??null))
            throw new \InvalidArgumentException('Invalid backup control schedule');
        return [$v['revision'],$v['profileId'],$v['enabled'],$v['intervalSeconds'],$v['nextRunAt']];
    }
}
