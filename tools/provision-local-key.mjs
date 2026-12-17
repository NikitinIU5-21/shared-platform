// Offline maintenance CLI. Never run from a web request or application worker.
import {resolve} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {lifecycleScope} from '../packages/security-core/key-lifecycle.js';
import {publishPrivateFile} from './private-file-publication.mjs';
const valid=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
export function provisionLocalKey({rootDir,scope,keyId}={}){
  const c=lifecycleScope(scope);
  if(!valid(keyId))throw new Error('Invalid provisioning configuration');
  const filename=createHash('sha256').update(JSON.stringify([c.applicationId,c.environment,c.purpose,keyId]),'utf8').digest('hex')+'.key';
  const key=randomBytes(32);
  try{return publishPrivateFile({rootDir,filename,bytes:key});}
  finally{key.fill(0);}
}

function main(){
  const [rootDir,applicationId,environment,purpose,keyId,...extra]=process.argv.slice(2);
  if(!keyId||extra.length){
    console.error('Usage: node tools/provision-local-key.mjs ROOT APP ENV PURPOSE KEY_ID');process.exitCode=2;return;
  }
  try{
    provisionLocalKey({rootDir,scope:{applicationId,environment,purpose},keyId});
    console.log('Key provisioned');
  }catch(e){
    const safe=['Key ID already exists','Publication uncertain; stop and inspect before retrying'];
    console.error(safe.includes(e?.message)?e.message:'Key provisioning failed');process.exitCode=1;
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main();
