<?php
declare(strict_types=1);
namespace SharedPlatform\Crm;
final class ProtectedContactStore implements ContactStore {
 public function __construct(private ContactStore $store,private \Closure $seal,private \Closure $open){}
 private function decode(array $s,?array $row):?array{
  if($row===null)return null;
  if(($row['applicationId']??null)!==$s['applicationId']||($row['workspaceId']??null)!==$s['workspaceId'])throw new \RuntimeException('CRM contact scope mismatch');
  $row['displayName']=($this->open)($s,$row['id'],$row['displayName']);return $row;
 }
 public function create(array $s,array $row):array{
  $row['displayName']=($this->seal)($s,$row['id'],$row['displayName']);
  return $this->decode($s,$this->store->create($s,$row));
 }
 public function get(array $s,string $id):?array{
  $row=$this->store->get($s,$id);
  if($row!==null&&$row['id']!==$id)throw new \RuntimeException('CRM contact mismatch');
  return $this->decode($s,$row);
 }
 public function update(array $s,string $id,int $revision,array $patch):array{
  if(array_key_exists('displayName',$patch))$patch['displayName']=($this->seal)($s,$id,$patch['displayName']);
  $row=$this->store->update($s,$id,$revision,$patch);
  if($row['id']!==$id)throw new \RuntimeException('CRM contact mismatch');
  return $this->decode($s,$row);
 }
 public function list(array $s,?string $after,int $limit):array{
  $page=$this->store->list($s,$after,$limit);
  $page['entries']=array_map(fn($row)=>$this->decode($s,$row),$page['entries']);return $page;
 }
}
