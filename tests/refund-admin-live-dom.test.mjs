import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../refund-admin-live.html',import.meta.url),'utf8');
const ids=[...html.matchAll(/id="([^"]+)"/g)].map(m=>m[1]);
const el=()=>({textContent:'',value:'',hidden:false,disabled:false,checked:false,children:[],replaceChildren(){this.children=[];this.value='';},append(child){this.children.push(child);if(!this.value&&child.value)this.value=child.value;},addEventListener(name,fn){this[name]=fn;}});
const elements=Object.fromEntries(ids.map(id=>[id,el()]));
globalThis.document={getElementById:id=>elements[id],createElement:el};
globalThis.location={origin:'https://businesscheckai.com'};
globalThis.window={confirm:()=>true};
const data={reviewId:'review',workspaceId:'w1',category:'satisfaction',status:'approved',amountMinor:2900,currency:'USD',requestedAt:1800000000,ownRequest:false,canApprove:false,executionAvailable:true,executionState:'local_candidate',providerReferences:{paymentId:'pi_fixture',subscriptionId:'sub_fixture'}};
let review={...data},denied=true,fail=false,posts=[];
globalThis.fetch=async(url,options)=>{
 const path=url.pathname;
 if(options.method==='POST'){
  posts.push({path,body:JSON.parse(options.body)});
  if(fail)throw Error('Fictional lost response');
  review={...review,executionState:'submitted',executionAvailable:false,providerReferences:{paymentId:'pi_fixture',chargeId:'ch_fixture',refundId:'re_fixture'}};
  return Response.json({submitted:true,refundConfirmed:false});
 }
 if(denied)return Response.json({error:'Forbidden'},{status:403});
 if(url.searchParams.has('reviewId'))return Response.json({review});
 return Response.json({reviews:[{reviewId:'review',workspaceId:'w1',category:'satisfaction',status:review.status,amountMinor:2900,currency:'USD',requestedAt:1800000000}]});
};
const settle=async predicate=>{for(let i=0;i<100&&!predicate();i++)await new Promise(r=>setImmediate(r));assert.ok(predicate());};
test('administrator UI hides on denial, requires deliberate confirmation, never replays and refreshes uncertain state',async()=>{
 await import('../refund-admin-live.js');
 await settle(()=>elements.status.textContent.includes('denied'));
 assert.equal(elements.queue.hidden,true);assert.equal(elements.detail.hidden,true);assert.equal(posts.length,0);
 denied=false;await elements.refresh.click();
 assert.equal(elements.detail.hidden,false);assert.equal(elements.execution.hidden,false);
 assert.equal(elements.execute.disabled,true);
 await elements.execute.click();assert.equal(posts.length,0);
 elements['cancel-confirm'].checked=true;elements['cancel-confirm'].change();assert.equal(elements.execute.disabled,true);
 elements['execution-confirm'].value='SEND FULL REFUND';elements['execution-confirm'].input();assert.equal(elements.execute.disabled,false);
 fail=true;await elements.execute.click();
 assert.equal(posts.length,1);assert.deepEqual(posts[0],{path:'/api/refund-execute-live',body:{reviewId:'review',confirmation:'SEND FULL REFUND'}});
 assert.equal(elements.detail.hidden,true);assert.equal(elements.refs.children.length,0);
 await elements.execute.click();assert.equal(posts.length,1);
 review={...data,executionAvailable:false,executionState:'uncertain',providerReferences:{paymentId:'pi_fixture',chargeId:'ch_fixture',refundId:null}};
 await elements.refresh.click();assert.equal(elements.execution.hidden,true);assert.match(elements['review-note'].textContent,/uncertain/i);
 assert.equal(elements.references.hidden,false);
 review={...data,ownRequest:true,executionAvailable:true};await elements.refresh.click();
 assert.equal(elements.execution.hidden,true);assert.equal(elements.references.hidden,true);assert.equal(elements.approve.hidden,true);
 review={...data};fail=false;await elements.refresh.click();elements['cancel-confirm'].checked=true;elements['cancel-confirm'].change();elements['execution-confirm'].value='SEND FULL REFUND';elements['execution-confirm'].input();await elements.execute.click();
 assert.equal(posts.length,2);assert.equal(elements.execution.hidden,true);assert.match(elements.status.textContent,/Await signed/);
});
