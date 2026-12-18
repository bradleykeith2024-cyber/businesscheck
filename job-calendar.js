export function calendarDays(month){
 if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Invalid calendar month');
 const first=new Date(month+'-01T00:00:00Z');
 if(!Number.isFinite(first.getTime()))throw Error('Invalid calendar month');
 const cursor=new Date(first),days=[];
 while(cursor.toISOString().slice(0,7)===month){
  days.push(cursor.toISOString().slice(0,10));
  cursor.setUTCDate(cursor.getUTCDate()+1);
 }
 return {offset:first.getUTCDay(),days};
}
export function localMonth(now=new Date()){return String(now.getFullYear()).padStart(4,'0')+'-'+String(now.getMonth()+1).padStart(2,'0');}
export function renderJobCalendar(root,month,jobs,selected,onSelect,truncated=false){
 const {offset,days}=calendarDays(month),counts=new Map();
 for(const job of jobs)counts.set(job.scheduled_date,(counts.get(job.scheduled_date)||0)+1);
 const el=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
 const heading=el('h3','Calendar — '+month),help=el('p','Select a day to view its jobs. The small number under each date is its job count.'+(truncated?' Counts are limited to loaded jobs.':''));
 const clear=el('button','Show entire month');clear.type='button';clear.disabled=!selected;clear.onclick=()=>onSelect('');
 const grid=el('div');grid.className='job-calendar-grid';grid.style.display='grid';grid.style.gridTemplateColumns='repeat(7,minmax(0,1fr))';grid.style.gap='4px';
 for(const day of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']){const label=el('span',day);label.style.textAlign='center';label.style.fontSize='12px';grid.append(label);}
 for(let i=0;i<offset;i++)grid.append(el('span'));
 for(const day of days){
  const count=counts.get(day)||0,button=el('button');
  button.type='button';button.style.margin='0';button.style.minWidth='0';button.style.padding='6px 2px';button.style.minHeight='50px';button.style.border='1px solid #cbdbe6';button.style.borderRadius='6px';button.style.background=selected===day?'#d5eefe':'#fff';button.style.color='#17334b';
  button.setAttribute('aria-label',day+', '+count+' jobs');button.setAttribute('aria-pressed',String(selected===day));
  const number=el('strong',String(Number(day.slice(-2)))),label=el('span',count?String(count):'');number.style.display='block';label.style.display='block';label.style.fontSize='10px';button.append(number,label);button.onclick=()=>onSelect(day===selected?'':day);grid.append(button);
 }
 root.replaceChildren(heading,help,clear,grid);
}
