import {normalizeContactPhone} from './website-contact-buttons.js';
function canonicalPhone(value){try{return normalizeContactPhone(value);}catch{return '';}}
const canonicalEmail=value=>typeof value==='string'?value.trim().toLowerCase():'';
export function prepareLeadCustomer(payload,lead,{id,now,followUp=''}={}){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||!Array.isArray(payload.records))throw Error('Unsupported customer records.');
 if(!lead||typeof lead.id!=='string'||!lead.id||typeof lead.name!=='string'||!lead.name.trim()||lead.name.length>120||!id||!now)throw Error('Invalid lead.');
 const phone=canonicalPhone(lead.phone),email=canonicalEmail(lead.email);
 if(!phone&&!email)throw Error('Lead has no valid contact details.');
 if(followUp&&(!/^\d{4}-\d{2}-\d{2}$/.test(followUp)||followUp<'1900-01-01'||followUp>'2200-12-31'||Number.isNaN(Date.parse(followUp))||new Date(followUp).toISOString().slice(0,10)!==followUp))throw Error('Invalid follow-up date.');
 const match=payload.records.find(r=>r.sourceLeadId===lead.id||(phone&&canonicalPhone(r.phone)===phone)||(email&&canonicalEmail(r.email)===email));
 if(match)return {kind:'existing',name:typeof match.name==='string'?match.name:'Existing customer'};
 if(payload.records.length>=500)throw Error('Workspace customer limit reached.');
 const request=String(lead.service_request??'').slice(0,1000);
 const record={id,name:lead.name.trim(),phone,email:String(lead.email??'').trim(),service:request.slice(0,200),notes:request,status:'prospective',lastService:'',nextService:'',followUp,sourceLeadId:lead.id,createdAt:now,updatedAt:now};
 return {kind:'created',payload:{...payload,records:[...payload.records,record]},record};
}
