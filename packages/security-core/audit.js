import {randomBytes} from 'node:crypto';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const code=v=>typeof v==='string'&&/^[a-z][a-z0-9_.-]{0,63}$/.test(v);
const auditId=v=>typeof v==='string'&&/^[A-Za-z0-9._:~-]{1,256}$/.test(v);
const methods=new Set(['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE']);
const allowedFields=new Set(['action','outcome','reason','actorId','subjectId','requestId','method','route','statusCode']);
export function createAuditLogger({store,applicationId,now=()=>Math.floor(Date.now()/1000)}={}){
  if(!validId(applicationId)||!store||typeof store.append!=='function'||typeof now!=='function')throw new TypeError('Invalid audit logger configuration');
  return Object.freeze({
    async record(input={}){
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowedFields.has(k))||!code(input.action)||!['success','failure','denied'].includes(input.outcome))throw new TypeError('Invalid audit event');
      const occurredAt=now();if(!Number.isSafeInteger(occurredAt)||occurredAt<0)throw new TypeError('Invalid audit timestamp');
      const event={version:1,eventId:randomBytes(16).toString('hex'),applicationId,occurredAt,action:input.action,outcome:input.outcome};
      if(input.reason!==undefined){if(!code(input.reason))throw new TypeError('Invalid audit reason');event.reason=input.reason;}
      for(const field of ['actorId','subjectId'])if(input[field]!==undefined){if(!auditId(input[field]))throw new TypeError('Invalid audit identity');event[field]=input[field];}
      if(input.requestId!==undefined){if(!auditId(input.requestId)||input.requestId.length>128)throw new TypeError('Invalid audit request ID');event.requestId=input.requestId;}
      if(input.method!==undefined){if(typeof input.method!=='string'||!methods.has(input.method.toUpperCase()))throw new TypeError('Invalid audit method');event.method=input.method.toUpperCase();}
      if(input.route!==undefined){if(typeof input.route!=='string'||input.route.length>128||!/^\/[A-Za-z0-9/_:.*-]*$/.test(input.route))throw new TypeError('Invalid audit route template');event.route=input.route;}
      if(input.statusCode!==undefined){if(!Number.isInteger(input.statusCode)||input.statusCode<100||input.statusCode>599)throw new TypeError('Invalid audit status');event.statusCode=input.statusCode;}
      if(await store.append(event)!==true)throw new Error('Audit event was not stored');
      return event.eventId;
    }
  });
}
