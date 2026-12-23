// Called by the consumer's existing scheduled job; no independent scheduler.
// Context must be a trusted, authorized worker context. Destination is resolved
// by the consumer from the scoped contact reference, never stored in Calendar.
export function createCalendarReminderHandler({calendar,notification,resolveDestination,now=()=>Date.now()}){
 return async function remind(ctx,{bookingId,revision}){
  const b=await calendar.get(ctx,bookingId);
  if(!b||b.status!=='active'||b.revision!==revision||!b.contactId||Date.parse(b.start)<=now())return {accepted:false,reason:'stale_booking'};
  const route=await resolveDestination(ctx,b.contactId);
  if(!route)return {accepted:false,reason:'no_destination'};
  return notification.send({channel:route.channel,to:route.destination,kind:'reminder',data:{title:'Напоминание о занятии',body:'Предстоящее занятие: '+b.start+' (UTC).'}});
 };
}
