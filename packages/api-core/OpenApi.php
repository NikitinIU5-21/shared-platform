<?php
declare(strict_types=1);
namespace SharedPlatform\ApiCore;
final class OpenApi {
 public static function document(string $title,string $version,array $routes):array{
 if(trim($title)===''||trim($version)==='')throw new \InvalidArgumentException('Invalid OpenAPI configuration');
 $paths=[];$ids=[];
 foreach($routes as $r){
 $path=$r['path']??'';$method=$r['method']??'';$id=$r['operationId']??'';
 if(!preg_match('~^/v[1-9][0-9]*/[a-zA-Z0-9/_-]+$~D',$path)||!in_array($method,['GET','POST','PUT','PATCH','DELETE'],true)||!is_string($id)||trim($id)===''||isset($ids[$id])||!is_array($r['responseSchema']??null))throw new \InvalidArgumentException('Invalid OpenAPI route');
 $method=strtolower($method);if(isset($paths[$path][$method]))throw new \InvalidArgumentException('Duplicate route');$ids[$id]=true;
 $responses=['200'=>['description'=>'Success','content'=>['application/json'=>['schema'=>['type'=>'object','required'=>['data'],'properties'=>['data'=>$r['responseSchema']]]]]]];
 foreach([400,401,403,404,409,429,500] as $status)$responses[$status]=['description'=>'API error','content'=>['application/json'=>['schema'=>['$ref'=>'#/components/schemas/ApiError']]]];
 $op=['operationId'=>$id,'security'=>[['bearerAuth'=>[]]],'responses'=>$responses];
 if(isset($r['requestSchema']))$op['requestBody']=['required'=>true,'content'=>['application/json'=>['schema'=>$r['requestSchema']]]];
 $paths[$path][$method]=$op;
 }
 return ['openapi'=>'3.1.0','info'=>['title'=>$title,'version'=>$version],'paths'=>(object)$paths,'components'=>['securitySchemes'=>['bearerAuth'=>['type'=>'http','scheme'=>'bearer']],'schemas'=>['ApiError'=>['type'=>'object','required'=>['error'],'properties'=>['error'=>['type'=>'object','required'=>['code'],'properties'=>['code'=>['type'=>'string']]]]]]]];
 }
}
