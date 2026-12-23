<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
use SharedPlatform\Security\Envelope;
// Reuse existing Security Core envelope operations.
final class ProviderSecrets {
 public function __construct(private string $applicationId,private \Closure $resolveKey){if($applicationId==='')throw new \InvalidArgumentException('Invalid secret configuration');}
 private function context(string $workspaceId,string $provider):array{
 if(!preg_match('/^[a-z][a-z0-9_-]{0,63}$/D',$provider))throw new \InvalidArgumentException('Invalid provider');
 return ['applicationId'=>$this->applicationId,'ownerId'=>$workspaceId,'objectId'=>'api-provider:'.$provider];
 }
 public function seal(string $workspaceId,string $provider,string $keyId,string $token):array{
 if($token===''||strlen($token)>16384)throw new \InvalidArgumentException('Invalid token');
 $context=$this->context($workspaceId,$provider);
 try{return Envelope::encrypt($token,($this->resolveKey)($keyId),$keyId,$context);}catch(\Throwable){throw new \RuntimeException('provider_secret_unavailable');}
 }
 public function open(string $workspaceId,string $provider,array $envelope):string{
 try{$context=$this->context($workspaceId,$provider);$keyId=$envelope['keyId'];return Envelope::decrypt($envelope,($this->resolveKey)($keyId),$keyId,$context);}catch(\Throwable){throw new \RuntimeException('provider_secret_unavailable');}
 }
}
