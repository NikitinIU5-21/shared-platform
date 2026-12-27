<?php
declare(strict_types=1);
namespace SharedPlatform\MaintenanceBarrier;
use PDO;
use RuntimeException;
use Throwable;
/** MySQL 8/InnoDB transaction-bound barrier. The callback and writers must share this PDO. */
final class PdoMysqlMaintenanceBarrier{
 public function __construct(private PDO $db,private \Closure $authorize){
  if($db->getAttribute(PDO::ATTR_DRIVER_NAME)!=='mysql'||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported maintenance PDO configuration');
 }
 private function run(array $scope,\Closure $work,bool $exclusive):mixed{
  foreach(['applicationId','workspaceId'] as $field){$v=$scope[$field]??null;if(!is_string($v)||$v===''||strlen($v)>128||preg_match('/[^\x21-\x7e]/',$v))throw new RuntimeException('Invalid maintenance scope');}
  if(($this->authorize)(array_replace($scope,['action'=>$exclusive?'maintenance.exclusive':'maintenance.shared']))!==true)throw new RuntimeException('Maintenance denied');
  if($this->db->inTransaction())throw new RuntimeException('Maintenance requires an outer transaction boundary');
  $this->db->beginTransaction();
  try{
   $lock=$exclusive?'FOR UPDATE NOWAIT':'FOR SHARE NOWAIT';
   $q=$this->db->prepare('SELECT application_id FROM shared_maintenance_scope WHERE application_id=? AND workspace_id=? '.$lock);
   $q->execute([$scope['applicationId'],$scope['workspaceId']]);
   if($q->fetchColumn()===false)throw new RuntimeException('Maintenance scope not provisioned');
   $result=$work();$this->db->commit();return $result;
  }catch(Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 public function withSharedTransaction(array $scope,\Closure $work):mixed{return $this->run($scope,$work,false);}
 public function withExclusiveTransaction(array $scope,\Closure $work):mixed{return $this->run($scope,$work,true);}
}
