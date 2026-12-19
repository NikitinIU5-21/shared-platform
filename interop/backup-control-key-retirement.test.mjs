import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {assessControlKeyRetirement as assess} from '../packages/backup-core/control-key-retirement.js';
test('retirement advisory decisions agree across runtimes',()=>{
 const scope={applicationId:'synthetic',environment:'test',purpose:'backup-control-catalog-v1'};
 const input={scope,keyId:'control',version:1};
 const inventory={scope,complete:true,dependencies:[]};
 const cases=[input,{...input,inventory},{...input,version:0,inventory},{...input,inventory:{...inventory,complete:false}},{...input,inventory:{...inventory,scope:{...scope,environment:'other'}}},{...input,inventory:{...inventory,dependencies:[null]}}];
 for(const kind of ['snapshot','replica','hold','recovery-passport','unknown'])for(const version of [1,2])cases.push({...input,inventory:{...inventory,dependencies:[{keyId:'control',version,kind}]}});
 const php=String.raw`require 'php/backup-core/src/BackupControlKeyRetirement.php'; $cases=json_decode(stream_get_contents(STDIN),true,32,JSON_THROW_ON_ERROR); echo json_encode(array_map([SharedPlatform\Backup\BackupControlKeyRetirement::class,'assess'],$cases),JSON_THROW_ON_ERROR);`;
 const actual=JSON.parse(execFileSync('php',['-r',php],{input:JSON.stringify(cases)}));
 assert.deepEqual(actual,cases.map(assess));
 assert.ok(actual.every(r=>r.destructionAuthorized===false));
});
