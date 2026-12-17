import {randomBytes} from 'node:crypto';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function createAuthHolds({applicationId,store,authorize}){
  if(!id(applicationId)||!store||!['place','release','list'].every(k=>typeof store[k]==='function')||typeof authorize!=='function')throw new TypeError('Invalid auth hold configuration');
  async function scope(input,action){
    if(!id(input?.subjectId))throw new TypeError('Invalid hold subject');
    const c={applicationId,subjectId:input.subjectId};
    if(action==='hold_place'){
      const {purpose=null,documentVersion=null}=input;
      if(!((purpose===null&&documentVersion===null)||(id(purpose,64)&&id(documentVersion,64))))throw new TypeError('Invalid consent scope');
      Object.assign(c,{purpose,documentVersion});
    }
    if(action==='hold_release'){if(!hex(input.holdId))throw new TypeError('Invalid hold ID');c.holdId=input.holdId;}
    if(await authorize({...c,action,context:input.context})!==true)throw new Error('Auth hold forbidden');
    return c;
  }
  return {
    async place(input){return store.place({...await scope(input,'hold_place'),holdId:randomBytes(32).toString('hex')});},
    async release(input){return store.release(await scope(input,'hold_release'));},
    async list(input){return store.list(await scope(input,'hold_list'));}
  };
}
