import {followUpDelays} from '../../lead-followups.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {validateLeadPage,leadStatuses} from '../../server-preparation/website-leads.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validId=s=>typeof s==='string'&&s.length>0&&s.length<=128;
const guard="EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role IN ('owner','admin'))";
const pageFields="slug,business_name,service_summary,service_area,phone,trust_statement,privacy_url,enabled,revision";
async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return {error:reply({error:'Customer authentication unavailable.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 const params=new URL(request.url).searchParams,workspace=params.get('workspace');
 if(!validId(workspace))return {error:reply({error:'Invalid workspace.'},400)};
 const manager=await env.DB.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin')").bind(workspace,account).first();
 if(!manager)return {error:reply({error:'Access denied.'},403)};
 return {db:env.DB,account,workspace,now,params,role:manager.role};
}
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return null;
 const reader=request.body?.getReader();if(!reader)return null;
 let size=0,body='';const decoder=new TextDecoder();
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return null;}body+=decoder.decode(value,{stream:true});}
 try{return JSON.parse(body+decoder.decode());}catch{return null;}
}
function sameOrigin(request){return request.headers.get('Origin')===new URL(request.url).origin;}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,params}=c;
  if(params.get('view')==='page'){
   const row=await db.prepare("SELECT "+pageFields+" FROM website_lead_pages WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account).first();
   return reply({page:row??null,publicIntakeEnabled:env.WEBSITE_LEADS_ENABLED==='true',ownerMayPublish:c.role==='owner'});
  }
  if(params.has('view')&&params.get('view')!=='inbox')return reply({error:'Invalid view.'},400);
  const status=params.get('status')??'';
  if(status&&!leadStatuses.includes(status))return reply({error:'Invalid status.'},400);
  const due=params.get('due')??'';
  if(due!==''&&due!=='1')return reply({error:'Invalid follow-up filter.'},400);
  const dueClause=due==='1'?" AND ((status='new' AND updated_at<=?) OR (status='contacted' AND updated_at<=?) OR (status='quoted' AND updated_at<=?))":"";
  const cutoff=due==='1'?[c.now,c.now-followUpDelays.contacted,c.now-followUpDelays.quoted]:[];
  const result=await db.prepare("SELECT id,name,phone,email,service_request,preferred_contact,status,created_at,updated_at,revision FROM website_leads WHERE workspace_id=? AND "+guard+" AND (?='' OR status=?)"+dueClause+(due==='1'?" ORDER BY updated_at ASC,id":" ORDER BY created_at DESC,id")+" LIMIT 201").bind(workspace,workspace,account,status,status,...cutoff).all();
  if(!result.success||!Array.isArray(result.results))throw Error('Lookup failed');
  return reply({leads:result.results.slice(0,200),truncated:result.results.length>200});
 }catch{return reply({error:'Lead service unavailable.'},503);}
}
export async function onRequestPut({request,env}){
 if(!sameOrigin(request))return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,now}=c,data=await readBody(request);
  if(!data||!Number.isSafeInteger(data.revision)||data.revision<0||data.revision>=Number.MAX_SAFE_INTEGER)return reply({error:'Invalid revision.'},400);
  let page;try{page=validateLeadPage(data);}catch{return reply({error:'Invalid page settings. A published page requires an HTTPS privacy policy.'},400);}
  if(page.enabled&&env.WEBSITE_LEADS_ENABLED!=='true')return reply({error:'Public intake is not enabled yet.'},503);
  if(page.enabled&&c.role!=='owner')return reply({error:'Only the workspace owner may publish a quote page.'},403);
  if(page.enabled&&data.publishConfirmation!=='PUBLISH QUOTE PAGE')return reply({error:'Explicit owner publication confirmation required.'},400);
  const writeGuard=page.enabled?"EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role='owner')":guard;
  const values=[page.slug,page.businessName,page.serviceSummary,page.serviceArea,page.phone,page.trustStatement,page.privacyUrl,Number(page.enabled),now];
  const result=data.revision===0
   ?await db.prepare("INSERT INTO website_lead_pages(workspace_id,slug,business_name,service_summary,service_area,phone,trust_statement,privacy_url,enabled,updated_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE "+writeGuard+" ON CONFLICT DO NOTHING").bind(workspace,...values,workspace,account).run()
   :await db.prepare("UPDATE website_lead_pages SET slug=?,business_name=?,service_summary=?,service_area=?,phone=?,trust_statement=?,privacy_url=?,enabled=?,updated_at=?,revision=revision+1 WHERE workspace_id=? AND revision=? AND "+writeGuard+" AND NOT EXISTS(SELECT 1 FROM website_lead_pages p WHERE p.slug=? AND p.workspace_id<>?)").bind(...values,workspace,data.revision,workspace,account,page.slug,workspace).run();
  return result.meta?.changes===1?reply({revision:data.revision+1}):reply({error:'Page changed elsewhere or URL already in use.'},409);
 }catch{return reply({error:'Unable to save page.'},503);}
}
export async function onRequestPatch({request,env}){
 if(!sameOrigin(request))return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,now,params}=c,id=params.get('id'),data=await readBody(request);
  if(!validId(id)||!data||!leadStatuses.includes(data.status)||!Number.isSafeInteger(data.revision)||data.revision<1||data.revision>=Number.MAX_SAFE_INTEGER)return reply({error:'Invalid lead update.'},400);
  const result=await db.prepare("UPDATE website_leads SET status=?,revision=revision+1,updated_at=? WHERE id=? AND workspace_id=? AND revision=? AND "+guard).bind(data.status,now,id,workspace,data.revision,workspace,account).run();
  return result.meta?.changes===1?reply({revision:data.revision+1}):reply({error:'Lead unavailable or changed.'},409);
 }catch{return reply({error:'Unable to update lead.'},503);}
}
export async function onRequestDelete({request,env}){
 if(!sameOrigin(request))return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,params}=c,id=params.get('id'),revision=Number(params.get('revision'));
  if(!validId(id)||!Number.isSafeInteger(revision)||revision<1)return reply({error:'Invalid lead.'},400);
  const result=await db.prepare("DELETE FROM website_leads WHERE id=? AND workspace_id=? AND revision=? AND "+guard).bind(id,workspace,revision,workspace,account).run();
  return result.meta?.changes===1?reply({deleted:true}):reply({error:'Lead unavailable or changed.'},409);
 }catch{return reply({error:'Unable to delete lead.'},503);}
}
