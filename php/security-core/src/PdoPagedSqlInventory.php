<?php
declare(strict_types=1);
namespace SharedPlatform\Security;

final class PdoPagedSqlInventory
{
    private string $driver;
    private const SOURCES=[
        ['profiles','shared_auth_profiles r','r.profile_envelope',"r.subject_id AS owner_id,'profile' AS record_id",'r.subject_id','profile'],
        ['contacts','shared_auth_contacts r','r.contact_envelope','r.subject_id AS owner_id,r.contact_id AS record_id','r.contact_id','contact'],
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
        if(!self::id($ownerId,256)||($kind==='profile'?$record!=='profile':($kind==='contact'?!self::id($record,256):(!is_string($record)||!preg_match('/\A[a-f0-9]{64}\z/D',$record)))))throw new \RuntimeException('Invalid inventory context');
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
    public static function sources():array{return array_column(self::SOURCES,0);}
    private static function cursorValid(array $cursor,array $columns,string $kind):bool{
        if(!array_is_list($cursor)||count($cursor)!==count($columns))return false;
        foreach($cursor as $i=>$v){
            if($kind==='chunk'&&$i===1){if(!is_int($v)||$v<0||$v>255)return false;}
            elseif(!self::id($v,256))return false;
        }
        return true;
    }
    public function page(string $applicationId,string $keyId,string $source,?array $after=null,int $limit=20,mixed $actor=null):array{
        $spec=null;foreach(self::SOURCES as $s)if($s[0]===$source)$spec=$s;
        if($spec===null||!self::id($applicationId,256)||!self::id($keyId,128)||$limit<1||$limit>100)throw new \InvalidArgumentException('Invalid inventory page');
        [,$table,$col,$fields,$order,$kind]=$spec;$columns=explode(',',$order);
        if($after!==null&&!self::cursorValid($after,$columns,$kind))throw new \InvalidArgumentException('Invalid inventory cursor');
        $cursor=$after;$scope=compact('applicationId','keyId','source','actor')+['action'=>'paged_sql_inventory'];
        $gate=function()use($scope){if(($this->authorize)($scope)!==true||($this->canMaintain)($scope)!==true)throw new \RuntimeException('Authenticated inventory denied');};
        $counts=['source'=>$source,'total'=>0,'verified'=>0,'matches'=>0,'unknown'=>0];$gate();
        $expr=$this->driver==='pgsql'?"octet_length({$col}::text)":"OCTET_LENGTH(CAST($col AS CHAR))";
        $aliases=[];foreach($columns as $j=>$column)$aliases[]=$column.' AS cursor_'.$j;
        $base="SELECT $fields,".implode(',',$aliases).",CASE WHEN $expr<=14000000 THEN $col ELSE NULL END AS envelope FROM $table WHERE r.application_id=?";
        for($i=0;$i<$limit;$i++){
            $gate();
            $predicate=$cursor===null?'':' AND ('.implode(',',$columns).') > ('.implode(',',array_fill(0,count($columns),'?')).')';
            $s=$this->pdo->prepare($base.$predicate." ORDER BY $order LIMIT 1");
            $s->bindValue(1,$applicationId,\PDO::PARAM_STR);
            if($cursor!==null)foreach($cursor as $j=>$v)$s->bindValue($j+2,$v,is_int($v)?\PDO::PARAM_INT:\PDO::PARAM_STR);
            $s->execute();$row=$s->fetch(\PDO::FETCH_ASSOC);$s->closeCursor();
            if($row===false){$gate();return ['coverage'=>'partial','counts'=>$counts,'done'=>true,'nextAfter'=>null,'retirementAuthorized'=>false];}
            $next=[];foreach($columns as $j=>$column){
                $v=$row['cursor_'.$j];
                if($kind==='chunk'&&$j===1){if((!is_int($v)&&!is_string($v))||!preg_match('/\A(?:0|[1-9][0-9]{0,2})\z/D',(string)$v))throw new \RuntimeException('Invalid inventory cursor from database');$v=(int)$v;}
                $next[]=$v;
            }
            if(!self::cursorValid($next,$columns,$kind)||$next===$cursor)throw new \RuntimeException('Invalid inventory cursor from database');
            $cursor=$next;$counts['total']++;
            try{
                $ctx=self::context($applicationId,$row,$kind);$e=json_decode($row['envelope']??'',true,16,JSON_THROW_ON_ERROR);
                if(!is_array($e)||!self::id($e['keyId']??null,128))throw new \RuntimeException('Invalid envelope');
                $key=$this->keys->getKey($e['keyId']);$plain=Envelope::decrypt($e,$key,$e['keyId'],$ctx);
                $counts['verified']++;if($e['keyId']===$keyId)$counts['matches']++;
            }catch(\Throwable){$counts['unknown']++;}
            finally{unset($key,$plain);}
        }
        $gate();return ['coverage'=>'partial','counts'=>$counts,'done'=>false,'nextAfter'=>$cursor,'retirementAuthorized'=>false];
    }
}
