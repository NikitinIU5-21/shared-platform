<?php
declare(strict_types=1);
namespace SharedPlatform\Calendar;
require_once __DIR__.'/Recurrence.php';
final class CalendarService {
 public function __construct(private string $applicationId, private object $store, private \Closure $authorize) { self::identifier($applicationId); }
 private static function identifier(mixed $v): string {
  if (!is_string($v) || trim($v)==='' || strlen($v)>128) throw new \InvalidArgumentException('Invalid reference');
  return $v;
 }
 private function scope(array $ctx,string $action): array {
  $s=['applicationId'=>$this->applicationId,'workspaceId'=>self::identifier($ctx['workspaceId']??null),'actorId'=>self::identifier($ctx['actorId']??null)];
  if (($this->authorize)($s,$action)!==true) throw new \RuntimeException('Forbidden');
  return $s;
 }
 private static function instant(string $v): string {
  if (!preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/D',$v)) throw new \InvalidArgumentException('Invalid UTC instant');
  $normalized=preg_replace_callback('/\.(\d+)Z$/',fn($m)=>'.'.str_pad($m[1],3,'0').'Z',$v);
  if (!str_contains($normalized,'.')) $normalized=substr($normalized,0,-1).'.000Z';
  $d=\DateTimeImmutable::createFromFormat('!Y-m-d\\TH:i:s.v\\Z',$normalized,new \DateTimeZone('UTC'));
  if (!$d || $d->format('Y-m-d\\TH:i:s.v\\Z')!==$normalized) throw new \InvalidArgumentException('Invalid UTC instant');
  return $normalized;
 }
 private static function id(): string {
  $b=random_bytes(16);$b[6]=chr((ord($b[6])&15)|64);$b[8]=chr((ord($b[8])&63)|128);
  return vsprintf('%s%s-%s-%s-%s-%s%s%s',str_split(bin2hex($b),4));
 }
 public function createResource(array $ctx,string $name): array {
  return $this->store->createResource($this->scope($ctx,'resource.create'),['id'=>self::id(),'name'=>self::identifier($name)]);
 }
 public function setAvailability(array $ctx,string $resourceId,array $windows): array {
  $s=$this->scope($ctx,'resource.availability');self::identifier($resourceId);
  if(count($windows)>366)throw new \InvalidArgumentException('Invalid availability');
  $rows=[];foreach($windows as $w){$start=self::instant($w['start']);$end=self::instant($w['end']);if($start >= $end)throw new \InvalidArgumentException('Invalid interval');$rows[]=['start'=>$start,'end'=>$end];}
  return $this->store->setAvailability($s,$resourceId,$rows);
 }
 public function book(array $ctx,array $input): array {
  $s=$this->scope($ctx,'booking.create');$resourceId=self::identifier($input['resourceId']??null);
  $contactId=$input['contactId']??null;if($contactId!==null)self::identifier($contactId);
  $start=self::instant($input['start']);$end=self::instant($input['end']);
  if($start >= $end)throw new \InvalidArgumentException('Invalid interval');
  return $this->store->book($s,['id'=>self::id(),'resourceId'=>$resourceId,'contactId'=>$contactId,'start'=>$start,'end'=>$end,'status'=>'active','revision'=>1]);
 }
 public function bookWeekly(array $ctx,array $input): array {
  $s=$this->scope($ctx,'booking.create');$resourceId=self::identifier($input['resourceId']??null);
  $contactId=$input['contactId']??null;if($contactId!==null)self::identifier($contactId);
  $rows=[];foreach(expandWeekly($input['localStart'],$input['timeZone'],$input['count'],$input['durationMinutes']) as $w)$rows[]=[...$w,'id'=>self::id(),'resourceId'=>$resourceId,'contactId'=>$contactId,'status'=>'active','revision'=>1];
  return $this->store->bookSeries($s,$rows);
 }
 public function list(array $ctx,array $filter): array {
  $s=$this->scope($ctx,'booking.read');$start=self::instant($filter['start']);$end=self::instant($filter['end']);$resourceId=$filter['resourceId']??null;$limit=$filter['limit']??100;
  if($resourceId!==null)self::identifier($resourceId);
  if($start >= $end||!is_int($limit)||$limit<1||$limit>500)throw new \InvalidArgumentException('Invalid list filter');
  return $this->store->list($s,['start'=>$start,'end'=>$end,'resourceId'=>$resourceId,'limit'=>$limit]);
 }
 public function get(array $ctx,string $id): ?array {return $this->store->get($this->scope($ctx,'booking.read'),self::identifier($id));}
 public function cancel(array $ctx,string $id,int $revision): array {return $this->store->cancel($this->scope($ctx,'booking.cancel'),self::identifier($id),$revision);}
}
