// Only copy fields relevant to the selected document. Never copy private notes,
// communication history, email, phone or other customer metadata automatically.
export function customerTemplateOptions(payload){
 if(!payload||!Array.isArray(payload.records))throw Error('Invalid customer records');
 const ids=new Set(),result=[];
 for(const record of payload.records.slice(0,500)){
  if(!record||typeof record.id!=='string'||!record.id||record.id.length>128||ids.has(record.id)||typeof record.name!=='string'||!record.name.trim())continue;
  ids.add(record.id);
  result.push({id:record.id,name:record.name.trim().slice(0,120),service:typeof record.service==='string'?record.service.trim().slice(0,200):''});
 }
 return result.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
export function customerTemplateFields(customer){
 if(!customer||typeof customer.name!=='string'||!customer.name.trim())throw Error('Choose a customer');
 return {customer:customer.name.trim().slice(0,120),...(typeof customer.service==='string'&&customer.service.trim()?{scope:customer.service.trim().slice(0,200)}:{})};
}
