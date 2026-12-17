import {createKeyProvider} from './key-provider.js';
import {lifecycleScope} from './key-lifecycle.js';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const states=['staged','active','decrypt_only','retirement_pending','retired'];
// A revision-pinned provider. The synchronous host guard must fail closed on stale runtime generations.
export async function createRegistryKeyProvider({scope,store,expectedActiveKeyId,resolveKey,allowRevision}={}){
  const c=Object.freeze(lifecycleScope(scope));
  if(!id(expectedActiveKeyId)||typeof store?.read!=='function'||typeof resolveKey!=='function'||typeof allowRevision!=='function')throw new TypeError('Invalid registry provider configuration');
  const row=await store.read(c);
  if(!row||!Number.isSafeInteger(row.revision)||row.revision<0||!Array.isArray(row.registry)||row.registry.length>128)throw new Error('Invalid key registry snapshot');
  const revision=row.revision,entries=new Map();let active=null;
  for(const entry of row.registry){
    if(!id(entry?.keyId)||!states.includes(entry.state)||entries.has(entry.keyId))throw new Error('Invalid key registry snapshot');
    entries.set(entry.keyId,entry.state);
    if(entry.state==='active'){if(active!==null)throw new Error('Multiple active keys');active=entry.keyId;}
  }
  if(active!==expectedActiveKeyId)throw new Error('Active key configuration mismatch');
  function gate(keyId){
    const state=entries.get(keyId);
    if(!['active','decrypt_only','retirement_pending'].includes(state)||allowRevision(Object.freeze({...c,revision,activeKeyId:active,keyId,state}))!==true)throw new Error('Encryption key unavailable');
  }
  return createKeyProvider({activeKeyId:active,resolveKey(keyId){
    gate(keyId);
    const value=resolveKey(Object.freeze({...c,keyId}));
    gate(keyId);
    return value;
  }});
}
