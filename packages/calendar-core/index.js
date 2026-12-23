import {expandWeekly} from './recurrence.js';
import {randomUUID} from 'node:crypto';
const valid=v=>typeof v==='string'&&v.trim().length>0&&v.length<=128;
function instant(v){if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))throw new TypeError('Invalid UTC instant');const normalized=v.includes('.')?v.replace(/\.(\d+)Z$/,(_,digits)=>'.'+digits.padEnd(3,'0')+'Z'):v.slice(0,-1)+'.000Z';if(new Date(v).toISOString()!==normalized)throw new TypeError('Invalid UTC instant');return normalized;}
export function createCalendarService({applicationId,store,authorize}){
 if(!valid(applicationId)||!store||typeof authorize!=='function')throw new TypeError('Invalid calendar configuration');
 async function scope(ctx,action){if(!valid(ctx?.workspaceId)||!valid(ctx?.actorId))throw new TypeError('Invalid context');const s={applicationId,workspaceId:ctx.workspaceId,actorId:ctx.actorId};if(await authorize(s,action)!==true)throw new Error('Forbidden');return s;}
 return {
 async createResource(ctx,{name}){const s=await scope(ctx,'resource.create');if(!valid(name))throw new TypeError('Invalid resource name');return store.createResource(s,{id:randomUUID(),name});},
 async setAvailability(ctx,resourceId,windows){const s=await scope(ctx,'resource.availability');if(!valid(resourceId)||!Array.isArray(windows)||windows.length>366)throw new TypeError('Invalid availability');const normalized=windows.map(w=>{const start=instant(w.start),end=instant(w.end);if(start>=end)throw new TypeError('Invalid interval');return {start,end};});return store.setAvailability(s,resourceId,normalized);},
 async book(ctx,{resourceId,start,end,contactId=null}){const s=await scope(ctx,'booking.create');if(!valid(resourceId)||(contactId!==null&&!valid(contactId)))throw new TypeError('Invalid reference');start=instant(start);end=instant(end);if(start>=end)throw new TypeError('Invalid interval');return store.book(s,{id:randomUUID(),resourceId,start,end,contactId,status:'active',revision:1});},
 async bookWeekly(ctx,{resourceId,contactId=null,...rule}){const s=await scope(ctx,'booking.create');if(!valid(resourceId)||(contactId!==null&&!valid(contactId)))throw new TypeError('Invalid reference');const rows=expandWeekly(rule).map(w=>({...w,id:randomUUID(),resourceId,contactId,status:'active',revision:1}));return store.bookSeries(s,rows);},
 async list(ctx,{start,end,resourceId=null,limit=100}){const s=await scope(ctx,'booking.read');start=instant(start);end=instant(end);if(start>=end||(resourceId!==null&&!valid(resourceId))||!Number.isInteger(limit)||limit<1||limit>500)throw new TypeError('Invalid list filter');return store.list(s,{start,end,resourceId,limit});},
 async get(ctx,id){return store.get(await scope(ctx,'booking.read'),id);},
 async cancel(ctx,id,revision){return store.cancel(await scope(ctx,'booking.cancel'),id,revision);}
 };
}
export function createMemoryCalendarStore(){
 const resources=new Map(),bookings=new Map();const key=(s,id)=>JSON.stringify([s.applicationId,s.workspaceId,id]);const copy=v=>v?{...v}:null;
 return {
 async createResource(s,r){resources.set(key(s,r.id),copy(r));return copy(r);},
 async setAvailability(s,id,windows){const r=resources.get(key(s,id));if(!r)throw new Error('Resource not found');r.windows=windows.map(copy);return r.windows.map(copy);},
 async book(s,b){const resource=resources.get(key(s,b.resourceId));if(!resource)throw new Error('Resource not found');if(resource.windows&&!resource.windows.some(w=>w.start<=b.start&&b.end<=w.end))throw new Error('Resource unavailable');for(const r of bookings.values()){if(r.scope===key(s,b.resourceId)&&r.booking.status==='active'&&r.booking.start<b.end&&b.start<r.booking.end)throw new Error('Booking conflict');}bookings.set(key(s,b.id),{scope:key(s,b.resourceId),booking:copy(b)});return copy(b);},
 async bookSeries(s,rows){const pending=[];for(const b of rows){const resource=resources.get(key(s,b.resourceId));if(!resource)throw new Error('Resource not found');if(resource.windows&&!resource.windows.some(w=>w.start<=b.start&&b.end<=w.end))throw new Error('Resource unavailable');const scoped=key(s,b.resourceId);for(const r of [...bookings.values(),...pending])if(r.scope===scoped&&r.booking.status==='active'&&r.booking.start<b.end&&b.start<r.booking.end)throw new Error('Booking conflict');pending.push({scope:scoped,booking:copy(b)});}for(const r of pending)bookings.set(key(s,r.booking.id),r);return pending.map(r=>copy(r.booking));},
 async list(s,{start,end,resourceId,limit}){return [...bookings.values()].filter(r=>r.scope===key(s,r.booking.resourceId)&&r.booking.start<end&&r.booking.end>start&&(resourceId===null||r.booking.resourceId===resourceId)).map(r=>copy(r.booking)).sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id)).slice(0,limit);},
 async get(s,id){return copy(bookings.get(key(s,id))?.booking);},
 async cancel(s,id,revision){const b=bookings.get(key(s,id))?.booking;if(!b||b.revision!==revision||b.status!=='active')throw new Error('Booking conflict');b.status='cancelled';b.revision++;return copy(b);}
 };
}
