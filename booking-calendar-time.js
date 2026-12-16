export function bookingLocalToEpoch(value,timezone){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw Error('Choose a date and time.');
 const naive=Date.parse(value+':00Z');
 if(!Number.isFinite(naive)||new Date(naive).toISOString().slice(0,16)!==value)throw Error('Invalid date or time.');
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const local=ms=>{const p=Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;};
 const offsets=new Set();
 for(const shift of [-36,-24,-12,0,12,24,36]){
  const instant=naive+shift*3600000;
  offsets.add(Date.parse(local(instant)+':00Z')-instant);
 }
 const matches=[...offsets].map(offset=>naive-offset).filter(ms=>local(ms)===value);
 if(matches.length!==1)throw Error(matches.length?'This time occurs twice because of daylight saving. Choose another time.':'This local time does not exist. Choose another time.');
 return matches[0]/1000;
}
export function bookingDayKey(epoch,timezone){
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
 const p=Object.fromEntries(fmt.formatToParts(new Date(epoch*1000)).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
export function bookingRangeLabel(start,end,timezone){
 const fmt=new Intl.DateTimeFormat('en-US',{timeZone:timezone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
 return fmt.format(new Date(start*1000))+' – '+fmt.format(new Date(end*1000));
}
