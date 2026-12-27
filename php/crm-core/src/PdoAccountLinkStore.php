<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
use PDO;
use RuntimeException;
use Throwable;
final class PdoAccountLinkStore {
 public function __construct(private PDO $db) {
  if(!in_array($db->getAttribute(PDO::ATTR_DRIVER_NAME),['pgsql','mysql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('CRM PDO configuration invalid');
 }
 public function linkVerified(array $s): array {
  if($this->db->inTransaction())throw new RuntimeException('CRM requires independent transaction');
  $mysql=$this->db->getAttribute(PDO::ATTR_DRIVER_NAME)==='mysql';
  $ids=[$s['applicationId'],$s['workspaceId'],$s['contactId']];
  $this->db->beginTransaction();
  try {
   $q=$this->db->prepare("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE");
   $q->execute($ids);
   if($q->fetchColumn()===false)throw new RuntimeException('CRM active contact required');
   $q->closeCursor();
   $stamp=$mysql?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
   $q=$this->db->prepare("INSERT INTO crm_account_links(application_id,workspace_id,contact_id,account_id,evidence_id,actor_id,linked_at) VALUES(?,?,?,?,?,?,$stamp)");
   $q->execute([...$ids,$s['accountId'],$s['evidenceId'],$s['actorId']]);
   $q=$this->db->prepare('SELECT linked_at FROM crm_account_links WHERE application_id=? AND workspace_id=? AND contact_id=?');
   $q->execute($ids);
   $date=new \DateTimeImmutable((string)$q->fetchColumn(),new \DateTimeZone('UTC'));
   $row=['applicationId'=>$ids[0],'workspaceId'=>$ids[1],'contactId'=>$ids[2],'accountId'=>$s['accountId'],'linkedAt'=>$date->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z')];
   if($ownsTransaction)$this->db->commit();return $row;
  }catch(Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
}
