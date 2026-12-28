import {validOnboardingAnswers} from '../../onboarding-personalization.js';
import {validGrowthState} from '../../growth-engine.js';
import {validWebsiteDraft} from '../../website-builder-core.js';
import {validCustomerPayload} from '../../server-preparation/customer-validation.js';
import {validContractPayload} from '../../server-preparation/contract-validation.js';
import {validEstimatePayload} from '../../server-preparation/estimate-validation.js';
import {validFinancialPayload,validExpensePayload,linkedFinancialChange,linkedCustomersExist} from '../../server-preparation/financial-validation.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {readDocument,validDocumentKey,updateDocument,ownerOnlyDocument} from '../../server-preparation/workspace-access.js';
function reply(body,status=200){
 return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const params=new URL(request.url).searchParams;
  const workspace=params.get('workspace'),key=params.get('key');
  if(!workspace||workspace.length>128||!validDocumentKey(key))return reply({error:'Invalid document request.'},400);
  const doc=await readDocument(env.DB,account,workspace,key);
  if(!doc)return reply({error:'Document unavailable.'},404);
  return reply({payload:JSON.parse(doc.payload),revision:doc.revision});
 }catch{return reply({error:'Document service unavailable.'},503);}
}

export async function onRequestPut(context){return writeDocument(context,false);}
export async function onRequestPost(context){return writeDocument(context,true);}
async function writeDocument({request,env},create){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const params=new URL(request.url).searchParams;
  const workspace=params.get('workspace'),key=params.get('key');
  if(!workspace||workspace.length>128||!validDocumentKey(key))return reply({error:'Invalid document request.'},400);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return reply({error:'JSON required.'},415);
  const reader=request.body?.getReader();
  if(!reader)return reply({error:'Missing body.'},400);
  const decoder=new TextDecoder();let size=0,body='';
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1000100){await reader.cancel();return reply({error:'Document too large.'},413);}body+=decoder.decode(value,{stream:true});}
  body+=decoder.decode();
  let data;try{data=JSON.parse(body);}catch{return reply({error:'Invalid JSON.'},400);}
  if(!data||typeof data!=='object'||!Object.hasOwn(data,'payload')||!Number.isSafeInteger(data.revision)||data.revision<(create?0:1)||(create&&data.revision!==0)||data.revision>=Number.MAX_SAFE_INTEGER)return reply({error:'Invalid revision or payload.'},400);
  if(new TextEncoder().encode(JSON.stringify(data.payload)).length>1000000)return reply({error:'Document too large.'},413);
  if(key==='customers'&&!validCustomerPayload(data.payload))return reply({error:'Invalid customer records.'},400);
  if(key==='profile'&&!validOnboardingAnswers(data.payload))return reply({error:'Invalid business profile or optional answers.'},400);
  if(key==='contracts'&&!validContractPayload(data.payload))return reply({error:'Invalid document drafts.'},400);
  if(key==='estimates'&&!validEstimatePayload(data.payload))return reply({error:'Invalid job estimates.'},400);
  if(key==='estimates'&&!create&&!Object.hasOwn(data.payload,'completedJobs')){
   const doc=await readDocument(env.DB,account,workspace,key);
   if(!doc||doc.revision!==data.revision)return reply({error:'Document unavailable or revision conflict.'},409);
   if(JSON.parse(doc.payload)?.completedJobs?.length)return reply({error:'Refresh the Job Intelligence tool before saving.'},409);
  }
  if(key==='drafts'){
   if(!validFinancialPayload(data.payload))return reply({error:'Invalid financial records.'},400);
   let previous={};
   if(!create){const doc=await readDocument(env.DB,account,workspace,key);if(!doc||doc.revision!==data.revision)return reply({error:'Document unavailable or revision conflict.'},409);previous=JSON.parse(doc.payload);}
   const links=linkedFinancialChange(previous,data.payload,Date.now());
   if(!links)return reply({error:'Invalid linked financial record change.'},400);
   if(links.length){
    const customers=await readDocument(env.DB,account,workspace,'customers');
    if(!customers||!linkedCustomersExist(links,JSON.parse(customers.payload)))return reply({error:'Selected customer unavailable. Refresh the customer list.'},409);
   }
  }
  if(key==='performance'&&!validExpensePayload(data.payload))return reply({error:'Invalid expense records.'},400);
  if(key==='growth'&&!validGrowthState(data.payload))return reply({error:'Invalid growth planning records.'},400);
  if(key==='website'&&!validWebsiteDraft(data.payload))return reply({error:'Invalid website draft.'},400);
  if(create){
   const result=await env.DB.prepare(ownerOnlyDocument(key)?"INSERT INTO workspace_documents(workspace_id,document_key,payload) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner') ON CONFLICT(workspace_id,document_key) DO NOTHING":"INSERT INTO workspace_documents(workspace_id,document_key,payload) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin')) ON CONFLICT(workspace_id,document_key) DO NOTHING").bind(workspace,key,JSON.stringify(data.payload),workspace,account).run();
   if(result.meta?.changes!==1)return reply({error:'Document unavailable or already exists.'},409);
   return reply({revision:1},201);
  }
  const updated=await updateDocument(env.DB,account,workspace,key,data.payload,data.revision);
  if(!updated)return reply({error:'Document unavailable or revision conflict.'},409);
  return reply({revision:data.revision+1});
 }catch{return reply({error:'Document service unavailable.'},503);}
}
