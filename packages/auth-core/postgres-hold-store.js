const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c,withHold=false){if(!c||!id(c.applicationId)||!id(c.subjectId)||(withHold&&!hex(c.holdId)))throw new TypeError('Invalid auth hold scope');return [c.applicationId,c.subjectId];}
export function createPostgresAuthHoldStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async place(c){
      const a=args(c,true),{purpose=null,documentVersion=null}=c;
      if(!((purpose===null&&documentVersion===null)||(id(purpose,64)&&id(documentVersion,64))))throw new TypeError('Invalid consent scope');
      const db=await pool.connect();try{
        await db.query('BEGIN');
        const account=(await db.query('SELECT 1 FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a)).rowCount;
        if(!account){await db.query('COMMIT');return null;}
        if(purpose!==null&&!(await db.query('SELECT 1 FROM shared_auth_consents WHERE application_id=$1 AND subject_id=$2 AND purpose=$3 AND document_version=$4 FOR UPDATE',[...a,purpose,documentVersion])).rowCount){await db.query('COMMIT');return null;}
        if(Number((await db.query('SELECT count(*) AS n FROM shared_auth_preservation_holds WHERE application_id=$1 AND subject_id=$2',a)).rows[0].n)>=100)throw new Error('Auth hold limit exceeded');
        const r=(await db.query('INSERT INTO shared_auth_preservation_holds(application_id,subject_id,hold_id,purpose,document_version,created_at) VALUES($1,$2,$3,$4,$5,floor(extract(epoch from clock_timestamp()))::bigint) RETURNING created_at',[...a,c.holdId,purpose,documentVersion])).rows[0];
        await db.query('COMMIT');return {holdId:c.holdId,purpose,documentVersion,createdAt:Number(r.created_at)};
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    },
    async release(c){return (await pool.query('DELETE FROM shared_auth_preservation_holds WHERE application_id=$1 AND subject_id=$2 AND hold_id=$3',[...args(c,true),c.holdId])).rowCount===1;},
    async list(c){return (await pool.query('SELECT hold_id,purpose,document_version,created_at FROM shared_auth_preservation_holds WHERE application_id=$1 AND subject_id=$2 ORDER BY created_at,hold_id',args(c))).rows.map(r=>({holdId:r.hold_id,purpose:r.purpose,documentVersion:r.document_version,createdAt:Number(r.created_at)}));}
  };
}
