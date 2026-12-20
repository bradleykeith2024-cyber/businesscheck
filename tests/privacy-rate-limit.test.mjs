import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestPost} from '../functions/api/workspace-privacy.js';

test('privacy exports and deletion changes require a confirmed rate reservation',async()=>{
 for(const [body,scope] of [
  [{action:'export',section:'documents'},'workspace-export:fictional-account'],
  [{action:'request_deletion',confirmation:'REQUEST WORKSPACE DELETION'},'workspace-deletion:fictional-account'],
  [{action:'cancel_deletion',requestId:'fictional-request'},'workspace-deletion:fictional-account']
 ]){
  for(const [result,status] of [[{success:true,results:[]},429],[{success:false,results:[]},503],[{meta:{changes:1}},503],[new Error('storage unavailable'),503]]){
   let rateWrites=0,unexpected=0;
   const DB={prepare(query){return {bind(...args){
    if(query.includes('FROM account_sessions'))return {first:async()=>({account_id:'fictional-account'})};
    if(query.startsWith('SELECT w.id,w.name'))return {first:async()=>({id:'w',name:'Fictional'})};
    if(query.startsWith('INSERT INTO request_windows')){
     rateWrites++;assert.equal(args[0],scope);
     return {run:async()=>{if(result instanceof Error)throw result;return result;}};
    }
    unexpected++;throw Error('unexpected privacy query');
   }};},batch(){unexpected++;throw Error('unexpected privacy batch');}};
   const request=new Request('https://example.test/api/workspace-privacy?workspace=w',{method:'POST',headers:{Origin:'https://example.test',Cookie:'__Host-bc_session='+'a'.repeat(64),'Content-Type':'application/json'},body:JSON.stringify(body)});
   const response=await onRequestPost({request,env:{DB,CUSTOMER_AUTH_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true'}});
   assert.equal(response.status,status);
   assert.equal(response.headers.get('Cache-Control'),'no-store');
   assert.equal(rateWrites,1);assert.equal(unexpected,0);
  }
 }
});
