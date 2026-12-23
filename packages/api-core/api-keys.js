import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
const digest=secret=>createHash('sha256').update(secret).digest('hex');
// Consumer supplies durable scoped store and authorization from existing security contracts.
// Store must atomically insert unique IDs and revoke within application/workspace scope.
export function createApiKeyService({applicationId,store,authorize,now=Date.now}){
 if(typeof applicationId!=='string'||!applicationId||!store||typeof authorize!=='function')throw new TypeError('Invalid key configuration');
 async function scope(ctx,action){if(!ctx||typeof ctx.workspaceId!=='string'||!ctx.workspaceId||typeof ctx.actorId!=='string'||!ctx.actorId)throw new Error('forbidden');const s={applicationId,workspaceId:ctx.workspaceId,actorId:ctx.actorId};if(await authorize(s,action)!==true)throw new Error('forbidden');return s;}
 return {
 async issue(ctx,{permissions,expiresAt}){const s=await scope(ctx,'api_key.issue');if(!Array.isArray(permissions)||!permissions.length||permissions.some(p=>typeof p!=='string'||!p.trim())||!Number.isSafeInteger(expiresAt)||expiresAt<=now())throw new TypeError('Invalid key policy');
 for(const p of permissions)if(await authorize(s,p)!==true)throw new Error('forbidden');
 const id=randomBytes(16).toString('hex'),secret=randomBytes(32).toString('hex');await store.insert(s,{id,digest:digest(secret),permissions:[...new Set(permissions)],expiresAt,actorId:s.actorId});return {id,key:id+'.'+secret,expiresAt};},
 async revoke(ctx,id){return store.revoke(await scope(ctx,'api_key.revoke'),id);},
 async verify(workspaceId,key,permission){if(typeof workspaceId!=='string'||!workspaceId||typeof key!=='string'||!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(key))return null;const [id,secret]=key.split('.');const row=await store.get({applicationId,workspaceId},id);if(!row||row.revoked||row.expiresAt<=now()||!row.permissions.includes(permission)||!/^[a-f0-9]{64}$/.test(row.digest))return null;if(!timingSafeEqual(Buffer.from(row.digest,'hex'),Buffer.from(digest(secret),'hex')))return null;return {applicationId,workspaceId,actorId:row.actorId,keyId:id};}
 };
}
