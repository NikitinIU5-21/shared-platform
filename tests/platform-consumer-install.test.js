import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,copyFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url));
const npm=process.platform==='win32'?'npm.cmd':'npm';
const packages=['security-core','auth-core','notification-core','media-core','backup-core','crm-core','calendar-core','billing-core','api-core'];
const pilotTests=['platform-pilot.test.js','platform-pilot-auth.test.js','platform-pilot-backup.test.js'];

test('a separate consumer installs private local tarballs and runs public API pilots offline', {timeout:120_000}, async()=>{
  const consumer=await mkdtemp(join(tmpdir(),'platform-consumer-'));
  const artifacts=join(consumer,'artifacts');
  const cache=join(consumer,'npm-cache');
  // A nested Node test runner must not inherit the parent's IPC/worker context.
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  const run=(command,args)=>execFileSync(command,args,{cwd:consumer,env,encoding:'utf8',timeout:90_000,maxBuffer:4*1024*1024});
  const runPilots=()=>{
    run(process.execPath,['--input-type=module','-e',`import assert from 'node:assert/strict'; for(const name of ['crm-core','calendar-core','billing-core','api-core','api-core/http-client','api-core/api-keys','api-core/rate-limit','api-core/provider-secrets','api-core/webhooks','api-core/openapi']) {const mod=await import('@nikitiniu5-21/'+name); assert.ok(Object.keys(mod).length,name);}`]);
    const output=run(process.execPath,['--test','--test-reporter=tap',...pilotTests]);
    assert.match(output,/^# tests 3\s*$/m);
    assert.match(output,/^# pass 3\s*$/m);
    assert.match(output,/^# fail 0\s*$/m);
    assert.match(output,/^# skipped 0\s*$/m);
  };
  const npmRun=(args)=>run(npm,[...args,'--ignore-scripts','--offline','--no-audit','--no-fund','--cache',cache]);
  try{
    await mkdir(artifacts);
    const dependencies={};
    for(const name of packages){
      const manifest=JSON.parse(await readFile(join(root,'packages',name,'package.json'),'utf8'));
      assert.equal(manifest.private,true);
      assert.equal(manifest.version,'0.1.0');
      const [packed]=JSON.parse(npmRun(['pack',join(root,'packages',name),'--json','--pack-destination',artifacts]));
      assert.equal(packed.name,manifest.name);
      dependencies[manifest.name]='file:./artifacts/'+packed.filename;
    }
    await writeFile(join(consumer,'package.json'),JSON.stringify({name:'synthetic-consumer',version:'0.0.0',private:true,type:'module',dependencies},null,2));
    npmRun(['install','--workspaces=false']);
    for(const path of pilotTests)await copyFile(join(root,'tests',path),join(consumer,path));
    runPilots();
    // Verify that this consumer has its own reproducible lockfile.
    const lock=JSON.parse(await readFile(join(consumer,'package-lock.json'),'utf8'));
    for(const name of Object.keys(dependencies)){
      const pkg=lock.packages['node_modules/'+name];
      assert.equal(pkg.version,'0.1.0');
      assert.notEqual(pkg.link,true);
      assert.match(pkg.resolved,/^file:/);
      assert.ok(pkg.integrity);
    }
    npmRun(['ci','--workspaces=false']);
    runPilots();
  }finally{await rm(consumer,{recursive:true,force:true});}
});
