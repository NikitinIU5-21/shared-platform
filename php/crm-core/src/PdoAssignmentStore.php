<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use PDO;
use RuntimeException;
use Throwable;
final class PdoAssignmentStore {
 private string $clock;
 public function __construct(private PDO $db){
  $driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if(!in_array($driver,['pgsql','mysql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported CRM PDO configuration');
  $this->clock=$driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
 }
 private function query(string $sql,array $args): \PDOStatement {
  $q=$this->db->prepare($sql);$q->execute($args);return $q;
 }
 public function setAssignment(array $s):array {
  $ownsTransaction=!$this->db->inTransaction();
  $ids=[$s['applicationId'],$s['workspaceId'],$s['contactId']];
  if($ownsTransaction)$this->db->beginTransaction();
  try{
   if(!$this->query("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",$ids)->fetchColumn())throw new RuntimeException('CRM active contact required');
   if($s['assigneeId']!==null&&!$this->query('SELECT staff_id FROM crm_staff_memberships WHERE application_id=? AND workspace_id=? AND staff_id=? AND active=true FOR UPDATE',[$ids[0],$ids[1],$s['assigneeId']])->fetchColumn())throw new RuntimeException('CRM active staff required');
   $current=$this->query('SELECT revision FROM crm_contact_assignments WHERE application_id=? AND workspace_id=? AND contact_id=? FOR UPDATE',$ids)->fetchColumn();
   $revision=$current===false?0:(int)$current;
   if($revision!==$s['expectedRevision'])throw new RuntimeException('CRM assignment revision conflict');
   $next=$revision+1;$clock=$this->clock;
   if($current===false)$this->query("INSERT INTO crm_contact_assignments(application_id,workspace_id,contact_id,assignee_id,revision,updated_at) VALUES(?,?,?,?,?,$clock)",[...$ids,$s['assigneeId'],$next]);
   else $this->query("UPDATE crm_contact_assignments SET assignee_id=?,revision=?,updated_at=$clock WHERE application_id=? AND workspace_id=? AND contact_id=?",[$s['assigneeId'],$next,...$ids]);
   $this->query("INSERT INTO crm_assignment_audit(application_id,workspace_id,contact_id,actor_id,assignee_id,revision,occurred_at) VALUES(?,?,?,?,?,?,$clock)",[...$ids,$s['actorId'],$s['assigneeId'],$next]);
   if($ownsTransaction)$this->db->commit();
   return ['applicationId'=>$ids[0],'workspaceId'=>$ids[1],'contactId'=>$ids[2],'assigneeId'=>$s['assigneeId'],'revision'=>$next];
  }catch(Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
}
