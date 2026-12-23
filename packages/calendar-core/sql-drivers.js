// Pools are supplied by the consuming application (pg or mysql2/promise).
const dates=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v instanceof Date?v.toISOString():v]));
const pgSql=sql=>{let i=0;return sql.replace(/\?/g,()=>'$'+(++i));};
export function createPostgresCalendarDriver(pool){
 return {async transaction(fn){
  const c=await pool.connect();let destroyed=false;
  try{
   await c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
   const result=await fn({
    query:async(sql,p)=>(await c.query(pgSql(sql),p)).rows.map(dates),
    execute:async(sql,p)=>(await c.query(pgSql(sql),p)).rowCount
   });
   await c.query('COMMIT');return result;
  }catch(e){try{await c.query('ROLLBACK');}catch{destroyed=true;c.release(true);throw e;}throw e;}
  finally{if(!destroyed)c.release();}
 }};
}
const mysqlParams=p=>p.map(v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)?v.slice(0,-1).replace('T',' '):v);
export function createMysqlCalendarDriver(pool){
 return {async transaction(fn){
  const c=await pool.getConnection();let destroyed=false;
  try{
   await c.query("SET time_zone = '+00:00'");
   await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
   await c.beginTransaction();
   const result=await fn({
    query:async(sql,p)=>(await c.execute(sql,mysqlParams(p)))[0].map(row=>{
     const r=dates(row);for(const k of ['starts_at','ends_at'])if(typeof r[k]==='string'&&!r[k].endsWith('Z'))r[k]=new Date(r[k].replace(' ','T')+'Z').toISOString();return r;
    }),
    execute:async(sql,p)=>(await c.execute(sql,mysqlParams(p)))[0].affectedRows
   });
   await c.commit();return result;
  }catch(e){try{await c.rollback();}catch{destroyed=true;c.destroy();}throw e;}
  finally{if(!destroyed)c.release();}
 }};
}
