import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadReceiverServiceConfig} from '../packages/backup-core/receiver-service.js';

test('loads a private, scope-bound receiver configuration',()=>{
  const dir=mkdtempSync(join(tmpdir(),'backup-receiver-config-'));
  const path=join(dir,'config.json');
  try{
    writeFileSync(path,JSON.stringify({rootDir:join(dir,'objects'),credentials:[{tokenHash:'a'.repeat(64),applicationId:'test-app',environment:'test',read:true,write:true}]}),{mode:0o600});
    chmodSync(path,0o600);
    const config=loadReceiverServiceConfig(path);
    assert.equal(config.port,18443);
    assert.equal(config.maxConcurrent,4);
    assert.equal(config.credentials[0].applicationId,'test-app');
    assert.equal(config.credentials[0].environment,'test');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('rejects group/world-readable config files',()=>{
  const dir=mkdtempSync(join(tmpdir(),'backup-receiver-config-'));
  const path=join(dir,'config.json');
  try{
    writeFileSync(path,JSON.stringify({rootDir:join(dir,'objects'),credentials:[{tokenHash:'b'.repeat(64),applicationId:'test-app',environment:'test',read:true,write:false}]}),{mode:0o644});
    chmodSync(path,0o644);
    assert.throws(()=>loadReceiverServiceConfig(path),/Unsafe config file permissions/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('rejects duplicate or malformed credentials and unknown keys',()=>{
  const dir=mkdtempSync(join(tmpdir(),'backup-receiver-config-'));
  const path=join(dir,'config.json');
  const base={rootDir:join(dir,'objects'),credentials:[{tokenHash:'c'.repeat(64),applicationId:'test-app',environment:'test',read:true,write:false}]};
  try{
    for(const value of [
      {...base,unexpected:true},
      {...base,credentials:[...base.credentials,...base.credentials]},
      {...base,credentials:[{...base.credentials[0],tokenHash:'NOT-HEX'}]}
    ]){
      writeFileSync(path,JSON.stringify(value),{mode:0o600});chmodSync(path,0o600);
      assert.throws(()=>loadReceiverServiceConfig(path));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
