export const contractStatuses=Object.freeze(['draft','review','sent','active','ended']);
export const contractStatusLabels=Object.freeze({draft:'Draft',review:'Under review',sent:'Sent (recorded manually)',active:'Active (recorded manually)',ended:'Ended'});
export function validContractDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01'||value>'2200-12-31')return false;
 const date=new Date(value+'T00:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function validTracking(record){
 return (!Object.hasOwn(record,'status')||contractStatuses.includes(record.status))&&['expiresOn','renewalReviewOn'].every(key=>!Object.hasOwn(record,key)||record[key]===''||validContractDate(record[key]));
}
export function localContractDate(now=new Date()){
 return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
export function contractDeadlines(records,today,days=30){
 if(!validContractDate(today)||!Number.isInteger(days)||days<0||days>365)throw Error('Invalid date range');
 const base=Date.parse(today+'T00:00:00Z'),result=[];
 for(const r of records){
  if(!['sent','active'].includes(r.status))continue;
  for(const [key,label] of [['expiresOn','Expiration'],['renewalReviewOn','Renewal review']]){
   if(!validContractDate(r[key]))continue;
   const remaining=(Date.parse(r[key]+'T00:00:00Z')-base)/86400000;
   if(remaining<=days)result.push({id:r.id,name:r.name,type:label,date:r[key],daysRemaining:remaining});
  }
 }
 return result.sort((a,b)=>a.daysRemaining-b.daysRemaining||a.name.localeCompare(b.name)||a.type.localeCompare(b.type));
}
