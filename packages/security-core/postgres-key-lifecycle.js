import {lifecycleScope} from './key-lifecycle.js';
const args=c=>{const s=lifecycleScope(c);return [s.applicationId,s.environment,s.purpose];};
export function createPostgresKeyLifecycleStore(pool){
  if(typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async ensure(c){await pool.query("INSERT INTO shared_key_lifecycle_registry(application_id,environment,purpose,registry) VALUES($1,$2,$3,'[]'::jsonb) ON CONFLICT(application_id,environment,purpose) DO NOTHING",args(c));},
    async read(c){
      const row=(await pool.query('SELECT revision,registry FROM shared_key_lifecycle_registry WHERE application_id=$1 AND environment=$2 AND purpose=$3',args(c))).rows[0];
      if(!row)throw new Error('Registry not found');
      return {revision:Number(row.revision),registry:row.registry};
    },
    async advance(c,revision,registry){
      if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER)throw new TypeError('Invalid revision');
      const r=await pool.query('UPDATE shared_key_lifecycle_registry SET revision=revision+1,registry=$5 WHERE application_id=$1 AND environment=$2 AND purpose=$3 AND revision=$4',[...args(c),revision,JSON.stringify(registry)]);
      return r.rowCount===1;
    }
  };
}
