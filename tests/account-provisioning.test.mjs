import test from 'node:test';
import assert from 'node:assert/strict';
import {provisionAccount} from '../server-preparation/account-provisioning.js';
const identity={issuer:'https://issuer.example',subject:'subject',email:'customer@example.com',emailVerified:true};
const ids={account:'a',workspace:'w'};
function mock(existing=null,fail=false){
 const batches=[];
 const db={prepare(sql){return {bind(...args){return {sql,args,first:async()=>existing};}};},async batch(statements){batches.push(statements);if(fail)throw Error('unique constraint');return statements.map(()=>({success:true}));}};
 return {db,batches};
}
test('verified registration creates account identity workspace and owner in one batch',async()=>{const {db,batches}=mock();assert.deepEqual(await provisionAccount(db,identity,ids,'Business'),{accountId:'a',workspaceId:'w',created:true});assert.equal(batches.length,1);assert.equal(batches[0].length,4);assert.match(batches[0][3].sql,/'owner'/);});
test('existing identity does not create duplicate account',async()=>{const {db,batches}=mock({account_id:'existing'});assert.deepEqual(await provisionAccount(db,identity,ids,'Business'),{accountId:'existing',created:false});assert.equal(batches.length,0);});
test('unverified email rejected',async()=>{const {db,batches}=mock();await assert.rejects(provisionAccount(db,{...identity,emailVerified:false},ids,'Business'));assert.equal(batches.length,0);});
test('email collision fails without linking accounts',async()=>{const {db,batches}=mock(null,true);await assert.rejects(provisionAccount(db,identity,ids,'Business'));assert.equal(batches.length,1);});
test('invalid workspace name rejected',async()=>{const {db,batches}=mock();await assert.rejects(provisionAccount(db,identity,ids,'x'.repeat(121)));assert.equal(batches.length,0);});
