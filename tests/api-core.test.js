import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiHandler} from '../packages/api-core/index.js';
const scope={applicationId:'app',workspaceId:'trusted',actorId:'actor'};
const route={method:'POST',path:'/v1/tasks',permission:'tasks.create',validate:b=>{if(typeof b?.name!=='string')throw Error('invalid');return {name:b.name};},handle:(s,b)=>({scope:s,...b})};
const make=(opts={})=>createApiHandler({authenticate:()=>scope,authorize:()=>true,routes:[route],...opts});
const req={method:'POST',path:'/v1/tasks',body:{name:'synthetic',workspaceId:'forged'}};
test('trusted scope cannot be overridden by request body',async()=>assert.deepEqual(await make()(req),{status:200,body:{data:{scope,name:'synthetic'}}}));
test('rejects unauthorized and malformed requests',async()=>{
 assert.equal((await make({authenticate:()=>null})(req)).status,401);
 assert.equal((await make({authorize:()=>false})(req)).status,403);
 assert.equal((await make()({...req,body:{}})).status,400);
 assert.equal((await make()({...req,path:'/v2/tasks'})).status,404);
});
test('internal errors never expose secrets',async()=>assert.deepEqual(await make({routes:[{...route,handle:()=>{throw Error('synthetic-secret');}}]})(req),{status:500,body:{error:{code:'internal_error'}}}));
test('duplicate routes rejected',()=>assert.throws(()=>make({routes:[route,route]})));
