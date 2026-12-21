import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createMediaQuotaAudit} from '../packages/media-core/quota-audit.js';
test('PHP and Node quota audit reports match',()=>{
 return (async()=>{
 const expected=['consistent','reservation_commit_pending','orphan_quota_entry','orphan_object','missing_object','deletion_release_pending','deletion_pending','owner_mismatch','invalid_metadata','size_mismatch'];
 const rows=expected.map((category,i)=>({objectId:String(i).padStart(2,'0'),state:i===1?'reserved':'committed',sizeBytes:10}));
 const metadata=rows.map((q,i)=>[2,3].includes(i)?null:{applicationId:'app',ownerId:i===7?'other':'owner',objectId:q.objectId,status:[5,6].includes(i)?'deleting':i===8?'invalid':'active',sizeBytes:i===9?11:10});
 const objects=rows.map((q,i)=>[2,4,5].includes(i)?null:{version:1});
 const page={entries:rows,done:true,nextAfter:null};
 const audit=createMediaQuotaAudit({quotaService:{applicationId:'app',listEntries:()=>page},metadataStore:{find:(a,id)=>metadata[Number(id)]},objectStore:{get:({objectId})=>objects[Number(objectId)]},authorize:()=>true,canMaintain:()=>true});
 const node=await audit({ownerId:'owner'});
 const php=JSON.parse(execFileSync('php',['-r',String.raw`require 'php/media-core/src/MediaQuotaAudit.php'; $v=json_decode(stream_get_contents(STDIN),true,512,JSON_THROW_ON_ERROR); $a=new SharedPlatform\Media\MediaQuotaAudit('app',fn()=>$v['page'],fn($app,$id)=>$v['metadata'][(int)$id],fn($app,$id)=>$v['objects'][(int)$id],fn()=>true,fn()=>true); echo json_encode($a->run(['ownerId'=>'owner']),JSON_THROW_ON_ERROR);`],{input:JSON.stringify({page,metadata,objects}),encoding:'utf8',timeout:10000}));
 assert.deepEqual(node.entries.map(e=>e.category),expected);
 assert.deepEqual(php,node);
 })();
});
