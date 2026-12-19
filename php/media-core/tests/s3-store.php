<?php
declare(strict_types=1);
require __DIR__.'/../src/MediaObjectStore.php';
require __DIR__.'/../src/S3MediaObjectStore.php';
function check(bool $ok):void{if(!$ok)throw new RuntimeException('S3 assertion failed');}
function reject(callable $fn):void{try{$fn();}catch(Throwable){return;}throw new RuntimeException('Expected rejection');}
$rows=[];$seq=0;$race=false;
$store=new SharedPlatform\Media\S3MediaObjectStore(
 function(array $r)use(&$rows,&$seq,&$race):bool{
  $k=$r['key'];$old=$rows[$k]??null;
  if($race&&$old!==null){$rows[$k]['etag']='changed';$old=$rows[$k];}
  if(($r['ifNoneMatch']??null)==='*'&&$old!==null)return false;
  if(isset($r['ifMatch'])&&($old['etag']??null)!==$r['ifMatch'])return false;
  $rows[$k]=['body'=>$r['body'],'etag'=>(string)++$seq];return true;
 },
 function(array $r)use(&$rows):?array{return $rows[$r['key']]??null;},
 function(array $r)use(&$rows):bool{unset($rows[$r['key']]);return true;},1024);
$id='12345678-1234-4234-8234-123456789abc';
$e=['version'=>1,'keyId'=>'test','iv'=>base64_encode(str_repeat('a',12)),'tag'=>base64_encode(str_repeat('b',16)),'data'=>base64_encode('synthetic ciphertext')];
check($store->put('app-a',$id,$e));
check(!$store->put('app-a',$id,$e));
check($store->get('app-b',$id)===null);
check($store->get('app-a',$id)===$e);
$key='media/v1/'.hash('sha256','app-a').'/'.hash('sha256',$id).'.json';
check(isset($rows[$key]));
$next=array_replace($e,['keyId'=>'rotated']);
check($store->replace('app-a',$id,$next));
check($store->get('app-a',$id)===$next);
$race=true;check(!$store->replace('app-a',$id,$e));$race=false;
check(!$store->replace('app-b',$id,$e));
reject(fn()=>$store->put('app-a','../bad',$e));
reject(fn()=>$store->put('app-a',$id,['data'=>'plaintext']));
reject(fn()=>$store->put('app-a',$id,array_replace($e,['data'=>base64_encode(str_repeat('x',1000))])));
$rows[$key]['body']='{}';reject(fn()=>$store->get('app-a',$id));
check($store->delete('app-a',$id));check($store->delete('app-a',$id));check($rows===[]);
echo "PHP S3 store tests passed\n";
