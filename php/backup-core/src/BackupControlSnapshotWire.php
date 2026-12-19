<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;
final class BackupControlSnapshotWire
{
    public const MAX_PLAINTEXT_BYTES=8388608;
    public static function encode(array $v):string{
        $json=json_encode(self::normalize($v),JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
        if(strlen($json)>self::MAX_PLAINTEXT_BYTES)throw new \InvalidArgumentException('Snapshot plaintext too large');
        return $json;
    }
    private static function record(mixed $row,array $keys):array{
        if(!is_array($row)||!array_is_list($row)||count($row)!==count($keys))throw new \InvalidArgumentException('Invalid snapshot wire record');
        return array_combine($keys,$row);
    }
    public static function decode(string $json):array{
        if(strlen($json)>self::MAX_PLAINTEXT_BYTES)throw new \InvalidArgumentException('Snapshot plaintext too large');
        $wire=json_decode($json,false,32,JSON_THROW_ON_ERROR);
        $v=self::record($wire,['formatVersion','schemaVersion','applicationId','environment','snapshotId','generation','previousDigest','createdAt','catalog','deliveryJobs','passportJobs','schedule','retention','drills','holds','audit']);
        $collections=[
            'catalog'=>['backupId','state','manifestId','targets','createdAt','updatedAt'],
            'deliveryJobs'=>['backupId','manifestId','state','attempts','totalAttempts','nextAttemptAt'],
            'passportJobs'=>['backupId','manifestId','passportDigest','targets','verifiedTargets','state','attempts','totalAttempts','nextAttemptAt'],
            'retention'=>['backupId','manifestId','targets','startedAt','finishedAt'],
            'drills'=>['backupId','drillId','manifestId','policyId','requiredChecks','state','startedAt','finishedAt'],
            'holds'=>['backupId','holdId','reasonCode','createdAt','active'],
            'audit'=>['eventId','eventType','occurredAt','actorRef']
        ];
        foreach($collections as $key=>$fields){
            if(!is_array($v[$key])||!array_is_list($v[$key])||count($v[$key])>100000)throw new \InvalidArgumentException('Invalid snapshot wire collection');
            $v[$key]=array_map(fn($row)=>self::record($row,$fields),$v[$key]);
        }
        if($v['schedule']!==null)$v['schedule']=self::record($v['schedule'],['revision','profileId','enabled','intervalSeconds','nextRunAt']);
        if(self::encode($v)!==$json)throw new \InvalidArgumentException('Noncanonical snapshot plaintext');
        return $v;
    }
    public static function normalize(array $v):array{
        $fields=['formatVersion','schemaVersion','applicationId','environment','snapshotId','generation','previousDigest','createdAt','catalog','deliveryJobs','passportJobs','schedule','retention','drills','holds','audit'];
        if(array_diff(array_keys($v),$fields))throw new \InvalidArgumentException('Unknown snapshot field');
        foreach(array_slice($fields,8) as $key)if(!array_key_exists($key,$v))throw new \InvalidArgumentException('Missing snapshot collection');
        $header=BackupControlSnapshotHeader::normalize($v);
        $catalog=BackupControlCatalog::normalize($v['catalog']);
        $delivery=BackupControlDeliveryJobs::normalize($v['deliveryJobs']);
        $passport=BackupControlPassportJobs::normalize($v['passportJobs']);
        $schedule=BackupControlSchedule::normalize($v['schedule']);
        $retention=BackupControlRetention::normalize($v['retention']);
        $drills=BackupControlDrills::normalize($v['drills']);
        $holds=BackupControlHolds::normalize($v['holds']);
        $audit=BackupControlAudit::normalize($v['audit']);
        $parents=[];
        foreach($catalog as $row)$parents[$row[0]]=$row;
        foreach([[$delivery,1],[$passport,1],[$retention,1],[$drills,2],[$holds,null]] as [$rows,$manifestIndex]){
            foreach($rows as $row){
                $parent=$parents[$row[0]]??null;
                if($parent===null||$parent[1]==='reserved'||($manifestIndex!==null&&$parent[2]!==$row[$manifestIndex]))
                    throw new \InvalidArgumentException('Invalid snapshot catalog reference');
            }
        }
        return array_merge($header,[$catalog,$delivery,$passport,$schedule,$retention,$drills,$holds,$audit]);
    }
}
