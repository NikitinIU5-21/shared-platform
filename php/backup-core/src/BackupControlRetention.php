<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlRetention
{
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup control retention');}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function integer(mixed $v,int $min=1):bool{return is_int($v)&&$v>=$min&&$v<=9007199254740991;}
    public static function normalize(mixed $rows):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)>100000)self::invalid();
        $out=[];$seen=[];
        foreach($rows as $r){
            if(!is_array($r)||array_diff(array_keys($r),['backupId','manifestId','targets','startedAt','finishedAt'])
                ||!self::hex($r['backupId']??null)||isset($seen[$r['backupId']])||!self::hex($r['manifestId']??null)
                ||!self::integer($r['startedAt']??null)||!array_key_exists('finishedAt',$r)
                ||($r['finishedAt']!==null&&!self::integer($r['finishedAt'],$r['startedAt']))
                ||!is_array($r['targets']??null)||!array_is_list($r['targets'])||count($r['targets'])<1||count($r['targets'])>32)self::invalid();
            $targets=$r['targets'];
            foreach($targets as $t)if(!is_string($t)||preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$t)!==1)self::invalid();
            if(count(array_unique($targets,SORT_STRING))!==count($targets))self::invalid();
            sort($targets,SORT_STRING);
            $seen[$r['backupId']]=true;
            $out[]=[$r['backupId'],$r['manifestId'],$targets,$r['startedAt'],$r['finishedAt']];
        }
        usort($out,fn($a,$b)=>strcmp($a[0],$b[0]));
        return $out;
    }
}
