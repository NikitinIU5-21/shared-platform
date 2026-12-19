<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlAudit
{
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup control audit');}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    public static function normalize(mixed $rows):array{
        if(!is_array($rows)||!array_is_list($rows)||count($rows)>100000)self::invalid();
        $out=[];$seen=[];
        foreach($rows as $r){
            if(!is_array($r)||array_diff(array_keys($r),['eventId','eventType','occurredAt','actorRef'])
                ||!self::hex($r['eventId']??null)||isset($seen[$r['eventId']])
                ||!is_string($r['eventType']??null)||preg_match('/\A[\x21-\x7e]{1,96}\z/D',$r['eventType'])!==1
                ||!is_int($r['occurredAt']??null)||$r['occurredAt']<1||$r['occurredAt']>9007199254740991
                ||!array_key_exists('actorRef',$r)||($r['actorRef']!==null&&!self::hex($r['actorRef'])))self::invalid();
            $seen[$r['eventId']]=true;
            $out[]=[$r['eventId'],$r['eventType'],$r['occurredAt'],$r['actorRef']];
        }
        usort($out,fn($a,$b)=>strcmp($a[0],$b[0]));
        return $out;
    }
}
