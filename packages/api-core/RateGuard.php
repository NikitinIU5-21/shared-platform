<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
require_once __DIR__.'/ApiHandler.php';
// Inject the existing application-scoped Security Core limiter.
final class RateGuard {
 public function __construct(private string $applicationId,private \Closure $consume,private int $limit,private int $windowSeconds){
 if($applicationId===''||$limit<1||$limit>1000000||$windowSeconds<1||$windowSeconds>86400)throw new \InvalidArgumentException('Invalid rate policy');
 }
 public function __invoke(array $scope):array{
 if(($scope['applicationId']??null)!==$this->applicationId)throw new ApiError(403,'forbidden');
 $identity=json_encode([$scope['workspaceId'],$scope['actorId']],JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_LINE_TERMINATORS|JSON_THROW_ON_ERROR);
 $result=($this->consume)(['scope'=>'api.request','identity'=>$identity,'limit'=>$this->limit,'windowSeconds'=>$this->windowSeconds]);
 if(!is_array($result)||!is_bool($result['allowed']??null))throw new \RuntimeException('Invalid rate limiter result');
 if(!$result['allowed'])throw new ApiError(429,'rate_limited');
 return $result;
 }
}
