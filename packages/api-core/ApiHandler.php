<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
final class ApiError extends \RuntimeException {
 public function __construct(public readonly int $status, public readonly string $errorCode){parent::__construct($errorCode);}
}
final class ApiHandler {
 private array $routes=[];
 public function __construct(private \Closure $authenticate,private \Closure $authorize,array $routes,private ?\Closure $rateGuard=null){
 foreach($routes as $r){
 if(!preg_match('~^/v[1-9][0-9]*/[a-zA-Z0-9/_-]+$~D',$r['path']??'')||!in_array($r['method']??null,['GET','POST','PUT','PATCH','DELETE'],true)||!is_callable($r['validate']??null)||!is_callable($r['handle']??null)||!is_string($r['permission']??null)||trim($r['permission'])==='')throw new \InvalidArgumentException('Invalid route');
 $key=$r['method'].' '.$r['path'];if(isset($this->routes[$key]))throw new \InvalidArgumentException('Duplicate route');$this->routes[$key]=$r;
 }}
 public function dispatch(array $request):array{
 try{
 $route=$this->routes[($request['method']??'').' '.($request['path']??'')]??null;if(!$route)throw new ApiError(404,'not_found');
 $scope=($this->authenticate)($request);$trusted=[];
 foreach(['applicationId','workspaceId','actorId'] as $k){if(!is_string($scope[$k]??null)||trim($scope[$k])==='')throw new ApiError(401,'unauthenticated');$trusted[$k]=$scope[$k];}
 if($this->rateGuard!==null)($this->rateGuard)($trusted);
 if(($this->authorize)($trusted,$route['permission'])!==true)throw new ApiError(403,'forbidden');
 try{$input=($route['validate'])($request['body']??null,$request['query']??null);}catch(\Throwable){throw new ApiError(400,'invalid_request');}
 return ['status'=>200,'body'=>['data'=>($route['handle'])($trusted,$input)]];
 }catch(\Throwable $e){$safe=$e instanceof ApiError&&in_array($e->status,[400,401,403,404,409,429],true)&&preg_match('/^[a-z_]{1,40}$/D',$e->errorCode);return ['status'=>$safe?$e->status:500,'body'=>['error'=>['code'=>$safe?$e->errorCode:'internal_error']]];}
 }
}
