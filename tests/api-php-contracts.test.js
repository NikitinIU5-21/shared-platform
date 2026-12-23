import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
test('PHP API contracts',t=>{
 if(spawnSync('php',['-v']).error){if(process.env.REQUIRE_PHP_API==='1')assert.fail('PHP required');return t.skip('PHP unavailable');}
 const body='synthetic',signature=createHmac('sha256',Buffer.alloc(32,9)).update(JSON.stringify([1,'app','w','mock','event',1000])+'\n').update(body).digest('hex');
 const script=String.raw`foreach(glob('packages/api-core/*.php') as $file)require_once $file;
 $scope=['applicationId'=>'app','workspaceId'=>'w','actorId'=>'a'];
 $handler=new SharedPlatform\ApiCore\ApiHandler(fn($r)=>$scope,fn($s,$p)=>true,[['path'=>'/v1/test','method'=>'GET','permission'=>'read','validate'=>fn($b,$q)=>null,'handle'=>fn($s,$i)=>$s]]);
 $store=new class {public array $rows=[];function insert($s,$r){$this->rows[$s['workspaceId']][$r['id']]=$r;}function get($s,$id){return $this->rows[$s['workspaceId']][$id]??null;}function revoke($s,$id){$this->rows[$s['workspaceId']][$id]['revoked']=true;}};
 $keys=new SharedPlatform\ApiCore\ApiKeys('app',$store,fn($s,$p)=>true,fn()=>100);
 $issued=$keys->issue($scope,['read'],200);$verified=$keys->verify('w',$issued['key'],'read');$keys->revoke($scope,$issued['id']);
 $webstore=new class {public bool $seen=false;function processOnce($s,$fn){if($this->seen)return 'duplicate';$r=$fn(null);$this->seen=true;return $r;}};
 $web=new SharedPlatform\ApiCore\Webhooks('app','mock',fn($s)=>str_repeat(chr(9),32),$webstore,fn($e)=>'accepted',fn()=>1000);
 $sig=trim(stream_get_contents(STDIN));
 echo json_encode([$handler->dispatch(['method'=>'GET','path'=>'/v1/test']),$verified['actorId'],$keys->verify('w',$issued['key'],'read'),$web->receive('w','event',1000,$sig,'synthetic'),$web->receive('w','event',1000,$sig,'synthetic')],JSON_THROW_ON_ERROR);`;
 const r=spawnSync('php',['-r',script],{input:signature,encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 assert.deepEqual(JSON.parse(r.stdout),[{status:200,body:{data:{applicationId:'app',workspaceId:'w',actorId:'a'}}},'a',null,'accepted','duplicate']);
});
