<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class PdoAuthenticatedServiceInventory
{
    private string $driver;
    private const SOURCES=[
        ['notificationJobs','shared_notification_jobs r','r.payload_envelope',"'notification-queue' AS owner_id,r.job_id AS record_id",'r.job_id','queue'],
        ['telegramBindings','shared_telegram_bindings r','r.chat_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','telegram'],
        ['telegramAttempts','shared_telegram_attempts r','r.chat_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','telegram'],
        ['maxBindings','shared_max_bindings r','r.user_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','max'],
        ['maxAttempts','shared_max_attempts r','r.user_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','max'],
        ['exportArchives','shared_export_archives r','r.envelope','r.subject_id AS owner_id,r.archive_id AS record_id','r.archive_id','archive'],
        ['streamSeals','shared_stream_exports r','r.seal','r.subject_id AS owner_id,r.archive_id AS record_id','r.archive_id','seal'],
        ['streamChunks','shared_stream_export_chunks r LEFT JOIN shared_stream_exports p ON p.application_id=r.application_id AND p.archive_id=r.archive_id','r.envelope','p.subject_id AS owner_id,r.archive_id AS record_id,r.chunk_index','r.archive_id,r.chunk_index','chunk']
    ];
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function context(string $applicationId,array $row,string $kind):array{
        $ownerId=$row['owner_id']??null;$record=$row['record_id']??null;
        if(!self::id($ownerId,256)||!is_string($record)||!preg_match('/\A[a-f0-9]{64}\z/D',$record))throw new \RuntimeException('Invalid inventory context');
        $objectId=$record;
        if(in_array($kind,['telegram','max'],true)){
            $bot=$row['bot_id']??null;
            if(!is_string($bot)||!preg_match('/\A[1-9][0-9]{0,15}\z/D',$bot))throw new \RuntimeException('Invalid bot ID');
            $objectId=$kind.':'.$bot.':'.$record;
        }elseif($kind==='archive')$objectId='export:'.$record;
        elseif($kind==='seal')$objectId='stream-export:'.$record.':seal';
        elseif($kind==='chunk'){
            $index=$row['chunk_index']??null;
            if((!is_int($index)&&!is_string($index))||!preg_match('/\A(?:0|[1-9][0-9]{0,2})\z/D',(string)$index)||(int)$index>255)throw new \RuntimeException('Invalid chunk index');
            $objectId='stream-export:'.$record.':chunk:'.$index;
        }
        return compact('applicationId','ownerId','objectId');
    }
    public function __construct(private \PDO $pdo,private KeyProvider $keys,private \Closure $authorize,private \Closure $canMaintain){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    public function inspect(string $applicationId,string $keyId,mixed $actor=null,int $limit=20):array{
        if(!self::id($applicationId,256)||!self::id($keyId,128)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid inventory scope');
        $scope=compact('applicationId','keyId','actor')+['action'=>'authenticated_service_inventory'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Authenticated inventory denied');};
        $gate();$counts=[];
        foreach(self::SOURCES as [$source,$table,$col,$fields,$order,$kind]){
            $expr=$this->driver==='pgsql'?"octet_length({$col}::text)":"OCTET_LENGTH(CAST($col AS CHAR))";
            $s=$this->pdo->prepare("SELECT $fields,CASE WHEN $expr<=14000000 THEN $col ELSE NULL END AS envelope FROM $table WHERE r.application_id=? ORDER BY $order LIMIT 1 OFFSET ?");
            $count=['source'=>$source,'total'=>0,'verified'=>0,'matches'=>0,'unknown'=>0];
            for($offset=0;$offset<=$limit;$offset++){
                $gate();$s->bindValue(1,$applicationId,\PDO::PARAM_STR);$s->bindValue(2,$offset,\PDO::PARAM_INT);$s->execute();$row=$s->fetch(\PDO::FETCH_ASSOC);$s->closeCursor();
                if($row===false)break;
                if($offset===$limit)return ['coverage'=>'partial','complete'=>false,'reason'=>'limit_exceeded','retirementAuthorized'=>false];
                $count['total']++;
                try{
                    $ctx=self::context($applicationId,$row,$kind);$e=json_decode($row['envelope']??'',true,16,JSON_THROW_ON_ERROR);
                    if(!is_array($e)||!self::id($e['keyId']??null,128))throw new \RuntimeException('Invalid envelope');
                    $key=$this->keys->getKey($e['keyId']);$plain=Envelope::decrypt($e,$key,$e['keyId'],$ctx);
                    $count['verified']++;if($e['keyId']===$keyId)$count['matches']++;
                }catch(\Throwable){$count['unknown']++;}
                finally{unset($key,$plain);}
            }
            $counts[]=$count;
        }
        $gate();return ['coverage'=>'partial','complete'=>!array_filter($counts,fn($c)=>$c['unknown']!==0),'counts'=>$counts,'retirementAuthorized'=>false];
    }
}
