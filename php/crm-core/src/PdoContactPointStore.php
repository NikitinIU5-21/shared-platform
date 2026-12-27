<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
final class PdoContactPointStore {
 private string $driver;
 public function __construct(private \PDO $db){
  $this->driver=$db->getAttribute(\PDO::ATTR_DRIVER_NAME);
  if(!in_array($this->driver,['pgsql','mysql'],true))throw new \InvalidArgumentException('Unsupported database');
  $db->setAttribute(\PDO::ATTR_ERRMODE,\PDO::ERRMODE_EXCEPTION);
 }
 private function query(string $sql,array $args):\PDOStatement{$q=$this->db->prepare($sql);$q->execute($args);return $q;}
 private function keys(array $s):array{return [$s['applicationId'],$s['workspaceId'],$s['contactId'],$s['pointId'],$s['kind']];}
 private function stamp(string $v):string{return (new \DateTimeImmutable($v))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v').($this->driver==='pgsql'?'+00':'');}
 public function get(array $s):?array{
  $r=$this->query("SELECT p.* FROM crm_contact_points p JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE p.application_id=? AND p.workspace_id=? AND p.contact_id=? AND p.point_id=? AND p.kind=? AND c.status='active'",$this->keys($s))->fetch(\PDO::FETCH_ASSOC);
  if($r===false)return null;
  $date=fn($v)=>(new \DateTimeImmutable($v,new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
  return ['pointId'=>$r['point_id'],'contactId'=>$r['contact_id'],'kind'=>$r['kind'],'envelope'=>json_decode($r['envelope'],true,16,JSON_THROW_ON_ERROR),'revision'=>(int)$r['revision'],'verificationState'=>$r['verification_state'],'createdAt'=>$date($r['created_at']),'updatedAt'=>$date($r['updated_at'])];
 }
 private function mutate(array $s,string $action,\Closure $work):array{
  $ownsTransaction=!$this->db->inTransaction();
  if($ownsTransaction)$this->db->beginTransaction();
  try{
   if($this->query("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",array_slice($this->keys($s),0,3))->fetchColumn()===false)throw new \RuntimeException('Contact unavailable');
   if($work()->rowCount()!==1)throw new \RuntimeException('Contact point conflict');
   $r=$this->get($s)??throw new \RuntimeException('Missing contact point');
   $clock=$this->driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
   $this->query("INSERT INTO crm_contact_point_audit(application_id,workspace_id,point_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,$clock)",[$s['applicationId'],$s['workspaceId'],$s['pointId'],$s['actorId'],$action,$r['revision']]);
   if($ownsTransaction)$this->db->commit();return $r;
  }catch(\Throwable $e){if($ownsTransaction&&$this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 public function insert(array $s,array $r):array{
  $stamp=$this->stamp($r['createdAt']);
  return $this->mutate($s,'contactPoint.create',fn()=>$this->query("INSERT INTO crm_contact_points(application_id,workspace_id,contact_id,point_id,kind,envelope,verification_state,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,'unverified',1,?,?)",[...$this->keys($s),json_encode($r['envelope'],JSON_THROW_ON_ERROR),$stamp,$stamp]));
 }
 public function update(array $s,int $revision,array $patch):array{
  return $this->mutate($s,'contactPoint.update',fn()=>$this->query("UPDATE crm_contact_points SET envelope=?,verification_state='unverified',revision=revision+1,updated_at=? WHERE application_id=? AND workspace_id=? AND contact_id=? AND point_id=? AND kind=? AND revision=?",[json_encode($patch['envelope'],JSON_THROW_ON_ERROR),$this->stamp($patch['updatedAt']),...$this->keys($s),$revision]));
 }
}
