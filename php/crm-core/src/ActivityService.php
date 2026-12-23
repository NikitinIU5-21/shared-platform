<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use Closure;
use RuntimeException;
use DateTimeImmutable;
use DateTimeZone;
final class ActivityService {
 public function __construct(private string $applicationId,private PdoActivityStore $store,private ActivityCodec $codec,private Closure $authorize,private Closure $activeKeyId){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/',$v))throw new RuntimeException('Invalid CRM identifier');return $v;
 }
 private static function uuid():string{
  $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);return vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));
 }
 private function scope(array $ctx,string $contactId,string $activityId,string $kind,string $action):array{
  if(!in_array($kind,['call','meeting','message','note'],true))throw new RuntimeException('Invalid CRM activity kind');
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'contactId'=>self::id($contactId),'activityId'=>self::id($activityId),'kind'=>$kind,'action'=>$action];
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM activity denied');return $s;
 }
 public function record(array $ctx,string $contactId,array $input):array{
  $s=$this->scope($ctx,$contactId,self::uuid(),$input['kind']??'','activity.create');
  $now=(new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
  $occurred=$input['occurredAt']??$now;
  if(!is_string($occurred)||!preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\z/',$occurred))throw new RuntimeException('Invalid CRM activity time');
  $parsed=DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s.v\Z',$occurred,new DateTimeZone('UTC'));
  if($parsed===false||$parsed->format('Y-m-d\TH:i:s.v\Z')!==$occurred||$occurred>$now)throw new RuntimeException('Invalid CRM activity time');
  if(!is_string($input['content']??null))throw new RuntimeException('Invalid CRM activity content');
  $envelope=$this->codec->seal($s,$input['content'],($this->activeKeyId)($s));
  $row=$s;unset($row['action']);$row['occurredAt']=$occurred;$row['recordedAt']=$now;
  $this->store->insert($s,$row+['envelope'=>$envelope]);return $row;
 }
 public function list(array $ctx,string $contactId,?string $after=null,int $limit=50):array{
  if($limit<1||$limit>100)throw new RuntimeException('Invalid CRM activity limit');
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'contactId'=>self::id($contactId),'action'=>'activity.list'];
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM activity denied');
  $previous=$after===null?null:self::id($after);
  $rows=$this->store->list($s,$previous,$limit+1);$entries=[];
  foreach(array_slice($rows,0,$limit) as $row){
   foreach(['applicationId','workspaceId','contactId'] as $field)if(($row[$field]??null)!==$s[$field])throw new RuntimeException('Invalid CRM activity row scope');
   $id=self::id($row['activityId']);
   if($previous!==null&&strcmp($id,$previous)<=0)throw new RuntimeException('Invalid CRM activity ordering');
   $previous=$id;
   $this->scope($ctx,$contactId,$id,$row['kind'],'activity.read');
   $entries[]=$row;
  }
  return ['entries'=>$entries,'done'=>count($rows)<=$limit,'nextAfter'=>count($rows)>$limit?$previous:null];
 }
 public function get(array $ctx,string $contactId,string $activityId,string $kind):?array{
  $s=$this->scope($ctx,$contactId,$activityId,$kind,'activity.read');
  $row=$this->store->get($s);if($row===null)return null;
  foreach(['applicationId','workspaceId','contactId','activityId','kind'] as $field)if(($row[$field]??null)!==$s[$field])throw new RuntimeException('Invalid CRM activity row scope');
  $row['content']=$this->codec->open($s,$row['envelope']);unset($row['envelope']);return $row;
 }
}
