<?php
declare(strict_types=1);
namespace SharedPlatform\Calendar;
final class ReminderHandler {
 public function __construct(private CalendarService $calendar,private object $notification,private object $queue,private \Closure $resolveDestination,private \Closure $now){}
 public function remind(array $ctx,string $bookingId,int $revision): array {
  $b=$this->calendar->get($ctx,$bookingId);
  if(!$b||$b['status']!=='active'||$b['revision']!==$revision||!$b['contactId']||strtotime($b['start'])<=($this->now)())return ['accepted'=>false,'reason'=>'stale_booking'];
  $route=($this->resolveDestination)($ctx,$b['contactId']);
  if(!$route)return ['accepted'=>false,'reason'=>'no_destination'];
  $message=$this->notification->prepare(['channel'=>$route['channel'],'to'=>$route['destination'],'kind'=>'reminder','data'=>['title'=>'Напоминание о занятии','body'=>'Предстоящее занятие: '.$b['start'].' (UTC).']]);
  $key=json_encode(['calendar-reminder',$ctx['workspaceId'],$b['id'],$b['revision']],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_LINE_TERMINATORS);
  return $this->queue->enqueue(['idempotencyKey'=>$key,'message'=>$message]);
 }
}
