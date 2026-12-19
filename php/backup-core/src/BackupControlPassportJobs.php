<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlPassportJobs
{
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup control passport jobs');}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function integer(mixed $v,int $min=0):bool{return is_int($v)&&$v>=$min&&$v<=9007199254740991;}
    private static function targets(mixed $v,bool $empty=false):array{
        if(!is_array($v)||!array_is_list($v)||count($v)>32||(!$empty&&count($v)===0))self::invalid();
        foreach($v as $t)if(!is_string($t)||preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$t)!==1)self::invalid();
        if(count(array_unique($v,SORT_STRING))!==count($v))self::invalid();
        return $v;
    }
    public static function normalize(mixed $rows):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)>100000)self::invalid();
        $out=[];$seen=[];
        foreach($rows as $r){
            if(!is_array($r)||array_diff(array_keys($r),['backupId','manifestId','passportDigest','targets','verifiedTargets','state','attempts','totalAttempts','nextAttemptAt'])
                ||!self::hex($r['backupId']??null)||isset($seen[$r['backupId']])||!self::hex($r['manifestId']??null)||!self::hex($r['passportDigest']??null)
                ||!in_array($r['state']??null,['pending','leased','completed','blocked'],true)
                ||!self::integer($r['attempts']??null)||!self::integer($r['nextAttemptAt']??null,1))self::invalid();
            $total=$r['totalAttempts']??$r['attempts'];
            if(!self::integer($total,$r['attempts']))self::invalid();
            $targets=self::targets($r['targets']??null);
            $verified=self::targets($r['verifiedTargets']??null,true);
            if($verified!==array_slice($targets,0,count($verified))||(($r['state']==='completed')!==(count($verified)===count($targets))))self::invalid();
            $seen[$r['backupId']]=true;
            $out[]=[$r['backupId'],$r['manifestId'],$r['passportDigest'],$targets,$verified,$r['state']==='leased'?'pending':$r['state'],$r['attempts'],$total,$r['nextAttemptAt']];
        }
        usort($out,fn($a,$b)=>strcmp($a[0],$b[0]));
        return $out;
    }
}
