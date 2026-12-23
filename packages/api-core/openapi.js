// Consumer supplies JSON Schema metadata; never infer schema from executable validators.
export function createOpenApiDocument({title,version,routes}){
 if(typeof title!=='string'||!title.trim()||typeof version!=='string'||!version.trim()||!Array.isArray(routes))throw new TypeError('Invalid OpenAPI configuration');
 const paths=Object.create(null),ids=new Set();
 for(const route of routes){
 if(!/^\/v[1-9]\d*\/[a-zA-Z0-9/_-]+$/.test(route.path)||!['GET','POST','PUT','PATCH','DELETE'].includes(route.method)||typeof route.operationId!=='string'||!route.operationId.trim()||ids.has(route.operationId)||!route.responseSchema||typeof route.responseSchema!=='object')throw new TypeError('Invalid OpenAPI route');
 const method=route.method.toLowerCase(),entry=paths[route.path]??=Object.create(null);
 if(entry[method])throw new TypeError('Duplicate route');
 ids.add(route.operationId);
 const responses={'200':{description:'Success',content:{'application/json':{schema:{type:'object',required:['data'],properties:{data:route.responseSchema}}}}}};
 for(const status of [400,401,403,404,409,429,500])responses[status]={description:'API error',content:{'application/json':{schema:{$ref:'#/components/schemas/ApiError'}}}};
 entry[method]={operationId:route.operationId,security:[{bearerAuth:[]}],responses};
 if(route.requestSchema)entry[method].requestBody={required:true,content:{'application/json':{schema:route.requestSchema}}};
 }
 return {openapi:'3.1.0',info:{title,version},paths,components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer'}},schemas:{ApiError:{type:'object',required:['error'],properties:{error:{type:'object',required:['code'],properties:{code:{type:'string'}}}}}}}};
}
