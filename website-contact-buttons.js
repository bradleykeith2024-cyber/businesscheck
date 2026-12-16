const palettes=Object.freeze({blue:'#145f9b',green:'#166534',navy:'#18364d'});
export function normalizeContactPhone(value){
 if(typeof value!=='string'||value.length>60||!/^\+?[0-9().\s-]+$/.test(value.trim()))throw Error('Enter a business phone number without an extension.');
 const raw=value.trim(),digits=raw.replace(/\D/g,'');
 if(raw.startsWith('+')&&/^[1-9]\d{6,14}$/.test(digits))return '+'+digits;
 if(!raw.startsWith('+')&&/^\d{10}$/.test(digits))return '+1'+digits;
 if(!raw.startsWith('+')&&/^1\d{10}$/.test(digits))return '+'+digits;
 throw Error('Use a 10-digit US/Canadian number or include + and the international country code.');
}
function escapeHtml(value){return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function contactButtonConfig({phone,call=true,sms=true,callLabel='Call us',smsLabel='Text us',color='blue',placement='inline'}){
 const number=normalizeContactPhone(phone);
 if(typeof call!=='boolean'||typeof sms!=='boolean'||(!call&&!sms))throw Error('Select at least one contact button.');
 if(!Object.hasOwn(palettes,color)||!['inline','floating'].includes(placement))throw Error('Invalid button style.');
 const label=value=>{if(typeof value!=='string'||!value.trim()||value.length>60)throw Error('Use a button label of up to 60 characters.');return value.trim();};
 const buttons=[];
 if(call)buttons.push({label:label(callLabel),href:'tel:'+number});
 if(sms)buttons.push({label:label(smsLabel),href:'sms:'+number});
 const wrapperStyle='display:flex;flex-wrap:wrap;gap:8px;align-items:center;'+(placement==='floating'?'position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom, 0px));z-index:1000;max-width:calc(100% - 32px);':'');
 const buttonStyle='display:inline-flex;align-items:center;justify-content:center;min-height:44px;box-sizing:border-box;padding:10px 18px;border-radius:8px;background:'+palettes[color]+';color:#fff;text-decoration:none;font:600 16px/1.4 system-ui,sans-serif;';
 return {number,buttons,wrapperStyle,buttonStyle};
}
export function buildContactEmbed(options){
 const config=contactButtonConfig(options);
 return '<nav aria-label="Contact our business" style="'+config.wrapperStyle+'">\n'+config.buttons.map(b=>'  <a href="'+b.href+'" style="'+config.buttonStyle+'">'+escapeHtml(b.label)+'</a>').join('\n')+'\n</nav>';
}
export function mountWebsiteContactButtons(root,profile={}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 const phone=el('input'),call=el('input'),sms=el('input'),callLabel=el('input'),smsLabel=el('input'),color=el('select'),placement=el('select');
 phone.type='tel';phone.maxLength=60;phone.value=typeof profile.phone==='string'?profile.phone:'';call.type=sms.type='checkbox';call.checked=sms.checked=true;
 callLabel.value='Call us';smsLabel.value='Text us';callLabel.maxLength=smsLabel.maxLength=60;
 for(const [value,label] of [['blue','Blue'],['green','Green'],['navy','Navy']])color.add(new Option(label,value));
 placement.add(new Option('Inline buttons','inline'));placement.add(new Option('Floating bottom-right buttons','floating'));
 const preview=el('div'),output=el('textarea'),notice=el('p'),copy=el('button','Copy website code');copy.type='button';output.readOnly=true;output.rows=8;output.style.width='100%';output.setAttribute('aria-label','Website HTML embed code');notice.setAttribute('role','status');
 function render(){
  preview.replaceChildren();output.value='';copy.disabled=true;
  try{
   const options={phone:phone.value,call:call.checked,sms:sms.checked,callLabel:callLabel.value,smsLabel:smsLabel.value,color:color.value,placement:placement.value},config=contactButtonConfig(options);
   preview.style.cssText='display:flex;flex-wrap:wrap;gap:8px;';
   for(const item of config.buttons){const sample=el('span',item.label);sample.style.cssText=config.buttonStyle;preview.append(sample);}
   output.value=buildContactEmbed(options);copy.disabled=false;
   notice.textContent='Ready. Copy this HTML into your website. Preview is visual only.'+(placement.value==='floating'?' Check that floating buttons do not cover site content or controls.':'');
  }catch(error){notice.textContent=error.message;}
 }
 for(const input of [phone,call,sms,callLabel,smsLabel,color,placement])input.addEventListener('input',render);
 copy.onclick=async()=>{if(!output.value)return;try{await navigator.clipboard.writeText(output.value);notice.textContent='Website code copied.';}catch{output.focus();output.select();notice.textContent='Copy the selected HTML manually.';}};
 root.replaceChildren(el('h2','Website contact buttons'),el('p','Add direct calling and texting to your business website. Calls and texts open the visitor’s device apps; BusinessCheck does not send messages, track clicks or host your website.'),field('Business phone',phone),field('Enable call button',call),field('Enable SMS button',sms),field('Call button label',callLabel),field('SMS button label',smsLabel),field('Button color',color),field('Placement',placement),el('h3','Button preview'),preview,el('h3','Website code'),output,copy,notice,el('p','Paste into an HTML or custom code block on your website, then publish and test on a phone. Visitors need compatible phone or messaging apps; normal carrier charges may apply.'));
 render();
}
