import {createHmac,timingSafeEqual} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const check=v=>{if(!v)throw Error('Invalid retirement witness input');};
function scope(v){
  check(id(v?.applicationId,256)&&id(v.environment,128)&&hex(v.backupId));
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId};
}
// Immutable, deterministic marker. Use a dedicated, stable, independently
// provisioned key; never replace the roster or key without a migration.
export function createBackupRetirementWitness({stores,key,authorize}={}){
  check(Buffer.isBuffer(key)&&key.length===32&&typeof authorize==='function'&&stores&&typeof stores==='object'&&!Array.isArray(stores));
  const secret=Buffer.from(key), replicas=new Map();
  for(const [name,store] of Object.entries(stores)){
    check(/^[a-z][a-z0-9_-]{0,63}$/.test(name)&&typeof store?.put==='function'&&typeof store?.lookup==='function');
    replicas.set(name,{put:store.put.bind(store),lookup:store.lookup.bind(store)});
  }
  check(replicas.size>=2&&replicas.size<=32);
  function marker(c,manifestId){
    check(hex(manifestId));
    const data=Buffer.concat([Buffer.from('SRT1'),Buffer.from(manifestId,'hex')]);
    const tag=createHmac('sha256',secret).update(JSON.stringify(['shared-platform-retirement-witness',1,c.applicationId,c.environment,c.backupId])).update(data).digest();
    return Buffer.concat([data,tag]);
  }
  function authenticate(c,bytes){
    check(Buffer.isBuffer(bytes)&&bytes.length===68&&bytes.subarray(0,4).equals(Buffer.from('SRT1')));
    const manifestId=bytes.subarray(4,36).toString('hex');
    check(timingSafeEqual(bytes,marker(c,manifestId)));
    return manifestId;
  }
  async function gate(c,actor,target,action){
    if(await authorize({...c,actor,target,action})!==true)throw Error('Retirement witness denied');
  }
  return Object.freeze({
    async record(v={}){
      const c=scope(v),actor=v.actor,manifestId=v.manifestId,bytes=marker(c,manifestId);
      await gate(c,actor,null,'backup_retirement_witness_record');
      const results=[];
      for(const [target,store] of replicas){
        await gate(c,actor,target,'backup_retirement_witness_write');
        let status;
        try{
          const written=await store.put({...c,actor,bytes:Buffer.from(bytes)});
          check(written==='stored'||written==='exists');
          const actual=await store.lookup({...c,actor});
          check(Buffer.isBuffer(actual)&&actual.equals(bytes)&&authenticate(c,actual)===manifestId);
          status='verified';
        }catch{status='unverified';}
        await gate(c,actor,target,'backup_retirement_witness_write');
        results.push({target,status});
      }
      await gate(c,actor,null,'backup_retirement_witness_record');
      return {manifestId,results,allVerified:results.every(r=>r.status==='verified')};
    },
    async inspect(v={}){
      const c=scope(v),actor=v.actor;
      await gate(c,actor,null,'backup_retirement_witness_inspect');
      const results=[];
      for(const [target,store] of replicas){
        await gate(c,actor,target,'backup_retirement_witness_read');
        let row={target,status:'unknown'};
        try{
          const actual=await store.lookup({...c,actor});
          // null is an explicit, authoritative absence, not an exception.
          if(actual===null)row={target,status:'absent'};
          else row={target,status:'marked',manifestId:authenticate(c,actual)};
        }catch{}
        await gate(c,actor,target,'backup_retirement_witness_read');
        results.push(row);
      }
      await gate(c,actor,null,'backup_retirement_witness_inspect');
      return {results,status:results.some(r=>r.status==='marked')?'marked':results.every(r=>r.status==='absent')?'absent':'unknown'};
    }
  });
}

// Independent absence is meaningful ONLY with a trusted host maintenance
// barrier and positive evidence of complete historical replication and roster.
export function createIndependentBackupRecoveryGuard({witness,authorize,withMaintenanceBarrier,assertCoverage}={}){
  check(typeof witness?.inspect==='function'&&[authorize,withMaintenanceBarrier,assertCoverage].every(f=>typeof f==='function'));
  return async function withRecoveryGuard(v,fn){
    const c={...scope(v),actor:v.actor};check(typeof fn==='function');
    let entered=false,finished=false,result;
    await withMaintenanceBarrier(c,async assertBarrier=>{
      check(!entered&&typeof assertBarrier==='function');entered=true;
      let active=true;
      async function assertActive(){
        if(!active)throw Error('Independent recovery guard closed');
        await assertBarrier();
        if(await authorize({...c,action:'backup_independent_recovery_guard'})!==true)throw Error('Independent recovery denied');
        if(await assertCoverage(c)!==true)throw Error('Retirement witness coverage unknown');
        const state=await witness.inspect(c);
        if(state?.status!=='absent')throw Error('Retirement witness marked or unknown');
        await assertBarrier();
      }
      try{await assertActive();result=await fn(assertActive);await assertActive();finished=true;}
      finally{active=false;}
    });
    check(entered&&finished);return result;
  };
}
