import {customerDocument,saveCustomerDocument} from './customer-api.js';
export function mountCustomerManager(root,workspace){
 const heading=document.createElement('h2');heading.textContent='Customers';
 const status=document.createElement('p');status.setAttribute('role','status');
 const form=document.createElement('form'),fields={};
 for(const [key,title,type,max] of [['name','Customer name','text',120],['email','Email','email',254],['phone','Phone','tel',40],['service','Service','text',200],['notes','Notes','text',1000]]){
  const label=document.createElement('label'),input=document.createElement('input');label.textContent=title+' ';label.style.display='block';input.type=type;input.maxLength=max;input.required=key==='name';label.append(input);form.append(label);fields[key]=input;
 }
 const save=document.createElement('button');save.type='submit';save.textContent='Add customer';save.disabled=true;form.append(save);
 const search=document.createElement('input');search.type='search';search.placeholder='Search customers';search.setAttribute('aria-label','Search customers');
 const list=document.createElement('ul');root.replaceChildren(heading,status,search,list,form);
 let records=[],revision=0,payload={},ready=false,busy=false;
 function render(){const q=search.value.trim().toLowerCase();list.replaceChildren();for(const record of records){if(![record.name,record.email,record.phone,record.service].some(v=>String(v||'').toLowerCase().includes(q)))continue;const li=document.createElement('li');li.textContent=[record.name,record.service,record.phone,record.email].filter(Boolean).join(' · ');list.append(li);}if(!list.children.length){const li=document.createElement('li');li.textContent='No matching customers.';list.append(li);}}
 search.oninput=render;
 async function load(){try{const doc=await customerDocument(workspace,'customers');if(!doc.payload||!Array.isArray(doc.payload.records))throw Error('Unsupported customer format');payload=doc.payload;records=payload.records;revision=doc.revision;}catch(error){if(error.status!==404){status.textContent='Unable to load customers.';return;}}ready=true;save.disabled=false;render();status.textContent=records.length+' customers';}
 form.onsubmit=async event=>{event.preventDefault();if(!ready||busy||!fields.name.value.trim())return;if(records.length>=500){status.textContent='Workspace customer limit reached.';return;}busy=true;save.disabled=true;for(const input of Object.values(fields))input.disabled=true;try{const record={id:crypto.randomUUID(),createdAt:new Date().toISOString(),...Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value.trim()]))};const next=[...records,record];const nextPayload={...payload,records:next};const result=await saveCustomerDocument(workspace,'customers',nextPayload,revision);records=next;payload=nextPayload;revision=result.revision;form.reset();render();status.textContent='Customer saved.';}catch(error){status.textContent=error.status===409?'Customer list changed elsewhere. Reload before saving.':'Unable to save customer.';}finally{busy=false;save.disabled=false;for(const input of Object.values(fields))input.disabled=false;}};
 void load();
}
