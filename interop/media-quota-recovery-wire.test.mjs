import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createQuotaRecoveryPlan} from '../packages/media-core/quota-recovery-plan.js';
import {createLocalMediaMaintenanceBarrier} from '../packages/media-core/maintenance-barrier.js';
test('recovery report parity on PostgreSQL maintenance barrier',async()=>{
 const page=entries=>({entries,done:true,nextAfter:null,repairPerformed:false});
 const forward=page([{objectId:'pending',category:'reservation_commit_pending',sizeBytes:12,metadataSizeBytes:12},{objectId:'orphan',category:'orphan_quota_entry'}]);
 const reverse=page([{objectId:'new',category:'metadata_without_quota',metadataSizeBytes:40},{objectId:'held',category:'metadata_without_quota',metadataSizeBytes:90}]);
 const applicationId='wire-recovery-'+process.pid;
 const plan=createQuotaRecoveryPlan({applicationId,barrier:createLocalMediaMaintenanceBarrier(),audit:()=>forward,reverseAudit:()=>reverse,authorize:()=>true,hasHold:r=>r.objectId==='held',verifyObject:r=>({applicationId,ownerId:r.ownerId,objectId:r.objectId,sizeBytes:r.objectId==='pending'?12:40,authenticated:true,repairAuthorized:false})});
 const node=await plan({ownerId:'owner',actor:'admin'});
 const php=JSON.parse(execFileSync('php',['-r',String.raw`require 'php/media-core/src/PdoMediaMaintenanceBarrier.php'; require 'php/media-core/src/MediaQuotaRecoveryPlan.php'; $v=json_decode(stream_get_contents(STDIN),true,512,JSON_THROW_ON_ERROR); $app=$v['applicationId']; $barrier=new SharedPlatform\Media\PdoMediaMaintenanceBarrier(fn()=>new PDO(getenv('TEST_PG_DSN'),getenv('TEST_PG_USER'),getenv('TEST_PG_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION])); $plan=new SharedPlatform\Media\MediaQuotaRecoveryPlan($app,$barrier,fn()=>$v['forward'],fn()=>$v['reverse'],fn()=>true,fn($r)=>$r['objectId']==='held',fn($r)=>['applicationId'=>$app,'ownerId'=>$r['ownerId'],'objectId'=>$r['objectId'],'sizeBytes'=>$r['objectId']==='pending'?12:40,'authenticated'=>true,'repairAuthorized'=>false]); echo json_encode($plan->run(['ownerId'=>'owner','actor'=>'admin']),JSON_THROW_ON_ERROR);`],{input:JSON.stringify({applicationId,forward,reverse}),encoding:'utf8',timeout:10000}));
 assert.deepEqual(php,node);
 assert.deepEqual(node.estimate,{potentialObjects:1,potentialBytes:40,unestimated:1,complete:false});
 assert.equal(node.repairAuthorized,false);
});
