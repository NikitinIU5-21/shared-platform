<?php
declare(strict_types=1);
namespace SharedPlatform\MaintenanceBarrier;
use PDO;
use RuntimeException;
use Throwable;
/** PostgreSQL transaction-scoped advisory-lock barrier. Work must use this PDO. */
final class PdoPostgresMaintenanceBarrier{
 public function __construct(private PDO $db,private \Closure $authorize){
  if($db->getAttribute(PDO::ATTR_DRIVER_NAME)!=='pgsql'||$db->getAttribute(PDO::ATTR_ERRMODE)!==PDO::ERRMODE_EXCEPTION)throw new RuntimeException('Unsupported maintenance PDO configuration');
 }
 private function run(array $scope,\Closure $work,bool $exclusive):mixed{
  foreach(['applicationId','workspaceId'] as $field){$v=$scope[$field]??null;if(!is_string($v)||$v===''||strlen($v)>128||preg_match('/[^\x21-\x7e]/',$v))throw new RuntimeException('Invalid maintenance scope');}
  if(($this->authorize)(array_replace($scope,['action'=>$exclusive?'maintenance.exclusive':'maintenance.shared']))!==true)throw new RuntimeException('Maintenance denied');
  if($this->db->inTransaction())throw new RuntimeException('Maintenance requires an outer transaction boundary');
  $this->db->beginTransaction();
  try{
   $key=json_encode(['shared-maintenance-v1',$scope['applicationId'],$scope['workspaceId']],JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);
   $sql=$exclusive?'SELECT pg_try_advisory_xact_lock(hashtextextended(?,0))':'SELECT pg_try_advisory_xact_lock_shared(hashtextextended(?,0))';
   $q=$this->db->prepare($sql);$q->execute([$key]);$ok=$q->fetchColumn();
   if(!in_array($ok,[true,1,'1','t'],true))throw new RuntimeException('Maintenance busy');
   $result=$work();$this->db->commit();return $result;
  }catch(Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 public function withSharedTransaction(array $scope,\Closure $work):mixed{return $this->run($scope,$work,false);}
 public function withExclusiveTransaction(array $scope,\Closure $work):mixed{return $this->run($scope,$work,true);}
}
