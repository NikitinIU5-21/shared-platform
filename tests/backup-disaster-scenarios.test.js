import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupRecoveryCertificate} from '../packages/backup-core/recovery-certificate.js';
import {createBackupRecoveryRetentionGate} from '../packages/backup-core/recovery-retention-gate.js';
import {withPostgresPreservationGuard} from '../packages/backup-core/postgres-control-adapters.js';

const h=c=>c.repeat(64);
const scope={applicationId:'synthetic',environment:'test',backupId:h('a'),manifestId:h('b'),actor:'fixture'};
const release={releaseId:'fixture-v1',releaseDigest:h('c')};
function fixture(){
 let outage=false,held=false,eligible=true,clock=1000000,cert,deleted=0;
 const audit=[];
 const proof={restoreVerified:true,status:'passed',manifestId:scope.manifestId,drillId:h('d'),policyId:h('e'),results:['application-smoke','isolated-import','stream-integrity'].map(checkId=>({checkId,passed:true}))};
 const evidence={read:async()=>proof,isVerified:async()=>{if(outage)throw Error('synthetic outage');return true;}};
 const certificates=createBackupRecoveryCertificate({evidence,signingKey:Buffer.alloc(32,7),keyId:'fixture',ttlSeconds:60,now:()=>clock});
 const gate=createBackupRecoveryRetentionGate({certificates,loadCertificate:async()=>cert,resolveRelease:async()=>release,authorize:async()=>true,canExpire:async()=>eligible});
 const db={async query(sql){
 if(sql.includes('SELECT state'))return {rowCount:1,rows:[{state:'recorded'}]};
 if(sql.includes('SELECT hold_id'))return {rowCount:held?1:0,rows:held?[{hold_id:h('f')}]:[]};
 return {rowCount:0,rows:[]};
 }};
 return {async issue(){cert=await certificates.issue({...scope,...release});},
 fault(kind){if(kind==='database')outage=true;if(kind==='hold')held=true;if(kind==='policy')eligible=false;if(kind==='expired')clock+=60000;if(kind==='tamper')cert={...cert,signature:h('0')};},
 async run(){
 if(!await gate.restoreVerified(scope)||!await gate.canExpire(scope)){audit.push('blocked');return 'blocked';}
 const result=await withPostgresPreservationGuard(db,scope,async()=>({intent:true}),async()=>{deleted++;return {status:'expired'};});
 audit.push(result.status);return result.status;
 },audit,deleted:()=>deleted};
}
for(const kind of ['database','hold','policy','expired','tamper','missing']){
 test('synthetic retention disaster: '+kind,async()=>{
 const f=fixture();if(kind!=='missing')await f.issue();f.fault(kind);
 assert.equal(await f.run(),kind==='hold'?'held':'blocked');
 assert.equal(f.deleted(),0);assert.equal(f.audit.length,1);
 });
}
test('synthetic healthy path permits simulated deletion',async()=>{
 const f=fixture();await f.issue();assert.equal(await f.run(),'expired');assert.equal(f.deleted(),1);
});
