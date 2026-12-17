import {randomBytes} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function createNotificationHolds({applicationId,store,authorize}){
  if(!id(applicationId)||!store||!['place','release','list'].every(k=>typeof store[k]==='function')||typeof authorize!=='function')throw new TypeError('Invalid hold configuration');
  async function scope(input,action){
    if(!hex(input?.jobId)||(action==='hold_release'&&!hex(input.holdId)))throw new TypeError('Invalid hold scope');
    const c={applicationId,jobId:input.jobId,...(action==='hold_release'?{holdId:input.holdId}:{})};
    if(await authorize({...c,action,context:input.context})!==true)throw new Error('Notification hold forbidden');
    return c;
  }
  return {
    async place(input){const c=await scope(input,'hold_place');return store.place({...c,holdId:randomBytes(32).toString('hex')});},
    async release(input){return store.release(await scope(input,'hold_release'));},
    async list(input){return store.list(await scope(input,'hold_list'));}
  };
}
