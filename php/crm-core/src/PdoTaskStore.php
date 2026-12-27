<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use PDO;
use RuntimeException;
use Throwable;
use DateTimeImmutable;
use DateTimeZone;
final class PdoTaskStore {
 private string $driver;
 private string $clock;
 private const WHERE_TASK='application_id=? AND workspace_id=? AND contact_id=? AND task_id=?';
 public function __construct(private PDO $db){
  $this->driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if(!in_array($this->driver,['pgsql','mysql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported CRM PDO configuration');
  $this->clock=$this->driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
 }
 private function q(string $sql,array $args):\PDOStatement{$q=$this->db->prepare($sql);$q->execute($args);return $q;}
 private function ids(array $s):array{return [$s['applicationId'],$s['workspaceId'],$s['contactId'],$s['taskId']];}
 private function stamp(?string $v):?string{return $v===null?null:($this->driver==='mysql'?(new DateTimeImmutable($v))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.v'):$v);}
 private function iso(?string $v):?string{return $v===null?null:(new DateTimeImmutable($v,new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');}
 private function tx(\Closure $work):array{
  $ownsTransaction=!$this->db->inTransaction();
  if($ownsTransaction)$this->db->beginTransaction();
  try{$r=$work();if($ownsTransaction)$this->db->commit();return $r;}catch(Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 private function parent(array $s):void{
  if($this->q("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",array_slice($this->ids($s),0,3))->fetchColumn()===false)throw new RuntimeException('CRM active contact required');
 }
 private function staff(array $s,string $id):void{
  if($this->q('SELECT staff_id FROM crm_staff_memberships WHERE application_id=? AND workspace_id=? AND staff_id=? AND active=true FOR UPDATE',[$s['applicationId'],$s['workspaceId'],$id])->fetchColumn()===false)throw new RuntimeException('CRM active staff required');
 }
 private function row(array $a):array{
  return ['applicationId'=>$a['application_id'],'workspaceId'=>$a['workspace_id'],'contactId'=>$a['contact_id'],'taskId'=>$a['task_id'],'actorId'=>$a['actor_id'],'assigneeId'=>$a['assignee_id'],'envelope'=>json_decode($a['envelope'],true,16,JSON_THROW_ON_ERROR),'status'=>$a['status'],'revision'=>(int)$a['revision'],'dueAt'=>$this->iso($a['due_at']),'reminderAt'=>$this->iso($a['reminder_at']),'createdAt'=>$this->iso($a['created_at']),'updatedAt'=>$this->iso($a['updated_at'])];
 }
 private function read(array $s):array{
  $a=$this->q('SELECT * FROM crm_tasks WHERE '.self::WHERE_TASK,$this->ids($s))->fetch(PDO::FETCH_ASSOC);
  if($a===false)throw new RuntimeException('CRM task missing');return $this->row($a);
 }
 private function reminders(array $s,array $r):void{
  $this->q("UPDATE crm_task_reminders SET state='cancelled' WHERE application_id=? AND workspace_id=? AND task_id=? AND state='pending'",[$s['applicationId'],$s['workspaceId'],$s['taskId']]);
  if($r['status']==='open'&&$r['reminderAt']!==null)$this->q("INSERT INTO crm_task_reminders(application_id,workspace_id,task_id,task_revision,assignee_id,scheduled_at,state) VALUES(?,?,?,?,?,?,'pending')",[$s['applicationId'],$s['workspaceId'],$s['taskId'],$r['revision'],$r['assigneeId'],$this->stamp($r['reminderAt'])]);
 }
 private function audit(array $s,array $r):void{
  $this->q("INSERT INTO crm_task_audit(application_id,workspace_id,task_id,actor_id,action,status,revision,occurred_at) VALUES(?,?,?,?,?,?,?,{$this->clock})",[$s['applicationId'],$s['workspaceId'],$s['taskId'],$s['actorId'],$s['action'],$r['status'],$r['revision']]);
 }
 public function insert(array $s,array $r):array{return $this->tx(function()use($s,$r){
  $this->parent($s);$this->staff($s,$r['assigneeId']);
  $this->q("INSERT INTO crm_tasks(application_id,workspace_id,contact_id,task_id,actor_id,assignee_id,envelope,status,due_at,reminder_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'open',?,?,1,?,?)",[...$this->ids($s),$s['actorId'],$r['assigneeId'],json_encode($r['envelope'],JSON_THROW_ON_ERROR),$this->stamp($r['dueAt']),$this->stamp($r['reminderAt']),$this->stamp($r['createdAt']),$this->stamp($r['createdAt'])]);
  $result=$this->read($s);$this->audit($s,$result);$this->reminders($s,$result);return $result;
 });}
 public function update(array $s,int $expected,array $r):array{return $this->tx(function()use($s,$expected,$r){
  $this->parent($s);
  $old=$this->q('SELECT revision,status FROM crm_tasks WHERE '.self::WHERE_TASK.' FOR UPDATE',$this->ids($s))->fetch(PDO::FETCH_ASSOC);
  if($old===false||(int)$old['revision']!==$expected||$old['status']!=='open')throw new RuntimeException('CRM task revision or state conflict');
  if($s['action']==='task.update'){
   $this->staff($s,$r['assigneeId']);
   $this->q('UPDATE crm_tasks SET assignee_id=?,envelope=?,due_at=?,reminder_at=?,updated_at=?,revision=revision+1 WHERE '.self::WHERE_TASK,[$r['assigneeId'],json_encode($r['envelope'],JSON_THROW_ON_ERROR),$this->stamp($r['dueAt']),$this->stamp($r['reminderAt']),$this->stamp($r['updatedAt']),...$this->ids($s)]);
  }else{
   $status=match($s['action']){'task.complete'=>'completed','task.cancel'=>'cancelled',default=>throw new RuntimeException('Invalid CRM task transition')};
   if($r['status']!==$status)throw new RuntimeException('Invalid CRM task transition');
   $this->q('UPDATE crm_tasks SET status=?,updated_at=?,revision=revision+1 WHERE '.self::WHERE_TASK,[$status,$this->stamp($r['updatedAt']),...$this->ids($s)]);
  }
  $result=$this->read($s);$this->audit($s,$result);$this->reminders($s,$result);return $result;
 });}
 public function get(array $s):?array{
  $a=$this->q("SELECT t.* FROM crm_tasks t JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE t.application_id=? AND t.workspace_id=? AND t.contact_id=? AND t.task_id=? AND c.status='active'",$this->ids($s))->fetch(PDO::FETCH_ASSOC);
  return $a===false?null:$this->row($a);
 }
}
