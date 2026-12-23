<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
// Inject existing Security Core envelope operations; no independent cryptography.
final class ProviderSecrets {
 public function __construct(private string $applicationId,private \Closure $resolveKey,private \Closure $encryptBytes,private \Closure $decryptBytes){if($applicationId==='')throw new \InvalidArgumentException('Invalid secret configuration');}
 private function context(string $workspaceId,string $provider):array{
 if(!preg_match('/^[a-z][a-z0-9_-]{0,63}$/D',$provider))throw new \InvalidArgumentException('Invalid provider');
 return ['applicationId'=>$this->applicationId,'ownerId'=>$workspaceId,'objectId'=>'api-provider:'.$provider];
 }
 public function seal(string $workspaceId,string $provider,string $keyId,string $token):array{
 if($token===''||strlen($token)>16384)throw new \InvalidArgumentException('Invalid token');
 $context=$this->context($workspaceId,$provider);
 try{return ($this->encryptBytes)($token,['key'=>($this->resolveKey)($keyId),'keyId'=>$keyId,'context'=>$context]);}catch(\Throwable){throw new \RuntimeException('provider_secret_unavailable');}
 }
 public function open(string $workspaceId,string $provider,array $envelope):string{
 try{$context=$this->context($workspaceId,$provider);$keyId=$envelope['keyId'];return ($this->decryptBytes)($envelope,['key'=>($this->resolveKey)($keyId),'keyId'=>$keyId,'context'=>$context]);}catch(\Throwable){throw new \RuntimeException('provider_secret_unavailable');}
 }
}
