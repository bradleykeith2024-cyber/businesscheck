import {validLeadSlug} from '../../server-preparation/website-leads.js';
import {validTimeZone,validateBookingRequest} from '../../server-preparation/online-booking.js';
import {normalizeContactPhone} from '../../website-contact-buttons.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
const html=(title,body,status=200,extra={})=>new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>*{box-sizing:border-box}body{margin:0;background:#f1f6fa;color:#173348;font:16px/1.55 system-ui,sans-serif}main{max-width:680px;margin:28px auto;padding:24px;border:1px solid #dce5ec;border-radius:16px;background:white}h1{line-height:1.2;margin:0 0 12px}h2{font-size:1.3rem}label{display:block;margin:12px 0 4px;font-weight:600}select,input:not([type=checkbox]),textarea{width:100%;padding:12px;font:inherit;border:1px solid #8295a3;border-radius:8px;color:inherit;background:white}textarea{resize:vertical}button,.action{display:inline-block;min-height:44px;padding:12px 20px;background:#166534;color:white;border:0;border-radius:8px;font:600 16px system-ui;text-decoration:none}button{width:100%;margin-top:16px;cursor:pointer}a{color:#145f9b}a:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,button:focus-visible{outline:3px solid #145f9b;outline-offset:3px}.actions{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}.note{font-size:.92rem;color:#425766}.trap{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}@media(max-width:700px){main{margin:12px;padding:18px}}</style></head><body><main>'+body+'</main></body></html>',{status,headers:{...headers,...extra}});
const unavailable=(status=404)=>html('Booking unavailable','<h1>Booking unavailable</h1><p>This business is not accepting online appointment requests right now.</p>',status);
function privacy(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
function heading(page){
 let phone='';try{phone=normalizeContactPhone(page.phone);}catch{}
 return '<h1>'+esc(page.business_name)+'</h1>'+(page.service_summary?'<p>'+esc(page.service_summary)+'</p>':'')+(page.service_area?'<p><strong>Service area:</strong> '+esc(page.service_area)+'</p>':'')+(page.trust_statement?'<p>'+esc(page.trust_statement)+'</p>':'')+(phone?'<nav class="actions" aria-label="Contact options"><a class="action" href="tel:'+phone+'">Call us</a><a class="action" href="sms:'+phone+'">Text us</a></nav>':'');
}
function label(slot,timezone){
 const fmt=new Intl.DateTimeFormat('en-US',{timeZone:timezone,weekday:'short',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
 return slot.service+' — '+fmt.format(new Date(slot.starts_at*1000))+' to '+fmt.format(new Date(slot.ends_at*1000));
}
async function pageFor(env,slug){
 if(env.WEBSITE_BOOKING_ENABLED!=='true'||env.WEBSITE_LEADS_ENABLED!=='true'||!env.DB||!validLeadSlug(slug))return null;
 const page=await env.DB.prepare("SELECT p.workspace_id,p.revision AS page_revision,p.slug,p.business_name,p.service_summary,p.service_area,p.phone,p.trust_statement,p.privacy_url,b.timezone,b.revision AS booking_revision FROM website_lead_pages p JOIN booking_settings b ON b.workspace_id=p.workspace_id WHERE p.slug=? AND p.enabled=1 AND b.enabled=1").bind(slug).first();
 return page&&privacy(page.privacy_url)&&validTimeZone(page.timezone)?page:null;
}
async function slotsFor(env,page,now){
 const result=await env.DB.prepare("SELECT s.id,s.service,s.starts_at,s.ends_at FROM booking_slots s WHERE s.workspace_id=? AND s.active=1 AND s.starts_at>=? AND NOT EXISTS(SELECT 1 FROM booking_requests r WHERE r.slot_id=s.id AND r.workspace_id=s.workspace_id AND r.status IN ('pending','confirmed','completed')) ORDER BY s.starts_at,s.id LIMIT 200").bind(page.workspace_id,now+900).all();
 if(!result.success||!Array.isArray(result.results))throw Error('Availability unavailable');
 return result.results;
}
function render(page,slots,error='',status=200){
 const intro=heading(page)+'<h2>Request an appointment</h2><p>Choose an available time. Your appointment is pending until the business confirms it directly.</p>'+(error?'<p role="alert"><strong>'+esc(error)+'</strong></p>':'');
 const back='<p><a href="/quote/'+esc(page.slug)+'">Request a quote instead</a></p>';
 if(!slots.length)return html('No available appointments | '+page.business_name,intro+'<p>No appointment times are currently available. Please contact the business or request a quote.</p>'+back,status);
 const options=slots.map(s=>'<option value="'+esc(s.id)+'">'+esc(label(s,page.timezone))+'</option>').join('');
 const form='<p><strong>Appointment time zone:</strong> '+esc(page.timezone)+'</p><form method="post" action="/book/'+esc(page.slug)+'"><input type="hidden" name="pageRevision" value="'+esc(page.page_revision)+'"><input type="hidden" name="bookingRevision" value="'+esc(page.booking_revision)+'"><label for="slot">Available appointment</label><select id="slot" name="slotId" required><option value="">Choose a time</option>'+options+'</select><label for="name">Your name</label><input id="name" name="name" autocomplete="name" maxlength="120" required><label for="method">Preferred contact method</label><select id="method" name="preferredContact"><option value="phone">Phone</option><option value="email">Email</option></select><label for="phone">Phone (required if preferred)</label><input id="phone" name="phone" type="tel" maxlength="40" autocomplete="tel"><label for="email">Email (required if preferred)</label><input id="email" name="email" type="email" maxlength="254" autocomplete="email"><label for="details">Additional details (optional)</label><textarea id="details" name="details" rows="3" maxlength="1000" placeholder="Do not include sensitive information."></textarea><div class="trap" aria-hidden="true"><label for="website">Leave blank</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div><label><input type="checkbox" name="contactConsent" value="yes" required> I agree to be contacted about this appointment request.</label><p class="note">Your details are shared with this business to manage your request. Read its <a href="'+esc(privacy(page.privacy_url))+'" rel="noreferrer">privacy policy</a>. This is not consent to marketing.</p><button type="submit">Request appointment</button></form>';
 return html('Request appointment | '+page.business_name,intro+form+back,status);
}
async function formData(request){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))throw Error('Invalid form');
 const reader=request.body?.getReader();if(!reader)throw Error('Missing form');
 let size=0,body='';const decoder=new TextDecoder();
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();throw Error('Form too large');}body+=decoder.decode(value,{stream:true});}
 const p=new URLSearchParams(body+decoder.decode());
 for(const key of ['pageRevision','bookingRevision','slotId','name','phone','email','preferredContact','details','contactConsent','website'])if(p.getAll(key).length>1)throw Error('Duplicate field');
 return p;
}
export async function onRequestGet({env,params}){
 try{const page=await pageFor(env,params.slug);if(!page)return unavailable();return render(page,await slotsFor(env,page,Math.floor(Date.now()/1000)));}catch{return unavailable(503);}
}
export async function onRequestPost({request,env,params}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return html('Request denied','<h1>Request denied</h1><p>Open the booking page directly and try again.</p>',403);
 try{
  const page=await pageFor(env,params.slug);if(!page)return unavailable();
  const now=Math.floor(Date.now()/1000);
  let booking,p;
  try{
   p=await formData(request);if(p.get('website'))throw Error('Invalid form');
   booking=validateBookingRequest({slotId:p.get('slotId'),name:p.get('name'),phone:p.get('phone')??'',email:p.get('email')??'',preferredContact:p.get('preferredContact'),details:p.get('details')??'',contactConsent:p.get('contactConsent')==='yes'});
  }catch{return render(page,await slotsFor(env,page,now),'Check the required fields and contact consent, then try again.',400);}
  if(p.get('pageRevision')!==String(page.page_revision)||p.get('bookingRevision')!==String(page.booking_revision))return render(page,await slotsFor(env,page,now),'The business updated its booking settings. Review the current information before submitting.',409);
  // A single conditional write protects the workspace, settings revision, availability and burst limit.
  // The partial unique index is a second guard against competing requests for the same slot.
  const result=await env.DB.prepare("INSERT INTO booking_requests(id,workspace_id,slot_id,name,phone,email,preferred_contact,details,created_at,updated_at) SELECT ?,s.workspace_id,s.id,?,?,?,?,?,?,? FROM booking_slots s JOIN website_lead_pages p ON p.workspace_id=s.workspace_id JOIN booking_settings b ON b.workspace_id=s.workspace_id WHERE s.id=? AND s.workspace_id=? AND s.active=1 AND s.starts_at>=? AND p.slug=? AND p.enabled=1 AND p.revision=? AND b.enabled=1 AND b.revision=? AND NOT EXISTS(SELECT 1 FROM booking_requests r WHERE r.slot_id=s.id AND r.workspace_id=s.workspace_id AND r.status IN ('pending','confirmed','completed')) AND (SELECT COUNT(*) FROM booking_requests r WHERE r.workspace_id=s.workspace_id AND r.created_at>=?)<20 ON CONFLICT DO NOTHING").bind(crypto.randomUUID(),booking.name,booking.phone,booking.email,booking.preferredContact,booking.details,now,now,booking.slotId,page.workspace_id,now+900,page.slug,page.page_revision,page.booking_revision,now-600).run();
  if(!result.success)throw Error('Write failed');
  if(result.meta?.changes!==1)return render(page,await slotsFor(env,page,now),'The selected time is no longer available or the request limit was reached. Choose another time or contact the business.',409);
  return html('Appointment request received | '+page.business_name,heading(page)+'<h2>Request received</h2><p>Your selected appointment time is being held for review. This is not a confirmed appointment. The business must contact you to confirm or decline your request.</p><p><a href="/book/'+esc(page.slug)+'">Return to booking page</a></p>');
 }catch{return unavailable(503);}
}
