<?php
declare(strict_types=1);
namespace SharedPlatform\Media;
final class PdoMediaMetadataStore implements MediaMetadataStore
{
    private string $driver;
    private const FORMATS=['image/jpeg','image/png','image/webp'];
    public function __construct(private \PDO $pdo)
    {
        $this->driver=(string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||
            $pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||
            (bool)$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES))
            throw new \InvalidArgumentException('Expected exception-mode PDO with native prepares');
    }
    private function run(string $sql,array $params=[]):\PDOStatement
    {
        $s=$this->pdo->prepare($sql);$s->execute($params);return $s;
    }
    private function transaction(callable $fn):mixed
    {
        if($this->pdo->inTransaction())throw new \LogicException('Nested transaction is not supported');
        $this->pdo->beginTransaction();
        try{$result=$fn();$this->pdo->commit();return $result;}
        catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    private static function validId(mixed $v):bool
    {
        return is_string($v)&&preg_match('/\A[\x21-\x7e]{1,256}\z/D',$v)===1;
    }
    private static function validObjectId(mixed $v):bool
    {
        return is_string($v)&&preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/D',$v)===1;
    }
    private static function integer(mixed $v):int
    {
        if(!is_int($v)&&(!is_string($v)||!preg_match('/\A[0-9]{1,16}\z/D',$v)))
            throw new \UnexpectedValueException('Invalid persisted media integer');
        $n=(int)$v;
        if($n<0||$n>9007199254740991)throw new \UnexpectedValueException('Invalid persisted media integer');
        return $n;
    }
    private static function validate(array $m):void
    {
        if(!self::validId($m['applicationId']??null)||!self::validObjectId($m['objectId']??null)||
            !self::validId($m['ownerId']??null)||!in_array($m['mimeType']??null,self::FORMATS,true)||
            !is_int($m['sizeBytes']??null)||$m['sizeBytes']<1||$m['sizeBytes']>10485760||
            !is_int($m['width']??null)||$m['width']<1||$m['width']>20000||
            !is_int($m['height']??null)||$m['height']<1||$m['height']>20000||$m['width']*$m['height']>100000000||
            !self::validId($m['keyId']??null)||strlen($m['keyId'])>128||
            !is_int($m['createdAt']??null)||$m['createdAt']<0||($m['status']??null)!=='active')
            throw new \InvalidArgumentException('Invalid media metadata');
    }
    private static function map(array $r):array
    {
        $m=['applicationId'=>$r['application_id'],'objectId'=>$r['object_id'],'ownerId'=>$r['owner_id'],
            'mimeType'=>$r['mime_type'],'sizeBytes'=>self::integer($r['size_bytes']),'width'=>self::integer($r['width']),
            'height'=>self::integer($r['height']),'keyId'=>$r['key_id'],'createdAt'=>self::integer($r['created_at']),
            'status'=>$r['status']];
        if(!self::validId($m['applicationId'])||!self::validObjectId($m['objectId'])||!self::validId($m['ownerId'])||
            !in_array($m['mimeType'],self::FORMATS,true)||$m['sizeBytes']<1||$m['sizeBytes']>10485760||
            $m['width']<1||$m['width']>20000||$m['height']<1||$m['height']>20000||
            $m['width']*$m['height']>100000000||!self::validId($m['keyId'])||strlen($m['keyId'])>128||
            !in_array($m['status'],['active','deleting'],true))
            throw new \UnexpectedValueException('Persisted media metadata is invalid');
        if(($r['rotation_target_key_id']??null)!==null){$t=$r['rotation_target_key_id'];if(!self::validId($t)||strlen($t)>128||$t===$m['keyId'])throw new \UnexpectedValueException('Invalid media rotation target');$m['rotationTargetKeyId']=$t;}
        return $m;
    }
    public function insert(array $metadata):bool
    {
        self::validate($metadata);
        try{
            return $this->run('INSERT INTO shared_media_objects(application_id,object_id,owner_id,mime_type,size_bytes,width,height,key_id,created_at,status) VALUES(?,?,?,?,?,?,?,?,?,?)',
                [$metadata['applicationId'],$metadata['objectId'],$metadata['ownerId'],$metadata['mimeType'],$metadata['sizeBytes'],
                    $metadata['width'],$metadata['height'],$metadata['keyId'],$metadata['createdAt'],'active'])->rowCount()===1;
        }catch(\PDOException $e){
            $mysqlCode=(int)($e->errorInfo[1]??0);
            if(($this->driver==='mysql'&&$mysqlCode===1062)||($this->driver==='pgsql'&&$e->getCode()==='23505'))return false;
            throw $e;
        }
    }
    public function listOwnerIdsPage(array $scope):array
    {
        $app=$scope['applicationId']??null;$owner=$scope['ownerId']??null;$after=$scope['after']??null;$limit=$scope['limit']??null;
        if(!self::validId($app)||!self::validId($owner)||($after!==null&&!self::validObjectId($after))||!is_int($limit)||$limit<1||$limit>201)throw new \InvalidArgumentException('Invalid owner inventory page');
        $sql='SELECT object_id FROM shared_media_objects WHERE application_id=? AND owner_id=?';$args=[$app,$owner];
        if($after!==null){$sql.=' AND object_id>?';$args[]=$after;}
        return $this->run($sql.' ORDER BY object_id LIMIT '.$limit,$args)->fetchAll(\PDO::FETCH_COLUMN);
    }
    public function listIdsPage(array $scope):array
    {
        $app=$scope['applicationId']??null;$after=$scope['after']??null;$limit=$scope['limit']??null;
        if(!self::validId($app)||($after!==null&&!self::validObjectId($after))||!is_int($limit)||$limit<1||$limit>201)throw new \InvalidArgumentException('Invalid media inventory page');
        $s=$this->pdo->prepare('SELECT object_id FROM shared_media_objects WHERE application_id=?'.($after===null?'':' AND object_id>?').' ORDER BY object_id LIMIT ?');
        $s->bindValue(1,$app,\PDO::PARAM_STR);$index=2;if($after!==null)$s->bindValue($index++,$after,\PDO::PARAM_STR);
        $s->bindValue($index,$limit,\PDO::PARAM_INT);$s->execute();return $s->fetchAll(\PDO::FETCH_COLUMN);
    }
    public function listIds(array $scope):array
    {
        $app=$scope['applicationId']??null;$limit=$scope['limit']??null;
        if(!self::validId($app)||!is_int($limit)||$limit<1||$limit>2001)throw new \InvalidArgumentException('Invalid media inventory scope');
        $s=$this->pdo->prepare('SELECT object_id FROM shared_media_objects WHERE application_id=? ORDER BY object_id LIMIT ?');
        $s->bindValue(1,$app,\PDO::PARAM_STR);$s->bindValue(2,$limit,\PDO::PARAM_INT);$s->execute();
        return $s->fetchAll(\PDO::FETCH_COLUMN);
    }
    public function find(string $applicationId,string $objectId):?array
    {
        if(!self::validId($applicationId)||!self::validObjectId($objectId))
            throw new \InvalidArgumentException('Invalid media object identifier');
        $r=$this->run('SELECT application_id,object_id,owner_id,mime_type,size_bytes,width,height,key_id,created_at,status,rotation_target_key_id FROM shared_media_objects WHERE application_id=? AND object_id=?',
            [$applicationId,$objectId])->fetch(\PDO::FETCH_ASSOC);
        return $r?self::map($r):null;
    }
    public function markDeleting(string $applicationId,string $objectId,string $ownerId):bool
    {
        if(!self::validId($applicationId)||!self::validObjectId($objectId)||!self::validId($ownerId))
            throw new \InvalidArgumentException('Invalid media deletion identity');
        return $this->transaction(function()use($applicationId,$objectId,$ownerId):bool{
            $r=$this->run('SELECT owner_id,status FROM shared_media_objects WHERE application_id=? AND object_id=? FOR UPDATE',
                [$applicationId,$objectId])->fetch(\PDO::FETCH_ASSOC);
            if(!$r||$r['owner_id']!==$ownerId||!in_array($r['status'],['active','deleting'],true))return false;
            if($this->run('SELECT 1 FROM shared_media_holds WHERE application_id=? AND object_id=? LIMIT 1',[$applicationId,$objectId])->fetchColumn()!==false)return false;
            if($r['status']==='active')$this->run("UPDATE shared_media_objects SET status='deleting' WHERE application_id=? AND object_id=? AND owner_id=?",
                [$applicationId,$objectId,$ownerId]);
            return true;
        });
    }
    public function delete(string $applicationId,string $objectId,string $ownerId):bool
    {
        if(!self::validId($applicationId)||!self::validObjectId($objectId)||!self::validId($ownerId))
            throw new \InvalidArgumentException('Invalid media deletion identity');
        return $this->run("DELETE FROM shared_media_objects WHERE application_id=? AND object_id=? AND owner_id=? AND status='deleting'",
            [$applicationId,$objectId,$ownerId])->rowCount()===1;
    }
}
