<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;

use PDO;
use InvalidArgumentException;
use RuntimeException;
use SharedPlatform\MaintenanceBarrier\PdoMysqlMaintenanceBarrier;
use SharedPlatform\MaintenanceBarrier\PdoPostgresMaintenanceBarrier;

/** Bounded data-only migration; the lease, CRM reads, CAS and audit share one PDO. */
final class PdoDisplayNameMigration {
 private PdoMysqlMaintenanceBarrier|PdoPostgresMaintenanceBarrier $barrier;
 private string $driver;
 public function __construct(private PDO $db,private DisplayNameCodec $codec,\Closure $authorize){
  $this->driver=$db->getAttribute(PDO::ATTR_DRIVER_NAME);
  $this->barrier=match($this->driver){
   'mysql'=>new PdoMysqlMaintenanceBarrier($db,$authorize),
   'pgsql'=>new PdoPostgresMaintenanceBarrier($db,$authorize),
   default=>throw new InvalidArgumentException('Unsupported migration database')
  };
 }
 private static function id(mixed $v):string{
  if(!is_string($v)||!preg_match('/\A[\x21-\x7e]{1,128}\z/D',$v))throw new InvalidArgumentException('Invalid migration identifier');
  return $v;
 }
 public function runBatch(array $scope,?string $after=null,int $limit=50):array{
  if($limit<1||$limit>100)throw new InvalidArgumentException('Invalid migration batch size');
  if($after!==null)self::id($after);
  $s=['applicationId'=>self::id($scope['applicationId']??null),'workspaceId'=>self::id($scope['workspaceId']??null),'actorId'=>self::id($scope['actorId']??null),'purpose'=>'crm.displayName.migration'];
  return $this->barrier->withExclusiveTransaction($s,function()use($s,$after,$limit){
   $page=(new PdoContactStore($this->db))->list($s,$after,$limit);
   $migrated=0;$verified=0;
   foreach($page['entries'] as $row){
    if($row['applicationId']!==$s['applicationId']||$row['workspaceId']!==$s['workspaceId'])throw new RuntimeException('CRM migration scope mismatch');
    $id=self::id($row['id']);$original=$row['displayName'];
    if(str_starts_with($original,'crm-name:v1:')){
     $this->codec->open($s,$id,$original);$verified++;continue;
    }
    $revision=$row['revision'];
    if($revision<1||$revision>=9007199254740991)throw new RuntimeException('Invalid migration revision');
    $sealed=$this->codec->seal($s,$id,$original);
    if($this->codec->open($s,$id,$sealed)!==$original)throw new RuntimeException('CRM migration verification failed');
    if(!$this->db->inTransaction())throw new RuntimeException('CRM maintenance transaction lost');
    $match=$this->driver==='mysql'?'BINARY display_name=BINARY ?':'display_name=?';
    $q=$this->db->prepare('UPDATE crm_contacts SET display_name=?,revision=revision+1 WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=? AND '.$match);
    $q->execute([$sealed,$s['applicationId'],$s['workspaceId'],$id,$revision,$original]);
    if($q->rowCount()!==1)throw new RuntimeException('CRM migration conflict');
    $clock=$this->driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
    $q=$this->db->prepare("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,'contact.update',?,$clock)");
    $q->execute([$s['applicationId'],$s['workspaceId'],$id,$s['actorId'],$revision+1]);
    $migrated++;
   }
   return ['migrated'=>$migrated,'verified'=>$verified,'done'=>$page['done'],'nextAfter'=>$page['nextAfter']];
  });
 }
}
