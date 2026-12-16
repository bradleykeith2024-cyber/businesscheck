// A local embed builder. Claims are business-supplied, not independently verified.
export const trustKinds=Object.freeze({credentials:'Credentials & insurance',experience:'Experience & service area',promise:'Service promises',testimonial:'Customer testimonials'});
function textField(value,max,required=false){
 if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw Error('Enter valid text within the displayed length limit.');
 return value.trim();
}
function httpsUrl(value){
 const raw=textField(value,500);if(!raw)return '';
 let url;try{url=new URL(raw);}catch{throw Error('Enter a valid HTTPS link.');}
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Enter a valid HTTPS link without credentials.');
 return url.href;
}
const escape=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function trustContent(data){
 if(!data||typeof data!=='object'||!Array.isArray(data.items)||data.items.length>8||data.confirmed!==true)throw Error('Confirm that all published claims are accurate and that you have permission to use testimonials.');
 const items=[];
 for(const item of data.items){
  if(!item||!Object.hasOwn(trustKinds,item.kind))throw Error('Invalid trust section.');
  const title=textField(item.title,100,true),body=textField(item.body,600,true),url=httpsUrl(item.url??'');
  items.push({kind:item.kind,title,body,url});
 }
 const reviewUrl=httpsUrl(data.reviewUrl??'');
 if(!items.length&&!reviewUrl)throw Error('Add at least one credibility statement or public review link.');
 return {heading:textField(data.heading??'Why choose us',100,true),items,reviewUrl};
}
const sectionStyle='font:16px/1.55 system-ui,sans-serif;color:inherit;padding:20px 0;';
const cardStyle='border:1px solid #b8c7ce;border-radius:10px;padding:16px;overflow-wrap:anywhere;';
export function buildTrustEmbed(data){
 const content=trustContent(data);
 return '<section style="'+sectionStyle+'">\n<h2>'+escape(content.heading)+'</h2>\n<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px;">\n'+content.items.map(item=>'<article style="'+cardStyle+'"><h3>'+escape(item.title)+'</h3>'+(item.kind==='testimonial'?'<blockquote style="margin:0;white-space:pre-wrap;">'+escape(item.body)+'</blockquote>':'<p style="white-space:pre-wrap;">'+escape(item.body)+'</p>')+(item.url?'<p><a href="'+escape(item.url)+'">View details</a></p>':'')+'</article>').join('\n')+'\n</div>'+(content.reviewUrl?'\n<p><a href="'+escape(content.reviewUrl)+'">Read customer reviews</a></p>':'')+'\n</section>';
}
export function mountWebsiteTrust(root){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrap=el('label',label+' ');wrap.style.display='block';wrap.append(input);return wrap;};
 const heading=el('input'),reviewUrl=el('input'),confirmed=el('input'),add=el('button','Add credibility statement'),generate=el('button','Generate website section'),copy=el('button','Copy website code'),entries=el('div'),preview=el('div'),output=el('textarea'),notice=el('p');
 heading.value='Why choose us';heading.maxLength=100;reviewUrl.type='url';reviewUrl.maxLength=500;confirmed.type='checkbox';add.type=generate.type=copy.type='button';output.rows=10;output.readOnly=true;output.style.width='100%';output.setAttribute('aria-label','Credibility section HTML');notice.setAttribute('role','status');copy.disabled=true;
 let rows=[];
 function invalidate(){confirmed.checked=false;preview.replaceChildren();output.value='';copy.disabled=true;notice.textContent='Review your changes and confirm accuracy before generating.';}
 function addItem(){
  if(rows.length>=8)return;
  const row=el('fieldset'),kind=el('select'),title=el('input'),body=el('textarea'),url=el('input'),remove=el('button','Remove statement');
  for(const [value,label] of Object.entries(trustKinds))kind.add(new Option(label,value));
  title.maxLength=100;body.maxLength=600;body.rows=3;url.type='url';url.maxLength=500;remove.type='button';
  const record={row,kind,title,body,url};rows.push(record);
  row.append(el('legend','Credibility statement'),field('Type',kind),field('Heading or testimonial attribution',title),field('Actual claim, promise or authorized quotation',body),field('Supporting HTTPS link (optional)',url),remove);
  for(const input of [kind,title,body,url])input.addEventListener('input',invalidate);
  remove.onclick=()=>{rows=rows.filter(r=>r!==record);row.remove();add.disabled=false;invalidate();};entries.append(row);add.disabled=rows.length>=8;invalidate();
 }
 add.onclick=addItem;heading.oninput=reviewUrl.oninput=invalidate;confirmed.onchange=()=>{if(!confirmed.checked){output.value='';preview.replaceChildren();copy.disabled=true;}};
 generate.onclick=()=>{
  preview.replaceChildren();output.value='';copy.disabled=true;
  const data={heading:heading.value,reviewUrl:reviewUrl.value,confirmed:confirmed.checked,items:rows.map(r=>({kind:r.kind.value,title:r.title.value,body:r.body.value,url:r.url.value}))};
  try{const c=trustContent(data);preview.append(el('h3',c.heading));for(const item of c.items){const card=el('article');card.style.cssText=cardStyle;const body=el(item.kind==='testimonial'?'blockquote':'p',item.body);body.style.whiteSpace='pre-wrap';card.append(el('h4',item.title),body);if(item.url)card.append(el('p','Supporting link included'));preview.append(card);}if(c.reviewUrl)preview.append(el('p','Public customer review link included'));output.value=buildTrustEmbed(data);copy.disabled=false;notice.textContent='Ready to copy. Verify links and claims before publishing.';}catch(error){notice.textContent=error.message;}
 };
 copy.onclick=async()=>{if(!output.value)return;try{await navigator.clipboard.writeText(output.value);notice.textContent='Website code copied.';}catch{output.focus();output.select();notice.textContent='Copy the selected code manually.';}};
 root.replaceChildren(el('h2','Trust & credibility builder'),el('p','Build a website section from your own accurate credentials, experience, service promises and authorized testimonials. BusinessCheck does not verify credentials or reviews. Never invent ratings, qualifications, reviews or guarantees. Disclose any material testimonial incentives and guarantee limitations.'),field('Section heading',heading),field('Public customer review page (optional)',reviewUrl),entries,add,field('I confirm that every statement is accurate and I have permission to publish all testimonials.',confirmed),generate,el('h3','Preview'),preview,el('h3','Website HTML'),output,copy,notice,el('p','Paste this HTML into your website’s custom code block. No external scripts or tracking are included. This builder does not store or publish your content automatically.'));
}
