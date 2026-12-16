// Images must already be hosted on an HTTPS website. No upload, storage or AI required.
const escape=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function field(value,max,required=true){
 if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw Error('Complete the required fields within their length limits.');
 return value.trim();
}
function imageUrl(value){
 let url;try{url=new URL(field(value,1000));}catch{throw Error('Enter a valid HTTPS image URL.');}
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Use HTTPS image links without credentials.');
 return url.href;
}
export function galleryContent(data){
 if(!data||data.confirmed!==true||!Array.isArray(data.projects)||data.projects.length<1||data.projects.length>6)throw Error('Add one to six projects and confirm permission to publish the actual project photos.');
 return {heading:field(data.heading,100),projects:data.projects.map(p=>{
  if(!p||typeof p!=='object')throw Error('Invalid project.');
  return {title:field(p.title,120),description:field(p.description??'',500,false),beforeUrl:imageUrl(p.beforeUrl),afterUrl:imageUrl(p.afterUrl),beforeAlt:field(p.beforeAlt,200),afterAlt:field(p.afterAlt,200)};
 })};
}
const gridStyle='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px;';
const imageStyle='width:100%;height:auto;display:block;border-radius:8px;';
export function buildGalleryEmbed(data){
 const c=galleryContent(data);
 const figure=(label,url,alt)=>'<figure style="margin:0;"><img src="'+escape(url)+'" alt="'+escape(alt)+'" style="'+imageStyle+'" loading="lazy" decoding="async" referrerpolicy="no-referrer"><figcaption>'+label+'</figcaption></figure>';
 return '<section style="font:16px/1.55 system-ui,sans-serif;padding:20px 0;"><h2>'+escape(c.heading)+'</h2>\n'+c.projects.map(p=>'<article style="margin:0 0 24px;"><h3>'+escape(p.title)+'</h3>'+(p.description?'<p>'+escape(p.description)+'</p>':'')+'<div style="'+gridStyle+'">'+figure('Before',p.beforeUrl,p.beforeAlt)+figure('After',p.afterUrl,p.afterAlt)+'</div></article>').join('\n')+'\n</section>';
}
export function mountWebsiteProjectGallery(root){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrap=el('label',label+' ');wrap.style.display='block';wrap.append(input);return wrap;};
 const heading=el('input'),entries=el('div'),confirmed=el('input'),add=el('button','Add project'),generate=el('button','Generate gallery'),load=el('button','Load image preview'),copy=el('button','Copy website code'),output=el('textarea'),preview=el('div'),notice=el('p');
 heading.value='Our work: before & after';heading.maxLength=100;confirmed.type='checkbox';
 for(const b of [add,generate,load,copy])b.type='button';
 output.rows=8;output.readOnly=true;output.style.width='100%';output.setAttribute('aria-label','Project gallery HTML');notice.setAttribute('role','status');load.disabled=copy.disabled=true;
 let rows=[],snapshot=null;
 function invalidate(){snapshot=null;confirmed.checked=false;output.value='';preview.replaceChildren();load.disabled=copy.disabled=true;notice.textContent='Confirm your updated project details before generating.';}
 function addProject(){
  if(rows.length>=6)return;
  const row=el('fieldset'),inputs={};
  row.append(el('legend','Project'));
  for(const [key,label,max] of [['title','Project title',120],['description','Work completed (optional)',500],['beforeUrl','Before image HTTPS URL',1000],['beforeAlt','Before image description for accessibility',200],['afterUrl','After image HTTPS URL',1000],['afterAlt','After image description for accessibility',200]]){
   const n=el(key==='description'?'textarea':'input');n.maxLength=max;if(key.endsWith('Url'))n.type='url';if(key==='description')n.rows=3;n.oninput=invalidate;inputs[key]=n;row.append(field(label,n));
  }
  const item={row,inputs},remove=el('button','Remove project');remove.type='button';remove.onclick=()=>{rows=rows.filter(r=>r!==item);row.remove();add.disabled=false;invalidate();};row.append(remove);entries.append(row);rows.push(item);add.disabled=rows.length>=6;invalidate();
 }
 function renderPreview(showImages=false){
  preview.replaceChildren();if(!snapshot)return;preview.append(el('h3',snapshot.heading));
  for(const project of snapshot.projects){
   const article=el('article'),grid=el('div');grid.style.cssText=gridStyle;article.append(el('h4',project.title));if(project.description)article.append(el('p',project.description));
   for(const [key,label] of [['before','Before'],['after','After']]){
    const figure=el('figure');figure.style.margin='0';
    if(showImages){const img=el('img');img.alt=project[key+'Alt'];img.referrerPolicy='no-referrer';img.loading='lazy';img.style.cssText=imageStyle;img.src=project[key+'Url'];figure.append(img);}
    else figure.append(el('p',project[key+'Alt']));
    figure.append(el('figcaption',label));grid.append(figure);
   }article.append(grid);preview.append(article);
  }
 }
 heading.oninput=invalidate;add.onclick=addProject;confirmed.onchange=()=>{if(!confirmed.checked)invalidate();};
 generate.onclick=()=>{snapshot=null;output.value='';preview.replaceChildren();copy.disabled=load.disabled=true;
  try{const data={heading:heading.value,confirmed:confirmed.checked,projects:rows.map(r=>Object.fromEntries(Object.entries(r.inputs).map(([k,v])=>[k,v.value])))};snapshot=galleryContent(data);output.value=buildGalleryEmbed(data);renderPreview();load.disabled=copy.disabled=false;notice.textContent='Gallery ready. Image preview is optional; loading it contacts the image hosts.';}catch(error){notice.textContent=error.message;}
 };
 load.onclick=()=>{if(snapshot)renderPreview(true);};
 copy.onclick=async()=>{if(!output.value)return;try{await navigator.clipboard.writeText(output.value);notice.textContent='Gallery HTML copied.';}catch{output.focus();output.select();notice.textContent='Copy the selected HTML manually.';}};
 root.replaceChildren(el('h2','Before & after project gallery'),el('p','Show genuine results using your own authorized photos. Use publicly hosted image URLs, not private or expiring file links. Remove addresses, faces, license plates and other identifying details unless you have permission to display them.'),field('Gallery heading',heading),entries,add,field('I confirm these are accurate photos of the described projects and I have permission to publish them.',confirmed),generate,el('h3','Preview'),preview,load,el('h3','Website HTML'),output,copy,notice,el('p','Paste into your website custom HTML block. Photos remain hosted at their original URLs. BusinessCheck does not store or publish the gallery automatically.'));
 addProject();
}
