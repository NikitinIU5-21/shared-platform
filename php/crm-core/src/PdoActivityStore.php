<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use PDO;
use RuntimeException;
use Throwable;
use DateTimeImmutable;
use DateTimeZone;
final class PdoActivityStore {
 private string $driver;
 public function __construct(private PDO $db){
  $this->driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if(!in_array($this->driver,['pgsql','mysql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported CRM PDO configuration');
 }
 private function q(string $sql,array $args):\PDOStatement{$q=$this->db->prepare($sql);$q->execute($args);return $q;}
 private function ids(array $s):array{return [$s['applicationId'],$s['workspaceId'],$s['contactId']];}
 private function stamp(string $v):string{return $this->driver==='mysql'?(new DateTimeImmutable($v))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.v'):$v;}
 private function iso(string $v):string{return (new DateTimeImmutable($v,new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');}
 public function insert(array $s,array $row):void{
  $ownsTransaction=!$this->db->inTransaction();
  if($ownsTransaction)$this->db->beginTransaction();
  try{
   if($this->q("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",$this->ids($s))->fetchColumn()===false)throw new RuntimeException('CRM active contact required');
   $this->q('INSERT INTO crm_activities(application_id,workspace_id,contact_id,activity_id,actor_id,kind,envelope,occurred_at,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)',[...$this->ids($s),$s['activityId'],$s['actorId'],$s['kind'],json_encode($row['envelope'],JSON_THROW_ON_ERROR),$this->stamp($row['occurredAt']),$this->stamp($row['recordedAt'])]);
   if($ownsTransaction)$this->db->commit();
  }catch(Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 public function list(array $s,?string $after,int $limit):array{
  if($limit<1||$limit>101)throw new RuntimeException('Invalid CRM activity page limit');
  $args=$this->ids($s);$cursor='';
  if($after!==null){$cursor=' AND a.activity_id>?';$args[]=$after;}
  $rows=$this->q("SELECT a.application_id,a.workspace_id,a.contact_id,a.activity_id,a.actor_id,a.kind,a.occurred_at,a.recorded_at FROM crm_activities a JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE a.application_id=? AND a.workspace_id=? AND a.contact_id=? AND c.status='active'".$cursor." ORDER BY a.activity_id LIMIT ".$limit,$args)->fetchAll(PDO::FETCH_ASSOC);
  return array_map(fn($a)=>['applicationId'=>$a['application_id'],'workspaceId'=>$a['workspace_id'],'contactId'=>$a['contact_id'],'activityId'=>$a['activity_id'],'actorId'=>$a['actor_id'],'kind'=>$a['kind'],'occurredAt'=>$this->iso($a['occurred_at']),'recordedAt'=>$this->iso($a['recorded_at'])],$rows);
 }
 public function get(array $s):?array{
  $a=$this->q("SELECT a.* FROM crm_activities a JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE a.application_id=? AND a.workspace_id=? AND a.contact_id=? AND a.activity_id=? AND a.kind=? AND c.status='active'",[...$this->ids($s),$s['activityId'],$s['kind']])->fetch(PDO::FETCH_ASSOC);
  if($a===false)return null;
  return ['applicationId'=>$a['application_id'],'workspaceId'=>$a['workspace_id'],'contactId'=>$a['contact_id'],'activityId'=>$a['activity_id'],'actorId'=>$a['actor_id'],'kind'=>$a['kind'],'envelope'=>json_decode($a['envelope'],true,16,JSON_THROW_ON_ERROR),'occurredAt'=>$this->iso($a['occurred_at']),'recordedAt'=>$this->iso($a['recorded_at'])];
 }
}
