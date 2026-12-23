<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use Closure;
use RuntimeException;
use SharedPlatform\Notification\NotificationQueue;
final class TaskReminderDispatcher {
 public function __construct(private string $applicationId,private NotificationQueue $queue,private PdoTaskReminderStore $store,private Closure $resolveRecipient,private Closure $authorize){self::id($applicationId);}
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/',$v))throw new RuntimeException('Invalid CRM reminder identifier');return $v;
 }
 public function runOnce(string $workspaceId):array{
  $scope=['applicationId'=>$this->applicationId,'workspaceId'=>self::id($workspaceId)];
  if(($this->authorize)($scope+['action'=>'task.reminder.dispatch'])!==true)throw new RuntimeException('CRM reminder denied');
  return $this->store->withDueReminder($scope,function(array $row)use($scope):bool{
   if($row['applicationId']!==$scope['applicationId']||$row['workspaceId']!==$scope['workspaceId']||$row['state']!=='pending'||!is_int($row['taskRevision'])||$row['taskRevision']<1||$row['taskRevision']>9007199254740991)throw new RuntimeException('Invalid CRM reminder scope');
   $target=$scope+['taskId'=>self::id($row['taskId']),'assigneeId'=>self::id($row['assigneeId']),'taskRevision'=>$row['taskRevision']];
   if(($this->authorize)($target+['action'=>'task.reminder.dispatch'])!==true)throw new RuntimeException('CRM reminder denied');
   $recipient=($this->resolveRecipient)($target);
   if(!is_array($recipient)||($recipient['verified']??null)!==true)throw new RuntimeException('CRM reminder recipient unavailable');
   foreach(['applicationId','workspaceId','assigneeId'] as $k)if(($recipient[$k]??null)!==$target[$k])throw new RuntimeException('CRM reminder recipient unavailable');
   $key='crm-task:'.hash('sha256',json_encode([$scope['applicationId'],$scope['workspaceId'],$target['taskId'],$target['taskRevision']],JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
   $this->queue->enqueue(['idempotencyKey'=>$key,'ownerId'=>self::id($recipient['ownerId']??null),'message'=>['channel'=>$recipient['channel']??null,'destination'=>$recipient['destination']??null,'kind'=>'reminder','subject'=>'Напоминание о задаче','body'=>'У вас есть задача. Откройте приложение, чтобы посмотреть подробности.']]);
   return true;
  });
 }
}
// Queue must be scoped to the same application and use a separate transaction.
// Deduplication retention must cover the retry horizon.
