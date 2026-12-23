// Framework-independent inbound API contract. Consumer supplies trusted authentication.
export class ApiError extends Error {
 constructor(status,code){super(code);this.status=status;this.code=code;}
}
export function createApiHandler({authenticate,authorize,routes,rateGuard=async()=>{}}){
 if(typeof authenticate!=='function'||typeof authorize!=='function'||!Array.isArray(routes)||typeof rateGuard!=='function')throw new TypeError('Invalid API configuration');
 const registry=new Map();
 for(const r of routes){if(!/^\/v[1-9]\d*\/[a-zA-Z0-9/_-]+$/.test(r.path)||!['GET','POST','PUT','PATCH','DELETE'].includes(r.method)||typeof r.validate!=='function'||typeof r.handle!=='function'||typeof r.permission!=='string'||!r.permission.trim())throw new TypeError('Invalid route');const key=r.method+' '+r.path;if(registry.has(key))throw new TypeError('Duplicate route');registry.set(key,Object.freeze({...r}));}
 return async function dispatch(request){
 try{
 const route=registry.get(request.method+' '+request.path);if(!route)throw new ApiError(404,'not_found');
 const scope=await authenticate(request);if(!scope||!['applicationId','workspaceId','actorId'].every(k=>typeof scope[k]==='string'&&scope[k].trim()))throw new ApiError(401,'unauthenticated');
 const trusted=Object.freeze({applicationId:scope.applicationId,workspaceId:scope.workspaceId,actorId:scope.actorId});
 await rateGuard(trusted);
 if(await authorize(trusted,route.permission)!==true)throw new ApiError(403,'forbidden');
 let input;try{input=await route.validate(request.body,request.query);}catch{throw new ApiError(400,'invalid_request');}
 return {status:200,body:{data:await route.handle(trusted,input)}};
 }catch(e){const safe=e instanceof ApiError&&[400,401,403,404,409,429].includes(e.status)&&/^[a-z_]{1,40}$/.test(e.code);return {status:safe?e.status:500,body:{error:{code:safe?e.code:'internal_error'}}};}
 };
}
