<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlHolds
{
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup control holds');}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public static function normalize(mixed $rows):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)>100000)self::invalid();
        $out=[];$seen=[];
        foreach($rows as $r){
            if(!is_array($r)||array_diff(array_keys($r),['backupId','holdId','reasonCode','createdAt','active'])
                ||!self::hex($r['backupId']??null)||!self::hex($r['holdId']??null)||isset($seen[$r['holdId']])
                ||!is_string($r['reasonCode']??null)||preg_match('/\A[\x21-\x7e]{1,96}\z/D',$r['reasonCode'])!==1
                ||!is_int($r['createdAt']??null)||$r['createdAt']<1||$r['createdAt']>9007199254740991
                ||!is_bool($r['active']??null))self::invalid();
            $seen[$r['holdId']]=true;
            $out[]=[$r['backupId'],$r['holdId'],$r['reasonCode'],$r['createdAt'],$r['active']];
        }
        usort($out,fn($a,$b)=>strcmp($a[1],$b[1]));
        return $out;
    }
}
