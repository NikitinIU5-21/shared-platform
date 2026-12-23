<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
final class PdoContactStore implements ContactStore {
 private string $driver;
 public function __construct(private \PDO $db){
  $this->driver=$db->getAttribute(\PDO::ATTR_DRIVER_NAME);
  if(!in_array($this->driver,['mysql','pgsql'],true))throw new \InvalidArgumentException('Unsupported database');
  $db->setAttribute(\PDO::ATTR_ERRMODE,\PDO::ERRMODE_EXCEPTION);
 }
 private function query(string $sql,array $args):\PDOStatement{$q=$this->db->prepare($sql);$q->execute($args);return $q;}
 private function keys(array $s,string $id):array{return [$s['applicationId'],$s['workspaceId'],$id];}
 private function stamp(string $v):string{return (new \DateTimeImmutable($v))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v').($this->driver==='pgsql'?'+00':'');}
 private function row(array $r):array{
  $date=fn($v)=>(new \DateTimeImmutable($v,new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
  return ['applicationId'=>$r['application_id'],'workspaceId'=>$r['workspace_id'],'id'=>$r['contact_id'],'displayName'=>$r['display_name'],'status'=>$r['status'],'revision'=>(int)$r['revision'],'createdAt'=>$date($r['created_at']),'updatedAt'=>$date($r['updated_at'])];
 }
 private function mutate(array $s,string $action,\Closure $work):array{
  if($this->db->inTransaction())throw new \RuntimeException('Dedicated transaction required');
  $this->db->beginTransaction();
  try{
   $r=$work();
   $clock=$this->driver==='mysql'?'UTC_TIMESTAMP(3)':'CURRENT_TIMESTAMP';
   $this->query("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,$clock)",[...$this->keys($s,$r['id']),$s['actorId'],$action,$r['revision']]);
   $this->db->commit();return $r;
  }catch(\Throwable $e){if($this->db->inTransaction())$this->db->rollBack();throw $e;}
 }
 public function create(array $s,array $c):array{return $this->mutate($s,'contact.create',function()use($s,$c){
  $this->query('INSERT INTO crm_contacts(application_id,workspace_id,contact_id,display_name,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[...$this->keys($s,$c['id']),$c['displayName'],$c['status'],$c['revision'],$this->stamp($c['createdAt']),$this->stamp($c['updatedAt'])]);
  return $this->get($s,$c['id'])??throw new \RuntimeException('Missing contact');
 });}
 public function get(array $s,string $id):?array{$r=$this->query('SELECT * FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=?',$this->keys($s,$id))->fetch(\PDO::FETCH_ASSOC);return $r===false?null:$this->row($r);}
 public function update(array $s,string $id,int $revision,array $patch):array{
  $archive=($patch['status']??null)==='archived';
  return $this->mutate($s,$archive?'contact.archive':'contact.update',function()use($s,$id,$revision,$patch,$archive){
   $set=$archive?"status='archived'":"display_name=?";
   $args=$archive?[]:[$patch['displayName']];
   $q=$this->query("UPDATE crm_contacts SET $set,updated_at=?,revision=revision+1 WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=? AND status='active'",[...$args,$this->stamp($patch['updatedAt']),...$this->keys($s,$id),$revision]);
   if($q->rowCount()!==1)throw new \RuntimeException('Contact conflict');
   return $this->get($s,$id)??throw new \RuntimeException('Missing contact');
  });
 }
 public function list(array $s,?string $after,int $limit):array{
  if($limit<1||$limit>100)throw new \InvalidArgumentException('Invalid limit');
  $sql='SELECT * FROM crm_contacts WHERE application_id=? AND workspace_id=?';$args=[$s['applicationId'],$s['workspaceId']];
  if($after!==null){$sql.=' AND contact_id>?';$args[]=$after;}
  $rows=$this->query($sql.' ORDER BY contact_id LIMIT '.($limit+1),$args)->fetchAll(\PDO::FETCH_ASSOC);
  $done=count($rows)<=$limit;$entries=array_map(fn($r)=>$this->row($r),array_slice($rows,0,$limit));
  return ['entries'=>$entries,'done'=>$done,'nextAfter'=>$done?null:$entries[count($entries)-1]['id']];
 }
}
