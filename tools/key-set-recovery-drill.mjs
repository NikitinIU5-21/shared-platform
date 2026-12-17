// Trusted offline operation. Never point at the live key directory for restoration.
import {lstatSync,realpathSync,readdirSync} from 'node:fs';
import {resolve,isAbsolute} from 'node:path';
import {timingSafeEqual,createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {lifecycleScope} from '../packages/security-core/key-lifecycle.js';
import {createFileSecretResolver} from '../packages/security-core/file-secret-resolver.js';
import {localKeyBackup} from './local-key-backup.mjs';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
function directory(path){
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||path==='/'||realpathSync(path)!==path||typeof process.geteuid!=='function')throw Error('Invalid drill directory');
  const st=lstatSync(path);
  if(!st.isDirectory()||st.uid!==process.geteuid()||(st.mode&0o077)!==0)throw Error('Invalid drill directory');
  return st;
}
function fingerprint(scope,row){
  if(!row||!Number.isSafeInteger(row.revision)||row.revision<0||!Array.isArray(row.registry)||row.registry.length<1||row.registry.length>128)throw Error('Invalid registry snapshot');
  const seen=new Set();let active=0;
  const entries=row.registry.map(r=>{
    if(!validId(r?.keyId)||seen.has(r.keyId)||!['active','staged','decrypt_only','retirement_pending','retired'].includes(r.state))throw Error('Invalid registry snapshot');
    seen.add(r.keyId);if(r.state==='active')active++;
    return {keyId:r.keyId,state:r.state};
  }).sort((a,b)=>a.keyId<b.keyId?-1:a.keyId>b.keyId?1:0);
  if(active!==1)throw Error('Expected one active key');
  return {entries,revision:row.revision,digest:createHash('sha256').update(JSON.stringify([scope,row.revision,entries])).digest('hex')};
}
// Store is a trusted scoped lifecycle reader. Host owns uninterrupted offline fencing.
// A completed drill verifies key material, not completeness of encrypted application data.
export async function runKeySetRecoveryDrill({scope,store,keyRoot,backupRoot,recoveryRoot,restoreRoot,recoveryKeyId,authorize,canMaintain,actor,fenceId}={}){
  const c=Object.freeze(lifecycleScope(scope));
  if(c.purpose==='key-backup'||!validId(recoveryKeyId)||!validId(fenceId)||typeof store?.read!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function')throw Error('Invalid drill configuration');
  const roots=[keyRoot,backupRoot,recoveryRoot,restoreRoot],stats=roots.map(directory);
  if(stats.some((s,i)=>stats.some((t,j)=>i!==j&&s.dev===t.dev&&s.ino===t.ino))||roots.some((s,i)=>roots.some((t,j)=>i!==j&&s.startsWith(t+'/'))))throw Error('Separate offline directories required');
  if((stats[3].mode&0o7777)!==0o700||readdirSync(restoreRoot).length!==0)throw Error('Restore directory must be empty and private');
  const gate=async()=>{
    const s={...c,actor,fenceId,action:'key_set_recovery_drill'};
    if(await authorize({...s})!==true||await canMaintain({...s})!==true)throw Error('Recovery drill denied');
    for(let i=0;i<roots.length;i++){const st=directory(roots[i]);if(st.dev!==stats[i].dev||st.ino!==stats[i].ino)throw Error('Drill directory changed');}
  };
  await gate();
  const snapshot=fingerprint(c,await store.read(c));
  const stable=async()=>{await gate();if(fingerprint(c,await store.read(c)).digest!==snapshot.digest)throw Error('Registry changed during drill');};
  const source=createFileSecretResolver({rootDir:keyRoot,scope:c}),restored=createFileSecretResolver({rootDir:restoreRoot,scope:c});
  const counts={registered:snapshot.entries.length,verified:0,restored:0,roundTrip:0};
  // Verify ALL backups against current originals before writing any restored key.
  for(const entry of snapshot.entries){
    await stable();
    const args={scope:c,keyId:entry.keyId,recoveryKeyId,keyRoot,backupRoot,recoveryRoot};
    if(localKeyBackup({...args,action:'verify'}).verified!==true)throw Error('Backup verification failed');
    counts.verified++;
  }
  for(const entry of snapshot.entries){
    await stable();
    const args={scope:c,keyId:entry.keyId,recoveryKeyId,backupRoot,recoveryRoot,keyRoot:restoreRoot};
    if(localKeyBackup({...args,action:'restore'}).created!==true)throw Error('Restore failed');
    counts.restored++;
    let a,b,plain;
    try{
      a=source({...c,keyId:entry.keyId});b=restored({...c,keyId:entry.keyId});
      if(!timingSafeEqual(a,b))throw Error('Restored key mismatch');
      // Synthetic ciphertext encrypted with original, decrypted with restored key.
      const iv=randomBytes(12),aad=Buffer.from('shared-platform-recovery-drill-v1'),challenge=randomBytes(32);
      const enc=createCipheriv('aes-256-gcm',a,iv);enc.setAAD(aad);
      const ciphertext=Buffer.concat([enc.update(challenge),enc.final()]);
      const dec=createDecipheriv('aes-256-gcm',b,iv);dec.setAAD(aad);dec.setAuthTag(enc.getAuthTag());
      plain=Buffer.concat([dec.update(ciphertext),dec.final()]);
      if(!timingSafeEqual(challenge,plain))throw Error('Recovery round trip failed');
      counts.roundTrip++;
    }finally{a?.fill(0);b?.fill(0);plain?.fill(0);}
  }
  await stable();
  if(readdirSync(restoreRoot).length!==snapshot.entries.length)throw Error('Unexpected restore directory contents');
  return {completed:true,revision:snapshot.revision,counts,applicationDataVerified:false,retirementAuthorized:false};
}
