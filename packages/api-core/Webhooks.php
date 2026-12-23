<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
final class Webhooks {
 public function __construct(private string $applicationId,private string $provider,private \Closure $resolveSecret,private object $store,private \Closure $handle,private \Closure $now,private int $toleranceSeconds=300){
 if($applicationId===''||$provider===''||$toleranceSeconds<1||$toleranceSeconds>900)throw new \InvalidArgumentException('Invalid webhook configuration');
 }
 public function receive(string $workspaceId,string $eventId,int $timestamp,string $signature,string $body):mixed{
 if($workspaceId===''||!preg_match('/^[a-zA-Z0-9_-]{1,128}$/D',$eventId)||abs(($this->now)()-$timestamp)>$this->toleranceSeconds||!preg_match('/^[a-f0-9]{64}$/D',$signature)||strlen($body)>1048576)throw new \RuntimeException('invalid_webhook');
 $scope=['applicationId'=>$this->applicationId,'workspaceId'=>$workspaceId,'provider'=>$this->provider];
 $secret=($this->resolveSecret)($scope);if(!is_string($secret)||strlen($secret)<32)throw new \RuntimeException('webhook_unavailable');
 $prefix=json_encode([1,$this->applicationId,$workspaceId,$this->provider,$eventId,$timestamp],JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_LINE_TERMINATORS|JSON_THROW_ON_ERROR)."\n";
 if(!hash_equals(hash_hmac('sha256',$prefix.$body,$secret),$signature))throw new \RuntimeException('invalid_webhook');
 return $this->store->processOnce($scope+['eventId'=>$eventId],fn($tx)=>($this->handle)(['scope'=>$scope,'eventId'=>$eventId,'body'=>$body,'tx'=>$tx]));
 }
}
