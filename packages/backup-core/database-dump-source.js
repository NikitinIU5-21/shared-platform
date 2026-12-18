import {spawn} from 'node:child_process';
import {lstat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';

const validScope = (s,max) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[^\x21-\x7e]/.test(s);
const int = (v,max) => Number.isSafeInteger(v) && v > 0 && v <= max;
const identifier = s => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(s);

// Trusted Unix host profile. No command, arguments or database identifiers from tick input.
export function createDatabaseDumpSource({
  kind, applicationId, environment, streamId, database, user, credentialFile,
  port = kind === 'mysql' ? 3306 : 5432, timeoutMs = 300000, maxBytes = 1024 ** 3
} = {}) {
  const mysql = kind === 'mysql';
  if ((!mysql && kind !== 'postgresql') || !validScope(applicationId,256) || !validScope(environment,128)
      || typeof streamId !== 'string' || !/^[0-9a-f]{64}$/.test(streamId) || ['0'.repeat(64),'f'.repeat(64)].includes(streamId)
      || !identifier(user) || !identifier(database) || !int(port,65535) || !int(timeoutMs,3600000)
      || !int(maxBytes,32 * 1024 ** 3) || typeof credentialFile !== 'string' || !isAbsolute(credentialFile)
      || /[\x00-\x1f]/.test(credentialFile) || typeof process.geteuid !== 'function')
    throw Error('Invalid database dump profile');

  const binary = mysql ? '/usr/bin/mysqldump' : '/usr/bin/pg_dump';
  const env = {PATH:'/usr/bin:/bin',HOME:'/nonexistent',LC_ALL:'C'};
  const connection = ['--host=127.0.0.1','--port='+port,'--user='+user];
  if (!mysql) Object.assign(env,{PGPASSFILE:credentialFile,PGCONNECT_TIMEOUT:'15'});
  const args = mysql
    ? ['--defaults-file='+credentialFile,'--protocol=TCP',...connection,'--single-transaction',
       '--quick','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob','--triggers','--routines','--events',database]
    : [...connection,'--no-password','--format=custom','--dbname='+database];

  async function* open(scope) {
    if (scope?.applicationId !== applicationId || scope.environment !== environment || scope.streamId !== streamId)
      throw Error('Database dump scope mismatch');
    const file = await lstat(credentialFile).catch(()=>null);
    if (!file?.isFile() || file.uid !== process.geteuid() || (file.mode & 0o077) || !(file.mode & 0o400))
      throw Error('Invalid database credentials file');

    const child = spawn(binary,args,{env,stdio:['ignore','pipe','ignore'],shell:false});
    const closed = new Promise(resolve => {
      child.once('error',()=>resolve(false));
      child.once('close',(code,signal)=>resolve(code === 0 && !signal));
    });
    let expired = false, total = 0;
    const stop = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      child.stdout.destroy();
    };
    const timer = setTimeout(()=>{ expired = true; stop(); },timeoutMs);
    try {
      for await (const part of child.stdout) {
        total += part.length;
        if (expired || total > maxBytes) throw Error();
        yield part;
      }
      if (!await closed || expired || !total) throw Error();
    } catch {
      throw Error('Database dump incomplete');
    } finally {
      clearTimeout(timer);
      stop();
      await closed;
    }
  }
  return Object.freeze({kind,streamId,open});
}
