import test from 'node:test';
import assert from 'node:assert/strict';
import {syncLeadBatch,syncState,SYNC_LIMIT} from '../server-preparation/lead-crm-sync.js';
const lead={id:'lead-1',name:'Sam',phone:'6065550123',email:'sam@example.test',service_request:'Mowing'};
const enabled={records:[],websiteLeadSync:{enabled:true,seen:[]}};
const now='2026-12-16T12:00:00.000Z',id=()=> 'customer-1';
test('sync is disabled by default and requires opt in',()=>{
 assert.equal(syncState({records:[]}).enabled,false);
 const r=syncLeadBatch({records:[]},[lead],now,id);assert.equal(r.added,0);assert.equal(r.payload.records.length,0);
});
test('automatic sync is idempotent and preserves deletion of previously imported customers',()=>{
 const first=syncLeadBatch(enabled,[lead],now,id);
 assert.equal(first.added,1);assert.equal(first.payload.records[0].status,'prospective');assert.equal(enabled.records.length,0);
 const again=syncLeadBatch(first.payload,[lead],now,id);assert.equal(again.added,0);
 const removed={...first.payload,records:[]};assert.equal(syncLeadBatch(removed,[lead],now,id).payload.records.length,0);
});
test('matches existing customers without overwriting their records',()=>{
 const existing={id:'existing',name:'Original',phone:'+16065550123',notes:'Keep'};
 const r=syncLeadBatch({...enabled,records:[existing]},[lead],now,id);
 assert.equal(r.matched,1);assert.equal(r.added,0);assert.deepEqual(r.payload.records,[existing]);assert.deepEqual(r.payload.websiteLeadSync.seen,['lead-1']);
});
test('capacity limits pause sync without recording unsynced leads as processed',()=>{
 const full={...enabled,records:Array.from({length:500},(_,i)=>({id:String(i)}))};
 const r=syncLeadBatch(full,[lead],now,id);assert.equal(r.paused,true);assert.deepEqual(r.payload.websiteLeadSync.seen,[]);
 const capped={...enabled,websiteLeadSync:{enabled:true,seen:Array.from({length:SYNC_LIMIT},(_,i)=>'old-'+i)}};
 assert.equal(syncLeadBatch(capped,[lead],now,id).paused,true);
});
