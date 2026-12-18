import test from 'node:test';
import assert from 'node:assert/strict';
import {createDatabaseDumpSource} from '../packages/backup-core/database-dump-source.js';

const profile = {applicationId:'app',environment:'prod',streamId:'1'.repeat(64),kind:'postgresql',
  database:'test',user:'backup',credentialFile:'/missing/credentials'};

test('database profiles reject option injection, URI connections and invalid bounds',()=>{
  for (const change of [{kind:'shell'},{database:'--help'},{database:'postgresql://other/db'},
    {user:'-x'},{port:0},{credentialFile:'relative'},{streamId:'0'.repeat(64)},{timeoutMs:0},{maxBytes:Infinity}])
    assert.throws(()=>createDatabaseDumpSource({...profile,...change}),/Invalid database dump profile/);
});

test('dump sources bind scope and redact missing credential paths',async()=>{
  for(const kind of ['postgresql','mysql']){
    const source=createDatabaseDumpSource({...profile,kind});
    for(const change of [{applicationId:'other'},{environment:'dev'},{streamId:'2'.repeat(64)}])
      await assert.rejects(source.open({...profile,...change}).next(),/scope mismatch/);
    await assert.rejects(source.open(profile).next(),{message:'Invalid database credentials file'});
  }
});
