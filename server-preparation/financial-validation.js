export const validCustomerLinkId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(id);
export function validFinancialRecord(q){return !!q&&typeof q.id==='string'&&q.id.length>0&&typeof q.customer==='string'&&(!Object.hasOwn(q,'customerId')||(validCustomerLinkId(q.customerId)&&validLinkedTime(q.createdAt)))&&typeof q.createdAt==='string'&&Number.isFinite(Date.parse(q.createdAt))&&Array.isArray(q.items)&&q.items.length>0&&q.items.length<=50&&q.items.every(i=>i&&typeof i.description==='string'&&Number.isFinite(i.quantity)&&i.quantity>0&&Number.isSafeInteger(i.price)&&i.price>=0)&&['subtotal','taxCents','total'].every(k=>Number.isSafeInteger(q[k])&&q[k]>=0)&&q.subtotal===q.items.reduce((sum,i)=>sum+Math.round(i.quantity*i.price),0)&&q.total===q.subtotal+q.taxCents&&(q.paidCents===undefined||(Number.isSafeInteger(q.paidCents)&&q.paidCents>=0&&q.paidCents<=q.total))&&(q.payments===undefined||(Array.isArray(q.payments)&&q.payments.every(p=>p&&Number.isSafeInteger(p.amountCents)&&p.amountCents>0&&typeof p.recordedAt==='string')));}
// Manual clerical corrections are not refunds or money movement. The original
// entry remains immutable; the correction is effective in the original reporting
// month, but its distinct recorded timestamp remains in the audit history.
export function paymentAuditEntries(invoice){
 const payments=invoice.payments||[], corrections=invoice.paymentCorrections||[];
 const originals=new Map(payments.map(p=>[p.id,p]));
 return [...payments.map(p=>({id:p.id,paymentId:p.id,recordedAt:p.recordedAt,effectiveAt:p.recordedAt,amountCents:p.amountCents,kind:'payment'})),
 ...corrections.map(c=>{const p=originals.get(c.paymentId);if(!p)throw Error('Unknown corrected payment');return {id:c.id,paymentId:c.paymentId,recordedAt:c.recordedAt,effectiveAt:p.recordedAt,amountCents:-p.amountCents,kind:'correction'};})];
}
function validPaymentCorrections(invoice){
 if(!Object.hasOwn(invoice,'paymentCorrections'))return true;
 if(!invoice.customerId||!['issued','void'].includes(invoice.status)||!Array.isArray(invoice.paymentCorrections)||invoice.paymentCorrections.length>200)return false;
 const payments=invoice.payments||[],originals=new Map(payments.map(p=>[p.id,p])),ids=new Set(originals.keys()),targets=new Set();
 for(const c of invoice.paymentCorrections){
  if(!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).length!==3||!validCustomerLinkId(c.id)||ids.has(c.id)||!validCustomerLinkId(c.paymentId)||targets.has(c.paymentId)||typeof c.recordedAt!=='string')return false;
  const p=originals.get(c.paymentId),at=Date.parse(c.recordedAt);
  if(!p||!Number.isFinite(at)||new Date(at).toISOString()!==c.recordedAt||!Number.isFinite(Date.parse(p.recordedAt))||at<Date.parse(p.recordedAt))return false;
  ids.add(c.id);targets.add(c.paymentId);
 }
 return true;
}
// Voiding is restricted to issued linked invoices with no payment history.
export function canVoidInvoice(i){return !!i?.customerId&&i.status==='issued'&&i.paidCents===0&&!(i.payments||[]).length&&!(i.paymentCorrections||[]).length;}
function validVoid(i){
 if(i.status!=='void')return !Object.hasOwn(i,'voidedAt');
 if(!i.customerId||i.paidCents!==0||(i.payments||[]).length||(i.paymentCorrections||[]).length||typeof i.voidedAt!=='string')return false;
 const at=Date.parse(i.voidedAt);
 return Number.isFinite(at)&&new Date(at).toISOString()===i.voidedAt&&at>=Date.parse(i.createdAt)&&(!i.issuedAt||validLinkedTime(i.issuedAt)&&at>=Date.parse(i.issuedAt));
}
function sameRecord(a,b){return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&JSON.stringify(a[k])===JSON.stringify(b[k]));}
function netPaymentTotal(invoice){
 let net=0;
 for(const entry of paymentAuditEntries(invoice)){net+=entry.amountCents;if(!Number.isSafeInteger(net))return null;}
 return net;
}
export function validFinancialPayload(payload){if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;for(const key of ['quotes','invoices']){if(!Object.hasOwn(payload,key))continue;const records=payload[key];if(!Array.isArray(records)||records.length>100||!records.every(validFinancialRecord)||new Set(records.map(q=>q.id)).size!==records.length)return false;}const invoices=payload.invoices||[],quotes=new Map((payload.quotes||[]).map(q=>[q.id,q]));if([...quotes.values()].some(q=>Object.hasOwn(q,'paymentCorrections')||Object.hasOwn(q,'voidedAt')))return false;return invoices.every(i=>typeof i.quoteId==='string'&&['draft','issued','void'].includes(i.status)&&validVoid(i)&&Number.isSafeInteger(i.paidCents)&&(!i.payments||i.payments.length<=200)&& validPaymentCorrections(i)&&netPaymentTotal(i)===i.paidCents)&&new Set(invoices.filter(i=>i.status!=='void').map(i=>i.quoteId)).size===invoices.filter(i=>i.status!=='void').length&&invoices.every(i=>{const quote=quotes.get(i.quoteId);return !i.customerId&&!quote?.customerId||!!quote&&quote.status==='accepted'&&i.customerId===quote.customerId&&sameSnapshot(i,quote)&&linkedPaymentsValid(i);});}

const expenseCategories=new Set(['Fuel and transportation','Materials and supplies','Employee labor','Equipment and maintenance','Advertising and marketing','Insurance','Utilities','Other']);
function validDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;}
export function validExpensePayload(p){if(!p||typeof p!=='object'||Array.isArray(p))return false;if(!Object.hasOwn(p,'expenses'))return true;const a=p.expenses;return Array.isArray(a)&&a.length<=500&&a.every(r=>r&&typeof r.id==='string'&&r.id.length>0&&r.id.length<=128&&validDate(r.date)&&expenseCategories.has(r.category)&&Number.isSafeInteger(r.amountCents)&&r.amountCents>0&&r.amountCents<=100000000&&typeof r.description==='string'&&r.description.length<=250&&typeof r.createdAt==='string'&&Number.isFinite(Date.parse(r.createdAt)))&&new Set(a.map(r=>r.id)).size===a.length;}


// Linked records are a new opt-in path. They are private historical snapshots, not live charges.
// A link can only be created for a new draft quote; existing linked records are not silently
// relinked, removed, rewritten after acceptance, or paid before issuance.
// Check the original calendar day before parsing can roll it into another month.
function validLinkedTime(value){
 return typeof value==='string'&&validDate(value.slice(0,10))&&
  /^(?:\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/i.test(value)&&
  Number.isFinite(Date.parse(value));
}
function linkedPaymentsValid(invoice){
 const entries=invoice.payments||[];
 return (invoice.status==='issued'||entries.length===0)&&entries.every(p=>validCustomerLinkId(p.id)&&validLinkedTime(p.recordedAt))&&new Set(entries.map(p=>p.id)).size===entries.length;
}
function sameSnapshot(a,b){
 return a.customer===b.customer&&a.subtotal===b.subtotal&&a.taxCents===b.taxCents&&a.total===b.total&&Array.isArray(a.items)&&Array.isArray(b.items)&&a.items.length===b.items.length&&a.items.every((item,i)=>item.description===b.items[i].description&&item.quantity===b.items[i].quantity&&item.price===b.items[i].price);
}
// Validate newly supplied calendar fields; unchanged legacy imports remain readable.
function optionalDayChange(before,after,key){
 return (before&&before[key]===after[key])||after[key]===undefined||after[key]===null||validDate(after[key]);
}
function linkedIssuanceChange(before,after,now){
 if(before?.issuedAt!==undefined&&before.issuedAt!==null)return before.issuedAt===after.issuedAt;
 if(after.issuedAt===undefined||after.issuedAt===null)return true;
 if(after.status!=='issued'||!validLinkedTime(after.issuedAt))return false;
 const at=Date.parse(after.issuedAt);
 return at>=Date.parse(after.createdAt)&&(now===null||Number.isFinite(now)&&at<=now);
}
export function linkedFinancialChange(previous,next,now=null){
 if(!validFinancialPayload(next))return null;
 const oldQuotes=new Map((Array.isArray(previous?.quotes)?previous.quotes:[]).filter(q=>q?.id).map(q=>[q.id,q]));
 const oldInvoices=new Map((Array.isArray(previous?.invoices)?previous.invoices:[]).filter(i=>i?.id).map(i=>[i.id,i]));
 const quotes=new Map((next.quotes||[]).map(q=>[q.id,q])),invoices=new Map((next.invoices||[]).map(i=>[i.id,i]));
 for(const q of oldQuotes.values())if(q.customerId){
  const updated=quotes.get(q.id);
  if(!updated||updated.createdAt!==q.createdAt||updated.customerId!==q.customerId||!sameSnapshot(updated,q))return null;
 }
 for(const i of oldInvoices.values())if(i.customerId){
  const updated=invoices.get(i.id),payments=i.payments||[];
  if(!updated||updated.createdAt!==i.createdAt||updated.customerId!==i.customerId||updated.quoteId!==i.quoteId||!sameSnapshot(updated,i)||i.status==='issued'&&!['issued','void'].includes(updated.status))return null;
  if(i.status==='void'){if(!sameRecord(i,updated))return null;continue;}
  if(updated.status==='void'){
   if(!canVoidInvoice(i)||now!==null&&(!Number.isFinite(now)||Date.parse(updated.voidedAt)>now))return null;
   const {voidedAt,...rest}=updated;
   if(!sameRecord(i,{...rest,status:'issued'}))return null;
   continue;
  }
  const entries=updated.payments||[];
  if(entries.length<payments.length||payments.some((p,index)=>JSON.stringify(p)!==JSON.stringify(entries[index]))||entries.length>payments.length&&i.status!=='issued')return null;
  // New manual entries cannot be future-dated or batched for an invoice.
  // Previously saved records remain intact, including legacy imports.
  if(entries.length>payments.length){
   if(entries.length!==payments.length+1)return null;
   const at=Date.parse(entries[payments.length].recordedAt);
   if(now!==null&&(!Number.isFinite(now)||at>now))return null;
  }
  const before=i.paymentCorrections||[],after=updated.paymentCorrections||[];
  if(after.length<before.length||before.some((c,index)=>JSON.stringify(c)!==JSON.stringify(after[index]))||after.length>before.length+1)return null;
  if(after.length>before.length){
   const correction=after[before.length];
   if(i.status!=='issued'||entries.length!==payments.length||!payments.some(p=>p.id===correction.paymentId)||now!==null&&(!Number.isFinite(now)||Date.parse(correction.recordedAt)>now))return null;
  }
 }
 const added=[];
 for(const q of quotes.values())if(q.customerId){
  const previousQuote=oldQuotes.get(q.id);
  if(!['draft','sent','accepted','declined'].includes(q.status)&&previousQuote?.status!==q.status)return null;
  if(!optionalDayChange(previousQuote,q,'validThrough'))return null;
  if(!previousQuote){if(q.status!=='draft')return null;added.push({id:q.customerId,name:q.customer});}
  else if(previousQuote.customerId!==q.customerId)return null;
 }
 for(const i of invoices.values())if(i.customerId){
  const previousInvoice=oldInvoices.get(i.id);
  if(!optionalDayChange(previousInvoice,i,'dueDate')||!linkedIssuanceChange(previousInvoice,i,now))return null;
  if(previousInvoice){if(previousInvoice.customerId!==i.customerId)return null;}
  else if(oldQuotes.get(i.quoteId)?.status!=='accepted'||i.status!=='draft'||i.paidCents!==0||[...oldInvoices.values()].some(prior=>prior.quoteId===i.quoteId&&prior.status!=='void'))return null;
 }
 return added;
}
export function linkedCustomersExist(links,payload){
 if(!Array.isArray(links)||!Array.isArray(payload?.records)||payload.records.length>500)return false;
 return links.every(link=>{const matches=payload.records.filter(r=>r?.id===link.id);return matches.length===1&&typeof matches[0].name==='string'&&matches[0].name.trim()===link.name;});
}

