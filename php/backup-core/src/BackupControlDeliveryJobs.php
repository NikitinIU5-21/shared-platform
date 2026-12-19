<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

/** Draft collection validator; parent catalog linkage is checked by the future codec. */
final class BackupControlDeliveryJobs
{
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function integer(mixed $v,int $min=0):bool{return is_int($v)&&$v>=$min&&$v<=9007199254740991;}
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup control delivery jobs');}
    public static function normalize(mixed $rows):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)>100000)self::invalid();
        $out=[];$seen=[];
        foreach($rows as $r){
            if(!is_array($r)||array_diff(array_keys($r),['backupId','manifestId','state','attempts','totalAttempts','nextAttemptAt'])
                ||!self::hex($r['backupId']??null)||isset($seen[$r['backupId']])
                ||!self::hex($r['manifestId']??null)
                ||!in_array($r['state']??null,['pending','leased','completed','blocked'],true)
                ||!self::integer($r['attempts']??null)||!self::integer($r['nextAttemptAt']??null,1))self::invalid();
            $total=$r['totalAttempts']??$r['attempts'];
            if(!self::integer($total,$r['attempts']))self::invalid();
            $seen[$r['backupId']]=true;
            $out[]=[$r['backupId'],$r['manifestId'],$r['state']==='leased'?'pending':$r['state'],$r['attempts'],$total,$r['nextAttemptAt']];
        }
        usort($out,fn($a,$b)=>strcmp($a[0],$b[0]));
        return $out;
    }
}
