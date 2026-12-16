const SAFE_METHODS=new Set(['GET','HEAD','OPTIONS']);
function canonicalOrigin(value){
  if(typeof value!=='string'||value.length<8||value.length>512||/[\x00-\x20\x7f]/.test(value))return false;
  try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&url.origin===value&&!url.username&&!url.password;}catch{return false;}
}
export function verifyRequestOrigin({method,origin,allowedOrigins,fetchSite}={}){
  if(typeof method!=='string'||!Array.isArray(allowedOrigins)||allowedOrigins.length===0||!allowedOrigins.every(canonicalOrigin))return false;
  if(SAFE_METHODS.has(method.toUpperCase()))return true;
  if(fetchSite==='cross-site'||!canonicalOrigin(origin))return false;
  return allowedOrigins.includes(origin);
}
export function verifyCsrfRequest({csrfProtection,cookieToken,headerToken,sessionId}={}){
  return !!csrfProtection&&typeof csrfProtection.verifyDoubleSubmit==='function'&&csrfProtection.verifyDoubleSubmit({cookieToken,headerToken,sessionId})===true;
}
