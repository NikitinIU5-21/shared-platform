<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use PDO;
use Closure;
use RuntimeException;
use Throwable;
final class PdoTaskReminderStore {
 private string $clock;
 public function __construct(private PDO $db){
  $driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if(!in_array($driver,['pgsql','mysql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported CRM PDO configuration');
  $this->clock=$driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
 }
 private function q(string $sql,array $args):\PDOStatement{$q=$this->db->prepare($sql);$q->execute($args);return $q;}
 public function withDueReminder(array $s,Closure $dispatch):array{
  $ownsTransaction=!$this->db->inTransaction();
  if($ownsTransaction)$this->db->beginTransaction();
  try{
   $args=[$s['applicationId'],$s['workspaceId']];$clock=$this->clock;
   $c=$this->q("SELECT r.task_id,r.task_revision,t.contact_id FROM crm_task_reminders r JOIN crm_tasks t USING(application_id,workspace_id,task_id) WHERE r.application_id=? AND r.workspace_id=? AND r.state='pending' AND r.scheduled_at<=$clock ORDER BY r.scheduled_at,r.task_id,r.task_revision LIMIT 1",$args)->fetch(PDO::FETCH_ASSOC);
   $processed=false;
   if($c!==false){
    $parent=$this->q('SELECT status FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? FOR UPDATE',[...$args,$c['contact_id']])->fetchColumn();
    $t=$this->q('SELECT * FROM crm_tasks WHERE application_id=? AND workspace_id=? AND task_id=? FOR UPDATE',[...$args,$c['task_id']])->fetch(PDO::FETCH_ASSOC);
    $active=$t===false?false:$this->q('SELECT active FROM crm_staff_memberships WHERE application_id=? AND workspace_id=? AND staff_id=? FOR UPDATE',[...$args,$t['assignee_id']])->fetchColumn();
    $key=[...$args,$c['task_id'],$c['task_revision']];
    $where='application_id=? AND workspace_id=? AND task_id=? AND task_revision=?';
    $r=$this->q("SELECT * FROM crm_task_reminders WHERE $where AND state='pending' AND scheduled_at<=$clock FOR UPDATE",$key)->fetch(PDO::FETCH_ASSOC);
    if($r!==false){
     $valid=$parent==='active'&&$t!==false&&$t['status']==='open'&&(string)$t['revision']===(string)$r['task_revision']&&$t['assignee_id']===$r['assignee_id']&&in_array($active,[true,1,'1','t'],true);
     if($valid){
      if($dispatch(['applicationId'=>$r['application_id'],'workspaceId'=>$r['workspace_id'],'taskId'=>$r['task_id'],'taskRevision'=>(int)$r['task_revision'],'assigneeId'=>$r['assignee_id'],'state'=>$r['state']])!==true)throw new RuntimeException('CRM reminder dispatch failed');
      $this->q("UPDATE crm_task_reminders SET state='queued',queued_at=$clock WHERE $where",$key);$processed=true;
     }else $this->q("UPDATE crm_task_reminders SET state='cancelled' WHERE $where",$key);
    }
   }
   if($ownsTransaction)$this->db->commit();return ['processed'=>$processed];
  }catch(Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
}
