import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const script=readFileSync(new URL('../infra/backup-receiver/install-debian.sh',import.meta.url),'utf8');
const unit=readFileSync(new URL('../infra/backup-receiver/shared-platform-backup-receiver.service',import.meta.url),'utf8');

test('Debian bootstrap is pinned, refuses overwrite, and requires Node 22+',()=>{
  assert.match(script,/PINNED_COMMIT="[a-f0-9]{40}"/);
  assert.match(script,/Node\.js 22 or later is required/);
  assert.match(script,/refusing to overwrite an existing installation/);
  assert.match(script,/git -C .*rev-parse HEAD/);
  assert.match(script,/Service was NOT enabled or started/);
  assert.doesNotMatch(script,/^systemctl enable --now/m);
});

test('bootstrap never provisions or embeds a real credential',()=>{
  assert.match(script,/REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS/);
  assert.doesNotMatch(script,/openssl rand/);
  assert.doesNotMatch(script,/Bearer [a-f0-9]{64}/);
});

test('systemd unit runs unprivileged and binds only writable backup storage',()=>{
  assert.match(unit,/^User=backup-receiver$/m);
  assert.match(unit,/^NoNewPrivileges=true$/m);
  assert.match(unit,/^ProtectSystem=strict$/m);
  assert.match(unit,/^ReadWritePaths=\/var\/lib\/shared-platform-backups$/m);
});

test('Debian bootstrap passes Bash syntax validation',()=>{
  const result=spawnSync('bash',['-n',new URL('../infra/backup-receiver/install-debian.sh',import.meta.url).pathname],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr||result.stdout);
});
