<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

// Read-only metadata inventory; not authenticated retirement evidence.
final class PdoKeyInventory
{
    private const SOURCES=[['profiles','shared_auth_profiles','profile_envelope'],['contacts','shared_auth_contacts','contact_envelope'],['notificationJobs','shared_notification_jobs','payload_envelope'],['telegramBindings','shared_telegram_bindings','chat_envelope'],['telegramAttempts','shared_telegram_attempts','chat_envelope'],['maxBindings','shared_max_bindings','user_envelope'],['maxAttempts','shared_max_attempts','user_envelope'],['exportArchives','shared_export_archives','envelope'],['streamSeals','shared_stream_exports','seal'],['streamChunks','shared_stream_export_chunks','envelope'],['mediaCurrent','shared_media_objects','key_id'],['mediaPending','shared_media_objects','rotation_target_key_id']];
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
            $media=$table==='shared_media_objects';
            $id=$media?$col:"JSON_UNQUOTE(JSON_EXTRACT($col,'$.keyId'))";
            $known=($media?'':"JSON_TYPE(JSON_EXTRACT($col,'$.keyId'))='STRING' AND ")."CHAR_LENGTH($id) BETWEEN 1 AND 128 AND NOT REGEXP_LIKE($id,'[^!-~]','c')";
            $parts[]="SELECT '$source' AS source,COUNT(*) AS total,COUNT(CASE WHEN ($known) IS TRUE AND CAST($id AS BINARY)=CAST(? AS BINARY) THEN 1 END) AS matches,COUNT(CASE WHEN ($known) IS NOT TRUE THEN 1 END) AS unknown FROM $table WHERE application_id=?".($source==='mediaPending'?' AND rotation_target_key_id IS NOT NULL':'');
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
