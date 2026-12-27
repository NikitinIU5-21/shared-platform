<?php
declare(strict_types=1);
namespace SharedPlatform\MaintenanceBarrier;
use PDO;
use RuntimeException;
use Throwable;
/** Idempotently provisions an application/workspace barrier scope on the workspace lifecycle PDO. */
final class PdoMaintenanceScopeProvisioner{
 private string $driver;
 public function __construct(private PDO $db){
  $this->driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if(!in_array($this->driver,['mysql','pgsql'],true)||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported maintenance scope PDO configuration');
 }
 public function provision(string $applicationId,string $workspaceId):void{
  foreach([$applicationId,$workspaceId] as $v)if($v===''||strlen($v)>128||preg_match('/[^\x21-\x7e]/',$v))throw new RuntimeException('Invalid maintenance scope');
  $ownsTransaction=!$this->db->inTransaction();
  if($ownsTransaction)$this->db->beginTransaction();
  try{
   $sql=$this->driver==='mysql'
    ?'INSERT INTO shared_maintenance_scope(application_id,workspace_id) VALUES(?,?) ON DUPLICATE KEY UPDATE application_id=VALUES(application_id)'
    :'INSERT INTO shared_maintenance_scope(application_id,workspace_id) VALUES(?,?) ON CONFLICT(application_id,workspace_id) DO NOTHING';
   $q=$this->db->prepare($sql);$q->execute([$applicationId,$workspaceId]);
   if($ownsTransaction)$this->db->commit();
  }catch(Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
}
