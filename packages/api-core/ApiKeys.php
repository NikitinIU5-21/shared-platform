<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
final class ApiKeys {
 public function __construct(private string $applicationId,private object $store,private \Closure $authorize,private \Closure $now){if($applicationId==='')throw new \InvalidArgumentException('Invalid key configuration');}
 private function scope(array $ctx,string $action):array{
 foreach(['workspaceId','actorId'] as $k)if(!is_string($ctx[$k]??null)||trim($ctx[$k])==='')throw new \RuntimeException('forbidden');
 $s=['applicationId'=>$this->applicationId,'workspaceId'=>$ctx['workspaceId'],'actorId'=>$ctx['actorId']];
 if(($this->authorize)($s,$action)!==true)throw new \RuntimeException('forbidden');return $s;
 }
 public function issue(array $ctx,array $permissions,int $expiresAt):array{
 $s=$this->scope($ctx,'api_key.issue');
 if(!$permissions||$expiresAt<=($this->now)())throw new \InvalidArgumentException('Invalid key policy');
 foreach($permissions as $p){if(!is_string($p)||trim($p)==='')throw new \InvalidArgumentException('Invalid key policy');if(($this->authorize)($s,$p)!==true)throw new \RuntimeException('forbidden');}
 $id=bin2hex(random_bytes(16));$secret=bin2hex(random_bytes(32));
 $this->store->insert($s,['id'=>$id,'digest'=>hash('sha256',$secret),'permissions'=>array_values(array_unique($permissions)),'expiresAt'=>$expiresAt,'actorId'=>$s['actorId']]);
 return ['id'=>$id,'key'=>$id.'.'.$secret,'expiresAt'=>$expiresAt];
 }
 public function revoke(array $ctx,string $id):mixed{return $this->store->revoke($this->scope($ctx,'api_key.revoke'),$id);}
 public function verify(string $workspaceId,string $key,string $permission):?array{
 if($workspaceId===''||!preg_match('/^[a-f0-9]{32}\.[a-f0-9]{64}$/D',$key))return null;
 [$id,$secret]=explode('.',$key);$s=['applicationId'=>$this->applicationId,'workspaceId'=>$workspaceId];$row=$this->store->get($s,$id);
 if(!$row||!empty($row['revoked'])||$row['expiresAt']<=($this->now)()||!in_array($permission,$row['permissions'],true)||!hash_equals($row['digest'],hash('sha256',$secret)))return null;
 return $s+['actorId'=>$row['actorId'],'keyId'=>$id];
 }
}
