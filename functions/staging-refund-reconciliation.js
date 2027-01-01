// Staging-only operator UI for the existing, independently gated POST adapter.
// No provider reads or writes, browser-supplied evidence, or session bypass.
import {sandboxRequestOrigin,sandboxMarkerVerified,sandboxAdminAllowed} from '../server-preparation/sandbox-access.js';
import {authenticatedAccount} from '../server-preparation/sessions.js';
import {checkedSandboxReceiptConfig,taxCompletionSchemaVerified} from '../server-preparation/stripe-tax-sandbox-completion.js';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
const deny=(status=503)=>new Response('Staging refund reconciliation unavailable.',{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
const client=`
const form=document.getElementById('completion'), status=document.getElementById('status'), submit=document.getElementById('submit');
let attempted=false;
form.addEventListener('submit',async event=>{
 event.preventDefault();
 if(attempted||!form.reportValidity()||!document.getElementById('confirm').checked)return;
 const reviewId=document.getElementById('review').value;
 if(!/^[A-Za-z0-9_-]{1,200}$/.test(reviewId))return;
 attempted=true;
 for(const el of form.elements)el.disabled=true;
 status.textContent='Verifying evidence and recording the isolated test result…';
 try{
  const response=await fetch('/api/refund-tax-completion-sandbox',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({reviewId})});
  const result=await response.json();
  if(response.ok&&result.testMode===true&&result.completed===true&&typeof result.alreadyCompleted==='boolean'&&result.refundSent===false){
   status.textContent=result.alreadyCompleted?'Previously completed; no refund was sent.':'Test reconciliation recorded; no refund was sent. Independently verify the staging ledger.';
  }else status.textContent='Completion not verified. Stop and independently inspect staging state; do not retry automatically.';
 }catch{status.textContent='Outcome uncertain. Stop and independently inspect staging state; do not retry automatically.';}
});
`;
export async function onRequestGet({request,env,clock=()=>Math.floor(Date.now()/1000)}){
 try{
  if(env.PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED!=='true'||env.PAYMENT_SANDBOX_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_MODE!=='stripe_automatic_exclusive'||!/^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_SECRET??''))return deny();
  const origin=sandboxRequestOrigin(request,env);
  if(request.method!=='GET'||origin!=='https://businesscheck-staging.pages.dev'||!await sandboxMarkerVerified(env.DB,origin))return deny();
  const now=clock();
  if(!Number.isSafeInteger(now)||now<0)return deny();
  const actor=await authenticatedAccount(env.DB,request,now);
  if(!actor)return deny(401);
  if(!sandboxAdminAllowed(env,actor,{requireAdminEnabled:true}))return deny(403);
  const receipts=checkedSandboxReceiptConfig(env.PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS,env.STRIPE_TEST_EXPECTED_ACCOUNT_ID);
  const own=receipts?.filter(r=>r.reviewedBy===actor&&r.verifiedAt<=now&&now-r.verifiedAt<=86400);
  if(!own?.length||!await taxCompletionSchemaVerified(env.DB))return deny();
  // checkedSandboxReceiptConfig restricts IDs to ASCII alphanumerics, hyphen
  // and underscore. Only opaque review IDs and reviewed gross amounts render;
  // the invoice, refund, report identifiers and keys stay server-side.
  const options=own.map(r=>'<option value="'+r.reviewId+'">'+(r.reversedBaseMinor===-1900?'Business':'Business Pro')+' — $'+(-r.reversedGrossMinor/100).toFixed(2)+'</option>').join('');
  const nonce=crypto.randomUUID();
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Staging refund reconciliation | BusinessCheck AI</title><style>body{margin:0;background:#f4f7fb;color:#17334b;font:16px/1.6 system-ui,sans-serif}main{max-width:680px;margin:auto;padding:24px}section{background:#fff;border:1px solid #dce6ef;border-radius:12px;padding:20px}label{display:block;margin:14px 0}select,button{font:inherit;padding:10px;max-width:100%}button{background:#1766a0;color:white;border:0;border-radius:6px}button:disabled{opacity:.6}p{overflow-wrap:anywhere}</style></head><body><main><h1>Staging refund reconciliation</h1><section><p><strong>Fictional test only.</strong> This records existing, independently reviewed refund evidence and applies the test refund policy to the controlled workspace. It does not send money. New checkout must remain disabled.</p><form id="completion"><label for="review">Reviewed test refund</label><select id="review" required>'+options+'</select><label><input id="confirm" type="checkbox" required> I verified this exact sandbox receipt and authorize only internal test reconciliation.</label><button id="submit" type="submit">Record test reconciliation</button></form><p id="status" role="status" aria-live="polite"></p></section><p>After each attempt, independently inspect the isolated ledger before opening another operation.</p></main><script nonce="'+nonce+'">'+client+'</script></body></html>',{status:200,headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
 }catch{return deny();}
}
