import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../membership-management-preview.html',import.meta.url),'utf8');
function el(){return {textContent:'',value:'',hidden:false,disabled:false,children:[],replaceChildren(){this.value='';this.children=[];this.textContent=''},append(v){this.children.push(v);if(v.value&&!this.value)this.value=v.value},addEventListener(event,cb){this[event]=cb}};}
const elements=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],el()]));
globalThis.document={getElementById:id=>{assert.ok(elements[id],id+' exists');return elements[id]},createElement:el};
let destination=null;
globalThis.location={origin:'https://businesscheckai.com',assign(url){destination=url}};
let checkoutAmount=1900,checkoutReady=false,checkoutURL='https://checkout.stripe.com.evil.example/c/pay/cs_live_fixture',checkoutRequests=[],checkoutPending=null;
let ready=false,requested=false,portalURL='https://billing.stripe.com.evil.example/p/session/abc';
const posted=[];
const membership={plan:'business',billingStatus:'active',paidThrough:1798761600,teamSeats:1,teamCapacity:{pending:0,limit:5,remaining:4,state:'limited'},period:'2026-12',usageResetAt:1798761600,aiServiceEnabled:false,usage:{ai:0,search:0},allowances:null,remaining:null};
globalThis.fetch=async(url,opts)=>{
 if(url.pathname.endsWith('/workspaces'))return Response.json({workspaces:[{id:'w',name:'Fictional Business',role:'owner'}]});
 if(url.pathname.endsWith('/membership'))return Response.json({...membership,portalAvailable:ready,refundAvailable:ready,checkoutAvailable:checkoutReady,checkoutPlans:checkoutReady?[{plan:'business',amountMinor:checkoutAmount,seats:5,currency:'USD',interval:'month'}]:[]});
 if(url.pathname.endsWith('/checkout-live')){checkoutRequests.push(JSON.parse(opts.body));if(checkoutPending)await checkoutPending;return Response.json({checkoutCreated:true,url:checkoutURL});}
 if(url.pathname.endsWith('/billing-portal-live')){posted.push(JSON.parse(opts.body));return Response.json({url:portalURL});}
 if(url.pathname.endsWith('/refund-live')){
  if(opts.method==='POST'){posted.push(JSON.parse(opts.body));requested=true;return Response.json({reviewId:'review_fixture',status:'pending',refundSent:false});}
  return Response.json({purchases:[{purchaseId:'purchase_fixture',amountMinor:2900,paidAt:1798000000,eligible:!requested,reviewId:requested?'review_fixture':null,reviewStatus:requested?'pending':null}]});
 }
 throw Error('Unexpected request');
};
await import('../membership-management.js');
for(let n=0;n<20&&elements.status.textContent!=='Membership information updated.';n++)await new Promise(resolve=>setImmediate(resolve));
assert.equal(elements['manage-billing'].disabled,true);
assert.equal(elements['refund-panel'].hidden,true);
await elements['manage-billing'].click();assert.equal(posted.length,0);
ready=true;await elements.refresh.click();assert.equal(elements['manage-billing'].disabled,false);assert.equal(elements['refund-panel'].hidden,false);
await elements['manage-billing'].click();assert.equal(destination,null);assert.match(elements['billing-feedback'].textContent,/unavailable/i);
portalURL='https://billing.stripe.com/p/session/fictional';await elements['manage-billing'].click();assert.equal(destination,portalURL);
assert.deepEqual(posted[0],{workspace:'w'});assert.deepEqual(posted[1],{workspace:'w'});
const button=elements['refund-purchases'].children[0].children.find(x=>x.textContent==='Request full refund');assert.ok(button);
await button.click();assert.deepEqual(posted[2],{action:'request',workspace:'w',purchaseId:'purchase_fixture'});
assert.match(elements['refund-feedback'].textContent,/request has been received/i);
assert.ok(elements['refund-purchases'].children[0].children.some(x=>x.textContent==='Request received'));
console.log('Live membership controls remain disabled by default, reject foreign portal URL, and submit refund without explanation.');

assert.equal(elements['checkout-panel'].hidden,true);
await elements['start-checkout'].click();assert.equal(checkoutRequests.length,0);
checkoutReady=true;checkoutAmount=2900;await elements.refresh.click();assert.equal(elements['checkout-panel'].hidden,true);
checkoutAmount=1900;await elements.refresh.click();assert.equal(elements['checkout-panel'].hidden,false);
assert.match(elements['checkout-plan'].children[0].textContent,/Business.*\$19\.00\/month.*5 seats/);
assert.equal(elements['start-checkout'].disabled,true);
await elements['start-checkout'].click();assert.equal(checkoutRequests.length,0);
elements['checkout-confirm'].checked=true;elements['checkout-confirm'].change();
assert.equal(elements['start-checkout'].disabled,false);
destination=null;await elements['start-checkout'].click();assert.equal(destination,null);
assert.deepEqual(checkoutRequests[0],{workspace:'w',plan:'business',confirmation:'START PAID SUBSCRIPTION'});
assert.equal(elements['start-checkout'].disabled,true);
await elements.refresh.click();elements['checkout-confirm'].checked=true;elements['checkout-confirm'].change();
checkoutURL='https://checkout.stripe.com/c/pay/cs_test_fixture';await elements['start-checkout'].click();assert.equal(destination,null);
await elements.refresh.click();elements['checkout-confirm'].checked=true;elements['checkout-confirm'].change();
checkoutURL='https://checkout.stripe.com/c/pay/cs_live_fixture#fictional';let release;checkoutPending=new Promise(resolve=>{release=resolve;});
const work=elements['start-checkout'].click();await elements['start-checkout'].click();assert.equal(checkoutRequests.length,3);
await elements.refresh.click();release();await work;assert.equal(destination,null);
checkoutPending=null;await elements.refresh.click();elements['checkout-confirm'].checked=true;elements['checkout-confirm'].change();
await elements['start-checkout'].click();assert.equal(destination,checkoutURL);
assert.equal(checkoutRequests.length,4);
console.log('Checkout UI needs fresh explicit consent, rejects foreign or test checkout URLs, ignores stale responses and prevents duplicate requests.');
