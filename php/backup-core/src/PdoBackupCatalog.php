<?php
declare(strict_types=1);
namespace SharedPlatform\Backup;

final class PdoBackupCatalog
{
    private string $driver;
    public function __construct(private \PDO $pdo,private BackupManifestCodec $manifestCodec,private \Closure $authorize){
        $this->driver=$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||$pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))throw new \InvalidArgumentException('Expected native PDO');
    }
    private static function invalid():never{throw new \InvalidArgumentException('Invalid backup catalog record');}
    private static function id(mixed $v,int $max):bool{return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,'.$max.'}\z/D',$v)===1;}
    private static function hex(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-f0-9]{64}\z/D',$v)===1;}
    private static function targets(mixed $v):array{
        if(!is_array($v)||!array_is_list($v)||count($v)<1||count($v)>32)self::invalid();
        $out=[];foreach($v as $t){if(!is_string($t)||!preg_match('/\A[a-z][a-z0-9_-]{0,63}\z/D',$t)||in_array($t,$out,true))self::invalid();$out[]=$t;}return $out;
    }
    private static function ref(mixed $v):array{
        if(!is_array($v)||!self::hex($v['objectId']??null)||!self::id($v['keyId']??null,128)||!is_int($v['size']??null)||$v['size']<35||$v['size']>BackupStorageRouter::MAX_CHUNK_BYTES)self::invalid();
        return ['objectId'=>$v['objectId'],'size'=>$v['size'],'keyId'=>$v['keyId']];
    }
    private function readPin(mixed $v,array $c,array $all):array{
        if(!is_array($v))self::invalid();
        $reference=self::ref($v['reference']??null);$eligibleTargets=self::targets($v['eligibleTargets']??null);
        if(array_diff($eligibleTargets,$all)||!is_string($v['bytes']??null)||strlen($v['bytes'])>5592408)self::invalid();
        $bytes=base64_decode($v['bytes'],true);
        if($bytes===false||strlen($bytes)!==$reference['size']||base64_encode($bytes)!==$v['bytes'])self::invalid();
        $m=$this->manifestCodec->open($c+compact('reference'),$bytes);
        return compact('reference','eligibleTargets','bytes')+['chunkCount'=>$m['chunkCount'],'totalBytes'=>$m['totalBytes']];
    }
    private static function result(mixed $v,array $p,array $all):array{
        if(!is_array($v)||self::ref($v['reference']??null)!==$p['reference']||($v['chunkCount']??null)!==$p['chunkCount']||($v['totalBytes']??null)!==$p['totalBytes']||!is_array($v['results']??null)||!array_is_list($v['results'])||count($v['results'])!==count($all)||!is_array($v['completeTargets']??null)||!array_is_list($v['completeTargets']))self::invalid();
        $rows=[];$complete=[];
        foreach($all as $i=>$t){
            $r=$v['results'][$i];
            if(!is_array($r)||($r['target']??null)!==$t||!in_array($r['status']??null,['verified','denied','unverified','unavailable'],true))self::invalid();
            if($r['status']==='verified'){if(!in_array($t,$p['eligibleTargets'],true))self::invalid();$complete[]=$t;}
            $rows[]=['target'=>$t,'status'=>$r['status']];
        }
        if(count($v['completeTargets'])!==count($complete)||array_filter($complete,fn($t)=>!in_array($t,$v['completeTargets'],true))||($v['allVerified']??null)!==(count($complete)===count($all)))self::invalid();
        return ['reference'=>$p['reference'],'chunkCount'=>$p['chunkCount'],'totalBytes'=>$p['totalBytes'],'results'=>$rows,'completeTargets'=>$complete,'allVerified'=>$v['allVerified']];
    }
    private function gate(array $v,string $action):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128)||!self::hex($v['backupId']??null))self::invalid();
        $c=['applicationId'=>$v['applicationId'],'environment'=>$v['environment'],'backupId'=>$v['backupId']];
        if(($this->authorize)($c+['actor'=>$v['actor']??null,'action'=>$action])!==true)throw new \RuntimeException('Backup catalog denied');
        return $c;
    }
    private const WHERE='application_id=? AND environment=? AND backup_id=?';
    private function query(string $sql,array $args):\PDOStatement{$s=$this->pdo->prepare($sql);$s->execute($args);return $s;}
    private function row(array $c):?array{$s=$this->query('SELECT state,targets,pin,result FROM shared_backup_catalog WHERE '.self::WHERE,array_values($c));$r=$s->fetch(\PDO::FETCH_ASSOC);$s->closeCursor();return $r===false?null:$r;}
    private static function encode(array $v):string{return json_encode($v,JSON_THROW_ON_ERROR);}
    private static function decode(string $v):array{return json_decode($v,true,32,JSON_THROW_ON_ERROR);}
    private static function listRow(array $row):array{
        $state=$row['state'];$backupId=$row['backup_id'];
        if(!self::hex($backupId)||!in_array($state,['reserved','pinned','recorded'],true))self::invalid();
        if(!is_string($row['targets']))self::invalid();
        $all=self::targets(self::decode($row['targets']));
        $millis=function($v):int{
            if(!is_string($v)||!preg_match('/\A(?:0|[1-9][0-9]{0,15})\z/D',$v)||(int)$v>9007199254740991)self::invalid();
            return (int)$v;
        };
        $createdAt=$millis($row['created_ms']);$updatedAt=$millis($row['updated_ms']);
        if($updatedAt<$createdAt)self::invalid();
        $delivery=null;
        if($state==='recorded'){
            if(!is_string($row['result']))self::invalid();
            $r=self::decode($row['result']);
            if(!is_int($r['chunkCount']??null)||$r['chunkCount']<0||$r['chunkCount']>8192||!is_int($r['totalBytes']??null)||$r['totalBytes']<$r['chunkCount']||$r['totalBytes']>$r['chunkCount']*4194143||!is_array($r['results']??null)||!array_is_list($r['results'])||count($r['results'])!==count($all)||!is_array($r['completeTargets']??null)||!array_is_list($r['completeTargets']))self::invalid();
            $counts=['verified'=>0,'denied'=>0,'unverified'=>0,'unavailable'=>0];$complete=[];
            foreach($all as $i=>$t){
                $item=$r['results'][$i];$status=$item['status']??null;
                if(($item['target']??null)!==$t||!is_string($status)||!array_key_exists($status,$counts))self::invalid();
                $counts[$status]++;if($status==='verified')$complete[]=$t;
            }
            if(count($r['completeTargets'])!==count($complete)||array_filter($complete,fn($t)=>!in_array($t,$r['completeTargets'],true))||($r['allVerified']??null)!==(count($complete)===count($all)))self::invalid();
            $delivery=['chunkCount'=>$r['chunkCount'],'totalBytes'=>$r['totalBytes'],'counts'=>$counts,'allVerified'=>$r['allVerified']];
        }elseif($row['result']!==null)self::invalid();
        return compact('backupId','state','createdAt','updatedAt','delivery')+['targetCount'=>count($all)];
    }
    public function list(array $v=[]):array{
        if(!self::id($v['applicationId']??null,256)||!self::id($v['environment']??null,128))self::invalid();
        $c=['applicationId'=>$v['applicationId'],'environment'=>$v['environment']];
        $state=$v['state']??null;$after=$v['after']??null;$limit=$v['limit']??25;
        if(($state!==null&&!in_array($state,['reserved','pinned','recorded'],true))||($after!==null&&!self::hex($after))||!is_int($limit)||$limit<1||$limit>100)self::invalid();
        $check=function()use($c,$v){if(($this->authorize)($c+['actor'=>$v['actor']??null,'action'=>'backup_catalog_list'])!==true)throw new \RuntimeException('Backup catalog denied');};
        $check();$params=array_values($c);$conditions=['a.application_id=?','a.environment=?'];
        if($after!==null){
            $q=$this->query('SELECT 1 FROM shared_backup_catalog WHERE '.self::WHERE,[...$params,$after]);
            $exists=$q->fetchColumn();$q->closeCursor();if($exists===false)self::invalid();
            $conditions[]='(a.created_at,a.backup_id)<(SELECT created_at,backup_id FROM shared_backup_catalog WHERE '.self::WHERE.')';
            $params=[...$params,...array_values($c),$after];
        }
        if($state!==null){$conditions[]='a.state=?';$params[]=$state;}
        $time=fn($field)=>$this->driver==='pgsql'?'floor(extract(epoch from a.'.$field.')*1000)::text':'CAST(FLOOR(UNIX_TIMESTAMP(a.'.$field.')*1000) AS CHAR)';
        $sql='SELECT a.backup_id,a.state,CASE WHEN octet_length(a.targets)<=4096 THEN a.targets END AS targets,CASE WHEN octet_length(a.result)<=16384 THEN a.result END AS result,'.$time('created_at').' AS created_ms,'.$time('updated_at').' AS updated_ms FROM shared_backup_catalog a WHERE '.implode(' AND ',$conditions).' ORDER BY a.created_at DESC,a.backup_id DESC LIMIT '.($limit+1);
        $q=$this->query($sql,$params);$rows=$q->fetchAll(\PDO::FETCH_ASSOC);$q->closeCursor();
        $more=count($rows)>$limit;$items=array_map(self::listRow(...),array_slice($rows,0,$limit));
        $check();
        return ['items'=>$items,'nextAfter'=>$more?$items[count($items)-1]['backupId']:null,'coverage'=>'catalog-metadata-only','restoreVerified'=>false];
    }
    public function reserveId(array $v):bool{
        $c=$this->gate($v,'backup_catalog_reserve');$all=self::targets($v['targets']??null);
        try{
            return $this->query("INSERT INTO shared_backup_catalog(application_id,environment,backup_id,state,targets) VALUES(?,?,?,'reserved',?)".($this->driver==='pgsql'?' ON CONFLICT DO NOTHING':''),[...array_values($c),self::encode($all)])->rowCount()===1;
        }catch(\PDOException $e){if($this->driver==='mysql'&&($e->errorInfo[1]??null)===1062)return false;throw $e;}
    }
    public function pinManifest(array $v):bool{
        $c=$this->gate($v,'backup_catalog_pin');$old=$this->row($c);
        if(!$old||$old['state']!=='reserved')return false;
        if(!is_string($v['bytes']??null)||strlen($v['bytes'])>BackupStorageRouter::MAX_CHUNK_BYTES)self::invalid();
        $p=$this->readPin(array_replace($v,['bytes'=>base64_encode($v['bytes'])]),$c,self::targets(self::decode($old['targets'])));
        $this->gate($v,'backup_catalog_pin');
        $pin=self::encode(['reference'=>$p['reference'],'eligibleTargets'=>$p['eligibleTargets'],'bytes'=>base64_encode($p['bytes'])]);
        return $this->query("UPDATE shared_backup_catalog SET state='pinned',pin=?,updated_at=CURRENT_TIMESTAMP WHERE ".self::WHERE." AND state='reserved'",[$pin,...array_values($c)])->rowCount()===1;
    }
    public function recordResult(array $v):bool{
        $c=$this->gate($v,'backup_catalog_record');$old=$this->row($c);
        if(!$old||$old['state']!=='pinned')return false;
        $all=self::targets(self::decode($old['targets']));$p=$this->readPin(self::decode($old['pin']),$c,$all);$r=self::result($v['result']??null,$p,$all);
        $this->gate($v,'backup_catalog_record');
        return $this->query("UPDATE shared_backup_catalog SET state='recorded',result=?,updated_at=CURRENT_TIMESTAMP WHERE ".self::WHERE." AND state='pinned'",[self::encode($r),...array_values($c)])->rowCount()===1;
    }
    public function read(array $v):?array{
        $c=$this->gate($v,'backup_catalog_read');$old=$this->row($c);
        if(!$old)return null;
        $all=self::targets(self::decode($old['targets']));$state=$old['state'];
        if($state==='reserved'){$this->gate($v,'backup_catalog_read');return ['state'=>$state,'targets'=>$all,'pin'=>null,'result'=>null];}
        if(!in_array($state,['pinned','recorded'],true))self::invalid();
        $pin=$this->readPin(self::decode($old['pin']),$c,$all);
        $result=$state==='recorded'?self::result(self::decode($old['result']),$pin,$all):null;
        $this->gate($v,'backup_catalog_read');return ['state'=>$state,'targets'=>$all,'pin'=>$pin,'result'=>$result];
    }
}
