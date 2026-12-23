// Driver contract: transaction(fn) pins a connection, commits on success and rolls back on error.
// query(sql, params) returns rows; execute(sql, params) returns affected row count.
// Driver translates ? placeholders and normalizes timestamps to canonical UTC ISO strings.
// Transactions must use READ COMMITTED; MySQL must use UTC.
export function createSqlCalendarStore(driver){
 const scope=s=>[s.applicationId,s.workspaceId];
 const where='application_id=? AND workspace_id=?';
 const lock=async(tx,s,id)=>{
  const rows=await tx.query('SELECT availability_configured FROM calendar_resources WHERE '+where+' AND id=? FOR UPDATE',[...scope(s),id]);
  if(!rows.length)throw new Error('Resource not found');
  return rows[0];
 };
 const read=async(tx,s,id)=>{
  const [r]=await tx.query('SELECT id,resource_id,contact_id,starts_at,ends_at,status,revision FROM calendar_bookings WHERE '+where+' AND id=?',[...scope(s),id]);
  return r?{id:r.id,resourceId:r.resource_id,contactId:r.contact_id,start:r.starts_at,end:r.ends_at,status:r.status,revision:Number(r.revision)}:null;
 };
 const insertBooking=async(tx,s,b)=>{
  const r=await lock(tx,s,b.resourceId);
  if(r.availability_configured===true||Number(r.availability_configured)===1){
   const rows=await tx.query('SELECT resource_id FROM calendar_availability WHERE '+where+' AND resource_id=? AND starts_at<=? AND ends_at>=?',[...scope(s),b.resourceId,b.start,b.end]);
   if(!rows.length)throw new Error('Resource unavailable');
  }
  const conflicts=await tx.query("SELECT id FROM calendar_bookings WHERE "+where+" AND resource_id=? AND status='active' AND starts_at<? AND ends_at>?",[...scope(s),b.resourceId,b.end,b.start]);
  if(conflicts.length)throw new Error('Booking conflict');
  await tx.execute('INSERT INTO calendar_bookings(application_id,workspace_id,id,resource_id,contact_id,starts_at,ends_at,status,revision) VALUES (?,?,?,?,?,?,?,?,?)',[...scope(s),b.id,b.resourceId,b.contactId,b.start,b.end,b.status,b.revision]);return {...b};
 };
 return {
 async createResource(s,r){return driver.transaction(async tx=>{
  await tx.execute('INSERT INTO calendar_resources(application_id,workspace_id,id,name) VALUES (?,?,?,?)',[...scope(s),r.id,r.name]);return {...r};
 });},
 async setAvailability(s,id,windows){return driver.transaction(async tx=>{
  await lock(tx,s,id);
  await tx.execute('DELETE FROM calendar_availability WHERE '+where+' AND resource_id=?',[...scope(s),id]);
  for(const w of windows)await tx.execute('INSERT INTO calendar_availability(application_id,workspace_id,resource_id,starts_at,ends_at) VALUES (?,?,?,?,?)',[...scope(s),id,w.start,w.end]);
  await tx.execute('UPDATE calendar_resources SET availability_configured=TRUE WHERE '+where+' AND id=?',[...scope(s),id]);return windows.map(w=>({...w}));
 });},
 async book(s,b){return driver.transaction(tx=>insertBooking(tx,s,b));},
 async bookSeries(s,rows){return driver.transaction(async tx=>{
  if(!rows.length||rows.length>52||rows.some(b=>b.resourceId!==rows[0].resourceId))throw new Error('Invalid booking series');
  const result=[];for(const b of rows)result.push(await insertBooking(tx,s,b));return result;
 });},
 async list(s,{start,end,resourceId,limit}){return driver.transaction(async tx=>{
  if(!Number.isInteger(limit)||limit<1||limit>500)throw new TypeError('Invalid limit');
  const rows=await tx.query('SELECT id,resource_id,contact_id,starts_at,ends_at,status,revision FROM calendar_bookings WHERE '+where+' AND starts_at<? AND ends_at>?'+(resourceId===null?'':' AND resource_id=?')+' ORDER BY starts_at,id LIMIT '+limit,[...scope(s),end,start,...(resourceId===null?[]:[resourceId])]);
  return rows.map(r=>({id:r.id,resourceId:r.resource_id,contactId:r.contact_id,start:r.starts_at,end:r.ends_at,status:r.status,revision:Number(r.revision)}));
 });},
 async get(s,id){return driver.transaction(tx=>read(tx,s,id));},
 async cancel(s,id,revision){return driver.transaction(async tx=>{
  const b=await read(tx,s,id);if(!b)throw new Error('Booking conflict');
  await lock(tx,s,b.resourceId);
  const n=await tx.execute("UPDATE calendar_bookings SET status='cancelled',revision=revision+1 WHERE "+where+" AND id=? AND revision=? AND status='active'",[...scope(s),id,revision]);
  if(n!==1)throw new Error('Booking conflict');return read(tx,s,id);
 });}
 };
}
