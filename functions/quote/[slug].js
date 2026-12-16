import {validLeadSlug,validateWebsiteLead} from '../../server-preparation/website-leads.js';
import {normalizeContactPhone} from '../../website-contact-buttons.js';
import {withdrawalConfigured} from '../../server-preparation/lead-email-withdrawal.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
const html=(body,status=200,extra={})=>new Response(body,{status,headers:{...headers,...extra}});
function document(title,body){
 return htmlDocument(title,body);
}
function htmlDocument(title,body){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+'</title><style>*{box-sizing:border-box}body{margin:0;background:#f1f6fa;color:#173348;font:16px/1.55 system-ui,sans-serif}main{max-width:650px;margin:32px auto;padding:24px;background:white;border:1px solid #dce5ec;border-radius:16px}h1{line-height:1.2;margin:0 0 12px}h2{font-size:1.3rem}label{display:block;margin:12px 0 4px;font-weight:600}input:not([type=checkbox]),select,textarea{width:100%;padding:12px;font:inherit;border:1px solid #8295a3;border-radius:8px;color:inherit;background:white}textarea{resize:vertical}button,.action{display:inline-block;padding:12px 20px;border:0;border-radius:8px;background:#166534;color:white;font:600 16px system-ui;text-decoration:none;min-height:44px}button{width:100%;margin-top:16px;cursor:pointer}a{color:#145f9b}a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #145f9b;outline-offset:3px}.actions{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}.note{font-size:.92rem;color:#425766}.trap{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}@media(max-width:700px){main{margin:12px;padding:18px}}</style></head><body><main>'+body+'</main></body></html>';
}
function unavailable(status=404){return html(document('Quote request unavailable','<h1>Quote request unavailable</h1><p>This page is not accepting requests right now.</p>'),status);}
function safePrivacy(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}
}
function render(page,{error='',success=false}={}){
 const business=escape(page.business_name),privacy=safePrivacy(page.privacy_url);
 if(!privacy)return unavailable();
 let phone='';try{phone=normalizeContactPhone(page.phone);}catch{}
 const heading='<h1>'+business+'</h1>'+(page.service_summary?'<p>'+escape(page.service_summary)+'</p>':'')+(page.service_area?'<p><strong>Service area:</strong> '+escape(page.service_area)+'</p>':'')+(page.trust_statement?'<p>'+escape(page.trust_statement)+'</p>':'')+(phone?'<nav class="actions" aria-label="Contact options"><a class="action" href="tel:'+phone+'">Call us</a><a class="action" href="sms:'+phone+'">Text us</a></nav>':'');
 const bookingLink=page.booking_enabled?'<p><a class="action" href="/book/'+escape(page.slug)+'">Request an appointment</a></p>':'';
 if(success)return html(document('Request received | '+page.business_name,heading+bookingLink+'<h2>Request received</h2><p>Your request has been sent to the business. They can contact you using the details you provided.</p><p><a href="/quote/'+escape(page.slug)+'">Return to quote page</a></p>'));
 const optionalConsent=page.followup_enabled?'<label><input type="checkbox" name="followupConsent" value="yes"> If I choose email, I agree to receive one automatic follow-up about this quote within 14 days. I can opt out at any time.</label>':'';
 const form='<h2>Request a quote</h2><p>Tell us what you need. The business will review your request; this is not a confirmed booking or price.</p>'+(error?'<p role="alert"><strong>'+escape(error)+'</strong></p>':'')+'<form method="post" action="/quote/'+escape(page.slug)+'"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" maxlength="120" required><label for="service">What service do you need?</label><textarea id="service" name="serviceRequest" maxlength="1000" rows="4" required placeholder="Briefly describe the job. Please do not include sensitive information."></textarea><label for="method">Preferred contact method</label><select id="method" name="preferredContact" required><option value="phone">Phone</option><option value="email">Email</option></select><label for="phone">Phone (required if you choose phone)</label><input id="phone" name="phone" type="tel" autocomplete="tel" maxlength="40"><label for="email">Email (required if you choose email)</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254"><div class="trap" aria-hidden="true"><label for="website">Leave this field blank</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div><label><input type="checkbox" name="contactConsent" value="yes" required> I agree to be contacted about this quote request.</label>'+optionalConsent+'<p class="note">Your information is shared with this business to respond to your request. Read its <a href="'+escape(privacy)+'" rel="noreferrer">privacy policy</a>. This is not marketing consent.</p><button type="submit">Send quote request</button></form>';
 return html(document('Request a quote | '+page.business_name,heading+bookingLink+form),error?400:200);
}
async function lookup(env,slug){
 if(env.WEBSITE_LEADS_ENABLED!=='true'||!env.DB||!validLeadSlug(slug))return null;
 const page=await env.DB.prepare('SELECT workspace_id,revision,slug,business_name,service_summary,service_area,phone,trust_statement,privacy_url FROM website_lead_pages WHERE slug=? AND enabled=1').bind(slug).first();
 if(page&&env.WEBSITE_BOOKING_ENABLED==='true'){try{const booking=await env.DB.prepare('SELECT enabled FROM booking_settings WHERE workspace_id=? AND enabled=1').bind(page.workspace_id).first();page.booking_enabled=booking?.enabled===1;}catch{/* Keep quote intake available if booking is not configured. */}}
 if(page&&env.LEAD_EMAIL_ENABLED==='true'&&withdrawalConfigured(env)){
  try{const base=new URL(env.LEAD_EMAIL_PUBLIC_ORIGIN);if(base.protocol==='https:'&&!base.username&&!base.password&&base.pathname==='/'&&!base.search&&!base.hash){const settings=await env.DB.prepare('SELECT enabled FROM lead_email_settings WHERE workspace_id=? AND enabled=1').bind(page.workspace_id).first();page.followup_enabled=settings?.enabled===1;}}catch{/* Quote intake remains available without optional follow-up. */}
 }
 return page;
}
async function readForm(request){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))throw Error('Invalid form');
 const reader=request.body?.getReader();if(!reader)throw Error('Missing body');
 const decoder=new TextDecoder();let size=0,body='';
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();throw Error('Form too large');}body+=decoder.decode(value,{stream:true});}
 const p=new URLSearchParams(body+decoder.decode());
 for(const k of ['name','serviceRequest','preferredContact','phone','email','website','contactConsent','followupConsent'])if(p.getAll(k).length>1)throw Error('Duplicate fields');
 return p;
}
export async function onRequestGet({request,env,params}){
 try{const page=await lookup(env,params.slug);return page?render(page):unavailable();}catch{return unavailable(503);}
}
export async function onRequestPost({request,env,params}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return html(document('Request denied','<h1>Request denied</h1><p>Open the quote page directly and try again.</p>'),403);
 try{
  const page=await lookup(env,params.slug);if(!page||!safePrivacy(page.privacy_url))return unavailable();
  let lead,followupConsent=false;
  try{const p=await readForm(request);if(p.get('website'))return render(page,{error:'Please submit the form directly.'});lead=validateWebsiteLead({name:p.get('name'),serviceRequest:p.get('serviceRequest'),preferredContact:p.get('preferredContact'),phone:p.get('phone')??'',email:p.get('email')??'',contactConsent:p.get('contactConsent')==='yes'});followupConsent=page.followup_enabled===true&&lead.preferredContact==='email'&&p.get('followupConsent')==='yes';}catch{return render(page,{error:'Check your contact information, required fields and consent, then try again.'});}
  const now=Math.floor(Date.now()/1000);
  // Atomic per-business burst cap; no IP or visitor fingerprint stored. Not a full bot defense.
  const leadId=crypto.randomUUID();
  const insertion=env.DB.prepare("INSERT INTO website_leads(id,workspace_id,name,phone,email,service_request,preferred_contact,created_at,updated_at) SELECT ?,p.workspace_id,?,?,?,?,?,?,? FROM website_lead_pages p WHERE p.slug=? AND p.workspace_id=? AND p.revision=? AND p.enabled=1 AND (SELECT COUNT(*) FROM website_leads l WHERE l.workspace_id=p.workspace_id AND l.created_at>=?)<30").bind(leadId,lead.name,lead.phone,lead.email,lead.serviceRequest,lead.preferredContact,now,now,page.slug,page.workspace_id,page.revision,now-600);
  let result;
  if(followupConsent){
   const permission=env.DB.prepare("INSERT INTO lead_email_permissions(lead_id,consent_at) SELECT l.id,? FROM website_leads l JOIN lead_email_settings e ON e.workspace_id=l.workspace_id AND e.enabled=1 WHERE l.id=? AND l.workspace_id=? AND l.preferred_contact='email'").bind(now,leadId,page.workspace_id);
   const results=await env.DB.batch([insertion,permission]);
   if(results.some(x=>!x.success))throw Error('Consent transaction failed');
   result=results[0];
  }else result=await insertion.run();
  if(!result.success)throw Error('Insert failed');
  if(result.meta?.changes!==1)return html(document('Request not sent','<h1>Request not sent</h1><p>The page is unavailable or receiving too many requests. Please try again later or contact the business directly.</p><p><a href="/quote/'+escape(page.slug)+'">Return to quote page</a></p>'),429,{'Retry-After':'600'});
  return render(page,{success:true});
 }catch{return unavailable(503);}
}
