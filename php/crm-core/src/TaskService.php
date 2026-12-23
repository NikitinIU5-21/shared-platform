<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use Closure;
use RuntimeException;
use DateTimeImmutable;
use DateTimeZone;
final class TaskService {
 public function __construct(private string $applicationId,private PdoTaskStore $store,private TaskCodec $codec,private Closure $authorize,private Closure $activeKeyId){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/',$v))throw new RuntimeException('Invalid CRM identifier');return $v;
 }
 private static function uuid():string{
  $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);return vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));
 }
 private static function now():string{return (new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');}
 private static function time(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\z/',$v))throw new RuntimeException('Invalid CRM task time');
  $d=DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s.v\Z',$v,new DateTimeZone('UTC'));
  if($d===false||$d->format('Y-m-d\TH:i:s.v\Z')!==$v)throw new RuntimeException('Invalid CRM task time');return $v;
 }
 private static function rev(int $v):int{if($v<1||$v>=9007199254740991)throw new RuntimeException('Invalid CRM task revision');return $v;}
 private function scope(array $ctx,string $contactId,string $taskId,string $action):array{
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($ctx['workspaceId']??null),'actorId'=>self::id($ctx['actorId']??null),'contactId'=>self::id($contactId),'taskId'=>self::id($taskId),'action'=>$action];
  if(($this->authorize)($s)!==true)throw new RuntimeException('CRM task denied');return $s;
 }
 private function fields(array $s,array $input):array{
  $assigneeId=self::id($input['assigneeId']??null);$dueAt=self::time($input['dueAt']??null);$reminderAt=isset($input['reminderAt'])?self::time($input['reminderAt']):null;
  if($reminderAt!==null&&$reminderAt>$dueAt)throw new RuntimeException('Invalid CRM reminder time');
  if(($this->authorize)(array_replace($s,['assigneeId'=>$assigneeId,'action'=>'task.assign']))!==true)throw new RuntimeException('CRM task assignment denied');
  if(!is_string($input['content']??null))throw new RuntimeException('Invalid CRM task content');
  return ['assigneeId'=>$assigneeId,'dueAt'=>$dueAt,'reminderAt'=>$reminderAt,'envelope'=>$this->codec->seal($s,$input['content'],($this->activeKeyId)($s))];
 }
 private function view(array $s,array $row):array{
  foreach(['applicationId','workspaceId','contactId','taskId'] as $k)if(($row[$k]??null)!==$s[$k])throw new RuntimeException('Invalid CRM task row scope');
  unset($row['envelope']);return $row;
 }
 public function create(array $ctx,string $contactId,array $input):array{
  $s=$this->scope($ctx,$contactId,self::uuid(),'task.create');$data=$this->fields($s,$input);$now=self::now();
  $row=$s;unset($row['action']);
  return $this->view($s,$this->store->insert($s,$row+$data+['status'=>'open','revision'=>1,'createdAt'=>$now,'updatedAt'=>$now]));
 }
 public function update(array $ctx,string $contactId,string $taskId,int $revision,array $input):array{
  $s=$this->scope($ctx,$contactId,$taskId,'task.update');$expected=self::rev($revision);
  return $this->view($s,$this->store->update($s,$expected,$this->fields($s,$input)+['status'=>'open','updatedAt'=>self::now()]));
 }
 private function finish(array $ctx,string $contactId,string $taskId,int $revision,string $status):array{
  $s=$this->scope($ctx,$contactId,$taskId,$status==='completed'?'task.complete':'task.cancel');
  return $this->view($s,$this->store->update($s,self::rev($revision),['status'=>$status,'updatedAt'=>self::now()]));
 }
 public function complete(array $ctx,string $contactId,string $taskId,int $revision):array{return $this->finish($ctx,$contactId,$taskId,$revision,'completed');}
 public function cancel(array $ctx,string $contactId,string $taskId,int $revision):array{return $this->finish($ctx,$contactId,$taskId,$revision,'cancelled');}
 public function get(array $ctx,string $contactId,string $taskId):?array{
  $s=$this->scope($ctx,$contactId,$taskId,'task.read');$row=$this->store->get($s);
  if($row===null)return null;
  return $this->view($s,$row)+['content'=>$this->codec->open($s,$row['envelope'])];
 }
}
