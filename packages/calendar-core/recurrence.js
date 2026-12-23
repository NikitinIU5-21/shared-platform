// Expand local weekly start times into UTC intervals. No persistence side effects.
export function expandWeekly({localStart,timeZone,count,durationMinutes}){
 if(typeof localStart!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localStart)||!Number.isInteger(count)||count<1||count>52||!Number.isInteger(durationMinutes)||durationMinutes<1||durationMinutes>1440)throw new TypeError('Invalid recurrence');
 const base=Date.parse(localStart+':00Z');
 if(!Number.isFinite(base)||new Date(base).toISOString().slice(0,16)!==localStart)throw new TypeError('Invalid local date');
 if(typeof timeZone!=='string'||!timeZone)throw new TypeError('Invalid timezone');
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const local=t=>{const p=Object.fromEntries(fmt.formatToParts(t).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;};
 return Array.from({length:count},(_,i)=>{
  const target=base+i*7*86400000, label=new Date(target).toISOString().slice(0,16);
  // Collect nearby timezone offsets, then validate each candidate by roundtrip.
  const offsets=new Set();
  for(let h=-36;h<=36;h+=3){const t=target+h*3600000;offsets.add(Date.parse(local(t)+':00Z')-t);}
  const matches=[...offsets].map(o=>target-o).filter(t=>local(t)===label);
  if(matches.length!==1)throw new RangeError('Ambiguous or nonexistent local time: '+label);
  return {start:new Date(matches[0]).toISOString(),end:new Date(matches[0]+durationMinutes*60000).toISOString()};
 });
}
