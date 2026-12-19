<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlDrills
{
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup control drills');}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function integer(mixed $v,int $min=1):bool{return is_int($v)&&$v>=$min&&$v<=9007199254740991;}
    public static function normalize(mixed $rows):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)>100000)self::invalid();
        $out=[];$seen=[];
        foreach($rows as $r){
            if(!is_array($r)||array_diff(array_keys($r),['backupId','drillId','manifestId','policyId','requiredChecks','state','startedAt','finishedAt'])
                ||!self::hex($r['backupId']??null)||!self::hex($r['drillId']??null)||isset($seen[$r['drillId']])
                ||!self::hex($r['manifestId']??null)||!self::hex($r['policyId']??null)
                ||!in_array($r['state']??null,['running','passed','failed'],true)
                ||!self::integer($r['startedAt']??null)||!array_key_exists('finishedAt',$r)
                ||($r['finishedAt']!==null&&!self::integer($r['finishedAt'],$r['startedAt']))
                ||(($r['state']==='running')!==($r['finishedAt']===null))
                ||!is_array($r['requiredChecks']??null)||!array_is_list($r['requiredChecks'])||count($r['requiredChecks'])>64)self::invalid();
            $checks=$r['requiredChecks'];
            foreach($checks as $c)if(!is_string($c)||preg_match('/\A[\x21-\x7e]{1,96}\z/D',$c)!==1)self::invalid();
            if(count(array_unique($checks,SORT_STRING))!==count($checks))self::invalid();
            sort($checks,SORT_STRING);
            $seen[$r['drillId']]=true;
            $out[]=[$r['backupId'],$r['drillId'],$r['manifestId'],$r['policyId'],$checks,$r['state'],$r['startedAt'],$r['finishedAt']];
        }
        usort($out,fn($a,$b)=>strcmp($a[1],$b[1]));
        return $out;
    }
}
