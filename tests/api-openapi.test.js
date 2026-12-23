import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpenApiDocument} from '../packages/api-core/openapi.js';
test('OpenAPI describes versioned routes and common error envelope',()=>{
 const route={path:'/v1/jobs',method:'POST',operationId:'createJob',requestSchema:{type:'object'},responseSchema:{type:'string'}};
 const config={title:'Synthetic API',version:'0.1.0',routes:[route]};
 const doc=createOpenApiDocument(config);
 assert.equal(doc.openapi,'3.1.0');
 const operation=doc.paths['/v1/jobs'].post;
 assert.equal(operation.operationId,'createJob');
 assert.deepEqual(operation.requestBody.content['application/json'].schema,route.requestSchema);
 assert.deepEqual(operation.responses['200'].content['application/json'].schema.properties.data,route.responseSchema);
 assert.equal(operation.responses['429'].content['application/json'].schema.$ref,'#/components/schemas/ApiError');
 assert.equal(doc.components.securitySchemes.bearerAuth.scheme,'bearer');
 assert.throws(()=>createOpenApiDocument({...config,routes:[route,route]}),TypeError);
 assert.throws(()=>createOpenApiDocument({...config,routes:[{...route,path:'/jobs'}]}),TypeError);
 assert.throws(()=>createOpenApiDocument({...config,routes:[route,{...route,operationId:'other'}]}),TypeError);
});
