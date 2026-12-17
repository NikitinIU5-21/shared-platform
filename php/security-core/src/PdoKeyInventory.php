<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

// Read-only metadata inventory; not authenticated retirement evidence.
final class PdoKeyInventory
{
    private const SOURCES=[['profiles','shared_auth_profiles','profile_envelope'],['contacts','shared_auth_contacts','contact_envelope'],['notificationJobs','shared_notification_jobs','payload_envelope']];
    public function __construct(private \PDO $pdo,private \Closure $authorize){
        if($pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql'||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected MySQL native PDO');
    }
    public function inspect(string $applicationId,string $keyId,mixed $actor=null):array{
        foreach([[$applicationId,256],[$keyId,128]] as [$id,$max]){
            if(preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$id)!==1)throw new \InvalidArgumentException('Invalid inventory scope');
        }
        if(($this->authorize)(compact('applicationId','keyId'),$actor)!==true)throw new \RuntimeException('Key inventory denied');
        $parts=[];$args=[];
        foreach(self::SOURCES as [$source,$table,$col]){
            $id="JSON_UNQUOTE(JSON_EXTRACT($col,'$.keyId'))";
            $known="JSON_TYPE(JSON_EXTRACT($col,'$.keyId'))='STRING' AND CHAR_LENGTH($id) BETWEEN 1 AND 128 AND NOT REGEXP_LIKE($id,'[^!-~]','c')";
            $parts[]="SELECT '$source' AS source,COUNT(*) AS total,COUNT(CASE WHEN ($known) IS TRUE AND CAST($id AS BINARY)=CAST(? AS BINARY) THEN 1 END) AS matches,COUNT(CASE WHEN ($known) IS NOT TRUE THEN 1 END) AS unknown FROM $table WHERE application_id=?";
            array_push($args,$keyId,$applicationId);
        }
        $stmt=$this->pdo->prepare(implode(' UNION ALL ',$parts));$stmt->execute($args);
        $rows=$stmt->fetchAll(\PDO::FETCH_ASSOC);$counts=[];
        foreach(self::SOURCES as [$source]){
            $found=array_values(array_filter($rows,fn($row)=>$row['source']===$source));
            if(count($found)!==1)throw new \RuntimeException('Invalid inventory result');
            $row=$found[0];$count=['source'=>$source];
            foreach(['total','matches','unknown'] as $k){
                $v=$row[$k];if((!is_string($v)&&!is_int($v))||!preg_match('/\A(?:0|[1-9][0-9]*)\z/D',(string)$v))throw new \RuntimeException('Invalid inventory count');
                $count[$k]=(string)$v;
            }
            $counts[]=$count;
        }
        return ['coverage'=>'partial','authenticated'=>false,'counts'=>$counts];
    }
}
