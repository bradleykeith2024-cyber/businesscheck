export function mountQuoteBuilder(root,profile={}){
const heading=document.createElement('h2');heading.textContent='Create a quote';
const form=document.createElement('form'),fields={};
for(const [key,label,type] of [['customer','Customer name','text'],['description','Service description','text'],['quantity','Quantity','number'],['price','Unit price ($)','number'],['tax','Tax rate (%)','number']]){
const l=document.createElement('label'),i=document.createElement('input');l.style.display='block';l.textContent=label+' ';i.type=type;i.required=true;if(type==='number'){i.min=key==='quantity'?'0.01':'0';i.max=key==='tax'?'100':'1000000';i.step='0.01';i.value=key==='quantity'?'1':'0';}else i.maxLength=250;l.append(i);form.append(l);fields[key]=i;}
const output=document.createElement('section');output.setAttribute('aria-live','polite');const preview=document.createElement('button');preview.type='submit';preview.textContent='Preview quote';form.append(preview);
const print=document.createElement('button');print.type='button';print.textContent='Print quote';print.disabled=true;let snapshot=null;
const money=c=>(c/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
function line(parent,tag,value){const e=document.createElement(tag);e.textContent=value;parent.append(e);}
form.oninput=()=>{snapshot=null;print.disabled=true;output.replaceChildren();};
form.onsubmit=e=>{e.preventDefault();if(!form.reportValidity())return;const quantity=Number(fields.quantity.value),price=Math.round(Number(fields.price.value)*100),tax=Number(fields.tax.value),subtotal=Math.round(quantity*price),taxCents=Math.round(subtotal*tax/100);if(!Number.isSafeInteger(subtotal+taxCents)||!fields.customer.value.trim()||!fields.description.value.trim())return;snapshot={customer:fields.customer.value.trim(),description:fields.description.value.trim(),quantity,price,subtotal,taxCents,total:subtotal+taxCents};output.replaceChildren();render(output,snapshot);print.disabled=false;};
function render(parent,q){if(typeof profile.logo==='string'&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(profile.logo)&&profile.logo.length<=275000){const img=document.createElement('img');img.src=profile.logo;img.alt='Company logo';img.width=100;parent.append(img);}line(parent,'h2',String(profile.name||'Your business'));line(parent,'h3','Service quote');line(parent,'p','Prepared for: '+q.customer);line(parent,'p',q.description+' — '+q.quantity+' × '+money(q.price));line(parent,'p','Subtotal: '+money(q.subtotal));line(parent,'p','Tax: '+money(q.taxCents));line(parent,'h3','Total: '+money(q.total));line(parent,'p','Quote only — not an invoice or payment request.');}
print.onclick=()=>{if(!snapshot)return;const w=window.open('','_blank');if(!w){output.setAttribute('aria-label','Allow popups to print');return;}w.opener=null;w.document.title='Service quote';render(w.document.body,snapshot);w.focus();w.print();};
root.replaceChildren(heading,form,output,print);
}
