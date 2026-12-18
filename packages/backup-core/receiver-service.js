import {readFileSync,lstatSync} from 'node:fs';
import {isAbsolute,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createFilesystemBackupStorage} from './filesystem-store.js';
import {startBackupReceiver} from './receiver.js';

const printable=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\\x21-\\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

export function loadReceiverServiceConfig(configPath){
  if(typeof configPath!=='string'||!isAbsolute(configPath)||resolve(configPath)!==configPath)throw Error('Invalid config path');
  const st=lstatSync(configPath);
  if(!st.isFile()||st.isSymbolicLink()||st.uid!==process.geteuid()||(st.mode&0o7777)!==0o600)throw Error('Unsafe config file permissions');
  const value=JSON.parse(readFileSync(configPath,'utf8'));
  const allowed=new Set(['rootDir','port','maxConcurrent','timeoutMs','credentials']);
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.has(k)))throw Error('Invalid config');
  if(typeof value.rootDir!=='string'||!isAbsolute(value.rootDir)||resolve(value.rootDir)!==value.rootDir)throw Error('Invalid storage root');
  const port=value.port??18443,maxConcurrent=value.maxConcurrent??4,timeoutMs=value.timeoutMs??15000;
  if(!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>8||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000)throw Error('Invalid receiver limits');
  if(!Array.isArray(value.credentials)||value.credentials.length<1||value.credentials.length>256)throw Error('Invalid credentials');
  const seen=new Set();
  const credentials=value.credentials.map(c=>{
    if(!c||!hex(c.tokenHash)||seen.has(c.tokenHash)||!printable(c.applicationId,256)||!printable(c.environment,128)||typeof c.read!=='boolean'||typeof c.write!=='boolean'||(!c.read&&!c.write))throw Error('Invalid credential');
    seen.add(c.tokenHash);
    return {tokenHash:c.tokenHash,applicationId:c.applicationId,environment:c.environment,read:c.read,write:c.write};
  });
  return Object.freeze({rootDir:value.rootDir,port,maxConcurrent,timeoutMs,credentials:Object.freeze(credentials)});
}

export async function startConfiguredBackupReceiver(configPath){
  const config=loadReceiverServiceConfig(configPath);
  const store=createFilesystemBackupStorage({rootDir:config.rootDir});
  return startBackupReceiver({
    store,credentials:config.credentials,port:config.port,
    maxConcurrent:config.maxConcurrent,timeoutMs:config.timeoutMs,
    // Static grants are bound to app/environment in each credential.
    // Revocation is performed by removing a credential and restarting the service.
    authorize:async()=>true
  });
}

async function main(){
  const configPath=process.argv[2]??process.env.BACKUP_RECEIVER_CONFIG??'/etc/shared-platform/backup-receiver.json';
  if(process.argv.length>3)throw Error('Usage: receiver-service.js [absolute-config-path]');
  const server=await startConfiguredBackupReceiver(configPath);
  const address=server.address();
  process.stdout.write(`backup receiver listening on 127.0.0.1:${address.port}\\n`);
  let stopping=false;
  const stop=()=>{
    if(stopping)return;
    stopping=true;
    server.close(()=>{process.exitCode=0;});
    server.closeAllConnections();
  };
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
  server.on('error',()=>{process.exitCode=1;stop();});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(()=>{process.stderr.write('backup receiver startup failed; check protected service configuration and journal\\n');process.exitCode=1;});
}
