// Destinations are trusted consumer configuration, never request input.
export function createHttpClient({origins,fetchImpl=globalThis.fetch,timeoutMs=15000,retries=1}){
 if(!Array.isArray(origins)||!origins.length||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||!Number.isInteger(retries)||retries<0||retries>3)throw new TypeError('Invalid HTTP configuration');
 const allowed=new Set(origins.map(value=>{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.href!==u.origin+'/')throw new TypeError('Invalid origin');return u.origin;}));
 return async function request(url,{method='GET',headers={},body}={}){
 const u=new URL(url);if(!allowed.has(u.origin)||u.username||u.password||u.hash)throw new Error('destination_denied');
 if(!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(method))throw new TypeError('Invalid method');
 const attempts=['GET','HEAD'].includes(method)?retries+1:1;
 for(let i=0;i<attempts;i++){
 const signal=AbortSignal.timeout(timeoutMs);
 let response;
 try{response=await fetchImpl(u,{method,headers,body,redirect:'manual',signal});}catch{if(i+1===attempts)throw new Error('upstream_unavailable');continue;}
 if(response.status>=300&&response.status<400){await response.body?.cancel();throw new Error('redirect_denied');}
 if([502,503,504].includes(response.status)&&i+1<attempts){await response.body?.cancel();continue;}
 return response;
 }
 };
}
