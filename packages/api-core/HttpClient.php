<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
// Trusted transport must enforce timeout, TLS verification and disabled redirects.
final class HttpClient {
 private array $allowed=[];
 public function __construct(array $origins,private \Closure $transport,private int $timeoutMs=15000,private int $retries=1){
 if(!$origins||$timeoutMs<1||$timeoutMs>120000||$retries<0||$retries>3)throw new \InvalidArgumentException('Invalid HTTP configuration');
 foreach($origins as $origin){$parsed=$this->origin($origin);if($origin!==$parsed&&$origin!==$parsed.'/')throw new \InvalidArgumentException('Invalid origin');$this->allowed[$parsed]=true;}
 }
 private function origin(string $url):string{
 if(preg_match('/[\\\\\x00-\x20\x7f]/',$url))throw new \RuntimeException('destination_denied');
 $p=parse_url($url);
 if(!$p||($p['scheme']??'')!=='https'||!isset($p['host'])||isset($p['user'])||isset($p['pass'])||isset($p['fragment'])||!preg_match('/^[a-zA-Z0-9.-]+$/D',$p['host']))throw new \RuntimeException('destination_denied');
 return 'https://'.strtolower($p['host']).(isset($p['port'])&&$p['port']!==443?':'.$p['port']:'');
 }
 public function request(string $url,string $method='GET',array $headers=[],mixed $body=null):array{
 if(!isset($this->allowed[$this->origin($url)]))throw new \RuntimeException('destination_denied');
 if(!in_array($method,['GET','HEAD','POST','PUT','PATCH','DELETE'],true))throw new \InvalidArgumentException('Invalid method');
 $attempts=in_array($method,['GET','HEAD'],true)?$this->retries+1:1;
 for($i=0;$i<$attempts;$i++){
 try{$response=($this->transport)($url,['method'=>$method,'headers'=>$headers,'body'=>$body,'timeoutMs'=>$this->timeoutMs,'followRedirects'=>false,'verifyTls'=>true]);}catch(\Throwable){if($i+1===$attempts)throw new \RuntimeException('upstream_unavailable');continue;}
 $status=$response['status']??null;if(!is_int($status)||$status<100||$status>599)throw new \RuntimeException('upstream_unavailable');
 if($status>=300&&$status<400)throw new \RuntimeException('redirect_denied');
 if(in_array($status,[502,503,504],true)&&$i+1<$attempts)continue;
 return $response;
 }
 throw new \RuntimeException('upstream_unavailable');
 }
}
