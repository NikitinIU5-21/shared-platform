<?php
declare(strict_types=1);
namespace SharedPlatform\Calendar;
final class PdoCalendarStore {
 private const SCOPE='application_id=? AND workspace_id=?';
 public function __construct(private \PDO $pdo) {}
 private function tx(callable $fn): mixed {
  $mysql=$this->pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)==='mysql';
  if($mysql){$this->pdo->exec("SET time_zone = '+00:00'");$this->pdo->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');}
  $this->pdo->beginTransaction();
  try{if(!$mysql)$this->pdo->exec('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');$r=$fn();$this->pdo->commit();return $r;}catch(\Throwable $e){if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
 }
 private function args(array $s,mixed ...$p): array{return [$s['applicationId'],$s['workspaceId'],...$p];}
 private function query(string $sql,array $p): \PDOStatement {
  $q=$this->pdo->prepare($sql);if(!$q->execute($p))throw new \RuntimeException('Calendar SQL failure');return $q;
 }
 private function lock(array $s,string $id): array {
  $r=$this->query('SELECT availability_configured FROM calendar_resources WHERE '.self::SCOPE.' AND id=? FOR UPDATE',$this->args($s,$id))->fetch(\PDO::FETCH_ASSOC);
  if(!$r)throw new \RuntimeException('Resource not found');return $r;
 }
 private function time(string $v): string{return $this->pdo->getAttribute(\PDO::ATTR_DRIVER_NAME)==='mysql'?str_replace('T',' ',substr($v,0,-1)):$v;}
 private function read(array $s,string $id): ?array {
  $r=$this->query('SELECT * FROM calendar_bookings WHERE '.self::SCOPE.' AND id=?',$this->args($s,$id))->fetch(\PDO::FETCH_ASSOC);
  if(!$r)return null;
  $utc=fn($v)=>(new \DateTimeImmutable($v,new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\\TH:i:s.v\\Z');
  return ['id'=>$r['id'],'resourceId'=>$r['resource_id'],'contactId'=>$r['contact_id'],'start'=>$utc($r['starts_at']),'end'=>$utc($r['ends_at']),'status'=>$r['status'],'revision'=>(int)$r['revision']];
 }
 public function createResource(array $s,array $r): array{return $this->tx(function()use($s,$r){$this->query('INSERT INTO calendar_resources(application_id,workspace_id,id,name) VALUES (?,?,?,?)',$this->args($s,$r['id'],$r['name']));return $r;});}
 public function setAvailability(array $s,string $id,array $windows): array{return $this->tx(function()use($s,$id,$windows){
  $this->lock($s,$id);$this->query('DELETE FROM calendar_availability WHERE '.self::SCOPE.' AND resource_id=?',$this->args($s,$id));
  foreach($windows as $w)$this->query('INSERT INTO calendar_availability(application_id,workspace_id,resource_id,starts_at,ends_at) VALUES (?,?,?,?,?)',$this->args($s,$id,$this->time($w['start']),$this->time($w['end'])));
  $this->query('UPDATE calendar_resources SET availability_configured=TRUE WHERE '.self::SCOPE.' AND id=?',$this->args($s,$id));return $windows;
 });}
 private function insertBooking(array $s,array $b): array{
  $r=$this->lock($s,$b['resourceId']);$start=$this->time($b['start']);$end=$this->time($b['end']);
  if(in_array($r['availability_configured'],[true,1,'1','t'],true)&&!$this->query('SELECT resource_id FROM calendar_availability WHERE '.self::SCOPE.' AND resource_id=? AND starts_at<=? AND ends_at>=?',$this->args($s,$b['resourceId'],$start,$end))->fetchColumn())throw new \RuntimeException('Resource unavailable');
  if($this->query("SELECT id FROM calendar_bookings WHERE ".self::SCOPE." AND resource_id=? AND status='active' AND starts_at<? AND ends_at>?",$this->args($s,$b['resourceId'],$end,$start))->fetchColumn())throw new \RuntimeException('Booking conflict');
  $this->query('INSERT INTO calendar_bookings(application_id,workspace_id,id,resource_id,contact_id,starts_at,ends_at,status,revision) VALUES (?,?,?,?,?,?,?,?,?)',$this->args($s,$b['id'],$b['resourceId'],$b['contactId'],$start,$end,$b['status'],$b['revision']));return $b;
 }
 public function book(array $s,array $b): array{return $this->tx(fn()=>$this->insertBooking($s,$b));}
 public function bookSeries(array $s,array $rows): array{return $this->tx(function()use($s,$rows){if(count($rows)<1||count($rows)>52)throw new \InvalidArgumentException('Invalid booking series');$result=[];foreach($rows as $b){if($b['resourceId']!==$rows[0]['resourceId'])throw new \InvalidArgumentException('Invalid booking series');$result[]=$this->insertBooking($s,$b);}return $result;});}
 public function list(array $s,array $filter): array{return $this->tx(function()use($s,$filter){
  $limit=$filter['limit'];if(!is_int($limit)||$limit<1||$limit>500)throw new \InvalidArgumentException('Invalid limit');
  $resource=$filter['resourceId'];$params=$this->args($s,$this->time($filter['end']),$this->time($filter['start']));
  if($resource!==null)$params[]=$resource;
  $rows=$this->query('SELECT * FROM calendar_bookings WHERE '.self::SCOPE.' AND starts_at<? AND ends_at>?'.($resource===null?'':' AND resource_id=?').' ORDER BY starts_at,id LIMIT '.$limit,$params)->fetchAll(\PDO::FETCH_ASSOC);
  $utc=fn($v)=>(new \DateTimeImmutable($v,new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\\TH:i:s.v\\Z');
  return array_map(fn($r)=>['id'=>$r['id'],'resourceId'=>$r['resource_id'],'contactId'=>$r['contact_id'],'start'=>$utc($r['starts_at']),'end'=>$utc($r['ends_at']),'status'=>$r['status'],'revision'=>(int)$r['revision']],$rows);
 });}
 public function get(array $s,string $id): ?array{return $this->tx(fn()=>$this->read($s,$id));}
 public function cancel(array $s,string $id,int $revision): array{return $this->tx(function()use($s,$id,$revision){
  $b=$this->read($s,$id);if(!$b)throw new \RuntimeException('Booking conflict');$this->lock($s,$b['resourceId']);
  $q=$this->query("UPDATE calendar_bookings SET status='cancelled',revision=revision+1 WHERE ".self::SCOPE." AND id=? AND revision=? AND status='active'",$this->args($s,$id,$revision));if($q->rowCount()!==1)throw new \RuntimeException('Booking conflict');return $this->read($s,$id);
 });}
}
