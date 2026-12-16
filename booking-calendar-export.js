const validId=id=>typeof id==='string'&&/^[A-Za-z0-9-]{1,128}$/.test(id);
function stamp(epoch){
 if(!Number.isSafeInteger(epoch)||epoch<0||epoch>253402300799)throw Error('Invalid calendar time.');
 return new Date(epoch*1000).toISOString().replace(/[-:]/g,'').replace('.000','');
}
function eventTimes(booking){
 if(!booking||booking.status!=='confirmed'||!validId(booking.id)||booking.ends_at<=booking.starts_at)throw Error('Only confirmed appointments can be exported.');
 return {start:stamp(booking.starts_at),end:stamp(booking.ends_at)};
}
// RFC 5545 content lines must be folded at 75 UTF-8 octets, not characters.
export function foldCalendarLine(line){
 const encoder=new TextEncoder();let result='',width=0;
 for(const ch of line){const size=encoder.encode(ch).length;if(width+size>75){result+='\r\n ';width=1;}result+=ch;width+=size;}
 return result;
}
export function calendarText(value){
 return String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
}
function eventTitle(booking,includeService){return includeService?'Appointment: '+String(booking.service??'').slice(0,120):'BusinessCheck appointment';}
export function buildBookingCalendar(bookings,{now=Math.floor(Date.now()/1000),includeService=false}={}){
 if(!Array.isArray(bookings)||bookings.length>200)throw Error('Invalid calendar export.');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//BusinessCheck AI//Appointment Calendar//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH'];
 const seen=new Set();
 for(const booking of bookings){
  const {start,end}=eventTimes(booking);if(seen.has(booking.id))continue;seen.add(booking.id);
  const sequence=Number.isSafeInteger(booking.revision)&&booking.revision>=1?Math.min(booking.revision-1,2147483647):0;
  lines.push('BEGIN:VEVENT','UID:'+booking.id+'@booking.businesscheck.pages.dev','DTSTAMP:'+stamp(now),'DTSTART:'+start,'DTEND:'+end,'SEQUENCE:'+sequence,'SUMMARY:'+calendarText(eventTitle(booking,includeService)),'STATUS:CONFIRMED','CLASS:PRIVATE','TRANSP:OPAQUE','END:VEVENT');
 }
 lines.push('END:VCALENDAR');return lines.map(foldCalendarLine).join('\r\n')+'\r\n';
}
export function googleBookingCalendarLink(booking,{includeService=false}={}){
 const {start,end}=eventTimes(booking);
 const params=new URLSearchParams({action:'TEMPLATE',text:eventTitle(booking,includeService),dates:start+'/'+end});
 return 'https://calendar.google.com/calendar/render?'+params;
}
