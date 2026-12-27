<?php
declare(strict_types=1);
namespace SharedPlatform\MaintenanceBarrier;
use PDO;
use RuntimeException;
use Throwable;
/** MySQL 8/InnoDB transaction-bound barrier. The callback and writers must share this PDO. */
final class PdoMysqlMaintenanceBarrier{
 public function __construct(private PDO $db,private \Closure $authorize){if($db->getAttribute(PDO::ATTR_DRIVER_NAME)!=='mysql'||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported maintenance PDO configuration');}
 public function withSharedTransaction(array $scope,\Closure $work):mixed{
  foreach(['applicationId','workspaceId']as$field){$value=$scope[$field]??null;if(!is_string($value)||$value===''||strlen($value)>128||preg_match('/[^\x21-\x7e]/',$value))throw new RuntimeException('Invalid maintenance scope');}
  if(($this->authorize)($scope+['action'=>'maintenance.shared'])!==true)throw new RuntimeException('Maintenance denied');
  if($this->db->inTransaction())throw new RuntimeException('Maintenance requires an outer transaction boundary');
  $this->db->beginTransaction();
  try{$q=$this->db->prepare('SELECT application_id FROM shared_maintenance_scope WHERE application_id=? AND workspace_id=? FOR SHARE NOWAIT');$q->execute([$scope['applicationId'],$scope['workspaceId']]);if($q->fetchColumn()===false)throw new RuntimeException('Maintenance scope not provisioned');$result=$work();$this->db->commit();return$result;}catch(Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw$e;}
 }
}
