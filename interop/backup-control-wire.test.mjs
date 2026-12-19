import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createBackupControlSnapshotCodec} from '../packages/backup-core/control-catalog-codec.js';

test('PHP and Node serialize the synthetic canonical control wire identically',()=>{
 const b='a'.repeat(64),m='b'.repeat(64),p='c'.repeat(64),s='d'.repeat(64);
 const input={schemaVersion:39,applicationId:'synthetic/quote"back\\slash',environment:'test',snapshotId:s,generation:1,previousDigest:null,createdAt:1,
 catalog:[{backupId:b,state:'recorded',manifestId:m,targets:['z','a'],createdAt:1,updatedAt:2}],
 deliveryJobs:[],passportJobs:[{backupId:b,manifestId:m,passportDigest:p,targets:['z','a'],verifiedTargets:['z'],state:'leased',attempts:1,nextAttemptAt:2}],
 schedule:null,retention:[],drills:[],holds:[],audit:[]};
 const expected=[1,39,input.applicationId,'test',s,1,null,1,[[b,'recorded',m,['a','z'],1,2]],[],[[b,m,p,['z','a'],['z'],'pending',1,1,2]],null,[],[],[],[]];
 let wire;
 const codec=createBackupControlSnapshotCodec({cipher:{encrypt(c){wire=Buffer.from(c.bytes);return Buffer.alloc(40,1);},decrypt(){throw Error('unused');}}});
 codec.seal(input);
 const php=execFileSync('php',['-r','echo json_encode(json_decode(stream_get_contents(STDIN), false, 512, JSON_THROW_ON_ERROR), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);'],{input:JSON.stringify(expected)});
 assert.deepEqual(php,wire);
});
