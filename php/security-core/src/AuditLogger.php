<?php
declare(strict_types=1);
namespace SharedPlatform\Security;
final class AuditLogger
{
    private \Closure $clock;
    private const FIELDS=['action','outcome','reason','actorId','subjectId','requestId','method','route','statusCode'];
    private const METHODS=['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'];
    public function __construct(private AuditStore $store,private string $applicationId,?\Closure $clock=null)
    {
        if(!is_string($applicationId)||!preg_match('/\A[\x21-\x7e]{1,256}\z/D',$applicationId))throw new \InvalidArgumentException('Invalid audit application ID');
        $this->clock=$clock??static fn():int=>time();
    }
    private static function code(mixed $v):bool{return is_string($v)&&preg_match('/\A[a-z][a-z0-9_.-]{0,63}\z/D',$v)===1;}
    private static function id(mixed $v,int $max=256):bool{return is_string($v)&&strlen($v)<=$max&&preg_match('/\A[A-Za-z0-9._:~-]{1,256}\z/D',$v)===1;}
    public function record(array $input):string
    {
        foreach(array_keys($input) as $field)if(!in_array($field,self::FIELDS,true))throw new \InvalidArgumentException('Unexpected audit field');
        if(!self::code($input['action']??null)||!in_array($input['outcome']??null,['success','failure','denied'],true))throw new \InvalidArgumentException('Invalid audit event');
        $time=($this->clock)();
        if(!is_int($time)||$time<0||$time>9007199254740991)throw new \InvalidArgumentException('Invalid audit timestamp');
        $event=['version'=>1,'eventId'=>bin2hex(random_bytes(16)),'applicationId'=>$this->applicationId,'occurredAt'=>$time,'action'=>$input['action'],'outcome'=>$input['outcome']];
        if(array_key_exists('reason',$input)){if(!self::code($input['reason']))throw new \InvalidArgumentException('Invalid audit reason');$event['reason']=$input['reason'];}
        foreach(['actorId','subjectId'] as $field)if(array_key_exists($field,$input)){if(!self::id($input[$field]))throw new \InvalidArgumentException('Invalid audit identity');$event[$field]=$input[$field];}
        if(array_key_exists('requestId',$input)){if(!self::id($input['requestId'],128))throw new \InvalidArgumentException('Invalid audit request ID');$event['requestId']=$input['requestId'];}
        if(array_key_exists('method',$input)){if(!is_string($input['method'])||!in_array(strtoupper($input['method']),self::METHODS,true))throw new \InvalidArgumentException('Invalid audit method');$event['method']=strtoupper($input['method']);}
        if(array_key_exists('route',$input)){if(!is_string($input['route'])||strlen($input['route'])>128||!preg_match('/\A\/[A-Za-z0-9\/_:.*-]*\z/D',$input['route']))throw new \InvalidArgumentException('Invalid audit route template');$event['route']=$input['route'];}
        if(array_key_exists('statusCode',$input)){if(!is_int($input['statusCode'])||$input['statusCode']<100||$input['statusCode']>599)throw new \InvalidArgumentException('Invalid audit status');$event['statusCode']=$input['statusCode'];}
        if(!$this->store->append($event))throw new \RuntimeException('Audit event was not stored');
        return $event['eventId'];
    }
}
