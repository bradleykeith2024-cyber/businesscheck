// Local tools: no external lookups, ranking promises, tracking scripts or AI requests.
const escape=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function field(value,max,required=false){
 if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw Error('Complete the required fields within their length limits.');
 return value.trim();
}
export function seoMetadata(data){
 if(!data||typeof data!=='object')throw Error('Enter page information.');
 const business=field(data.business,120,true),service=field(data.service,120,true),area=field(data.area,120),description=field(data.description,320,true);
 const title=service+(area?' in '+area:'')+' | '+business;
 return {title,description,html:'<title>'+escape(title)+'</title>\n<meta name="description" content="'+escape(description)+'">',titleLength:title.length,descriptionLength:description.length};
}
export function campaignLink(data){
 if(!data||typeof data!=='object')throw Error('Enter campaign details.');
 let url;try{url=new URL(field(data.url,2000,true));}catch{throw Error('Enter a full HTTPS destination URL.');}
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Use a public HTTPS destination without credentials.');
 for(const [key,required] of [['source',true],['medium',true],['campaign',true],['content',false],['term',false]]){
  const value=field(data[key]??'',100,required);
  if(value)url.searchParams.set('utm_'+key,value);
  else url.searchParams.delete('utm_'+key);
 }
 return url.href;
}
export function mountWebsiteVisibility(root,profile={}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrap=el('label',label+' ');wrap.style.display='block';wrap.append(input);return wrap;};
 const seo=el('details'),traffic=el('details'),checklist=el('details');
 function tool(section,heading,explanation,specs,generate){
  const controls={},output=el('textarea'),status=el('p'),run=el('button','Generate'),copy=el('button','Copy result');
  run.type=copy.type='button';copy.disabled=true;output.readOnly=true;output.rows=5;output.style.width='100%';output.setAttribute('aria-label',heading+' result');status.setAttribute('role','status');
  section.append(el('summary',heading),el('p',explanation));
  for(const [key,label,max,initial,type] of specs){
   const input=el(type==='textarea'?'textarea':'input');if(type&&type!=='textarea')input.type=type;input.maxLength=max;input.value=initial??'';controls[key]=input;section.append(field(label,input));
   input.oninput=()=>{output.value='';copy.disabled=true;status.textContent='Generate again to include your changes.';};
  }
  run.onclick=()=>{output.value='';copy.disabled=true;try{const result=generate(Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value])));output.value=result.value;status.textContent=result.message;copy.disabled=false;}catch(error){status.textContent=error.message;}};
  copy.onclick=async()=>{if(!output.value)return;try{await navigator.clipboard.writeText(output.value);status.textContent='Copied.';}catch{output.focus();output.select();status.textContent='Copy the selected text manually.';}};
  section.append(run,output,copy,status);
 }
 tool(seo,'Local SEO page metadata','Create an accurate search title and description for a specific service page. Replace existing metadata using your website editor; do not add duplicate title or description tags.',[
  ['business','Business name',120,typeof profile.name==='string'?profile.name.slice(0,120):''],['service','Primary service for this page',120,''],['area','Actual service location (optional)',120,''],['description','Accurate page description',320,'','textarea']
 ],values=>{const result=seoMetadata(values);return {value:result.html,message:'Title: '+result.titleLength+' characters; description: '+result.descriptionLength+' characters. Search engines may display different text or truncate it. Keep wording natural and avoid keyword stuffing.'};});
 tool(traffic,'Campaign tracking links','Create tagged links for social media, email, listings or printed QR-code campaigns. Do not include personal data, private identifiers or secret tokens in URLs. Campaign links require an analytics tool on the destination website to measure visits.',[
  ['url','Public website or quote page HTTPS URL',2000,'','url'],['source','Source (e.g. facebook)',100,''],['medium','Medium (e.g. social)',100,''],['campaign','Campaign name',100,''],['content','Content variation (optional)',100,''],['term','Search term (optional)',100,'']
 ],values=>({value:campaignLink(values),message:'Campaign link ready. This generates attribution tags only; BusinessCheck does not track visits yet.'}));
 checklist.append(el('summary','Local visibility checklist'),el('p','Use this checklist to review your online presence. Checks are self-reported and are not saved.'));
 for(const label of ['Claim or update your eligible business listing with accurate information.','Keep business name, contact details and service area consistent across listings.','Create useful service pages for the areas you actually serve.','Request genuine customer reviews without requiring positive feedback.','Add recent, authorized project photos and useful service explanations.','Make quote, call and booking actions easy to find on mobile.','Use tagged links for campaigns and measure leads in your analytics tools.']){
  const check=el('input');check.type='checkbox';checklist.append(field(label,check));
 }
 root.replaceChildren(el('h2','Visibility & traffic drivers'),el('p','Help prospective customers find your business through search, listings and marketing campaigns. No guaranteed rankings or automated traffic generation.'),seo,traffic,checklist);
}
