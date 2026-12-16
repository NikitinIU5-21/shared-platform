<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class PdoAuditStore implements AuditStore
{
    private string $driver;
    public function __construct(private \PDO $pdo,private string $applicationId)
    {
        $this->driver=(string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if(!in_array($this->driver,['mysql','pgsql'],true)||
            $pdo->getAttribute(\PDO::ATTR_ERRMODE)!==\PDO::ERRMODE_EXCEPTION||
            (bool)$pdo->getAttribute(\PDO::ATTR_EMULATE_PREPARES)||
            !is_string($applicationId)||preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId)!==1)
            throw new \InvalidArgumentException('Expected exception-mode PDO with native prepares and a valid application ID');
    }
    private static function code(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-z][a-z0-9_.-]{0,63}\z/D',$v)===1;}
    private static function opaqueId(mixed $v,int $max=256):bool{return is_string($v)&&strlen($v)<=$max&&preg_match('/\A[A-Za-z0-9._:~-]{1,256}\z/D',$v)===1;}
    private static function validate(array $e,string $applicationId):string
    {
        $allowed=['version','eventId','applicationId','occurredAt','action','outcome','reason','actorId','subjectId','requestId','method','route','statusCode'];
        if(array_diff(array_keys($e),$allowed)||($e['version']??null)!==1||
            !is_string($e['eventId']??null)||!preg_match('/\A[a-f0-9]{32}\z/D',$e['eventId'])||
            ($e['applicationId']??null)!==$applicationId||!is_int($e['occurredAt']??null)||$e['occurredAt']<0||
            !self::code($e['action']??null)||!in_array($e['outcome']??null,['success','failure','denied'],true))
            throw new \InvalidArgumentException('Invalid audit event');
        if(array_key_exists('reason',$e)&&!self::code($e['reason']))throw new \InvalidArgumentException('Invalid audit reason');
        foreach(['actorId','subjectId'] as $field)if(array_key_exists($field,$e)&&!self::opaqueId($e[$field]))throw new \InvalidArgumentException('Invalid audit identity');
        if(array_key_exists('requestId',$e)&&!self::opaqueId($e['requestId'],128))throw new \InvalidArgumentException('Invalid audit request ID');
        if(array_key_exists('method',$e)&&(!is_string($e['method'])||!in_array($e['method'],['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'],true)))
            throw new \InvalidArgumentException('Invalid audit method');
        if(array_key_exists('route',$e)&&(!is_string($e['route'])||strlen($e['route'])>128||!preg_match('/\A\/[A-Za-z0-9\/_:.*-]*\z/D',$e['route'])))
            throw new \InvalidArgumentException('Invalid audit route template');
        if(array_key_exists('statusCode',$e)&&(!is_int($e['statusCode'])||$e['statusCode']<100||$e['statusCode']>599))
            throw new \InvalidArgumentException('Invalid audit status');
        return json_encode($e,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
    }
    public function append(array $event):bool
    {
        $json=self::validate($event,$this->applicationId);
        $sql=$this->driver==='mysql'
            ?'INSERT INTO shared_audit_events(application_id,event_id,occurred_at,action_code,outcome,event_json) VALUES(?,?,?,?,?,?)'
            :'INSERT INTO shared_audit_events(application_id,event_id,occurred_at,action_code,outcome,event_json) VALUES(?,?,?,?,?,CAST(? AS JSONB))';
        try{
            $s=$this->pdo->prepare($sql);
            $s->execute([$this->applicationId,$event['eventId'],$event['occurredAt'],$event['action'],$event['outcome'],$json]);
            return $s->rowCount()===1;
        }catch(\PDOException $e){
            $mysqlCode=(int)($e->errorInfo[1]??0);
            if(($this->driver==='mysql'&&$mysqlCode===1062)||($this->driver==='pgsql'&&$e->getCode()==='23505'))return false;
            throw $e;
        }
    }
}
