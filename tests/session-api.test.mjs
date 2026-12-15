import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const encode=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const helper=encode(await readFile(new URL('../server-preparation/sessions.js',import.meta.url),'utf8'));
async function load(path){return import(encode((await readFile(new URL(path,import.meta.url),'utf8')).replace('../../server-preparation/sessions.js',helper)));}
const {onRequestGet}=await load('../functions/api/session.js');
const {onRequestPost}=await load('../functions/api/logout.js');
const token='a'.repeat(64);
const url='https://example.com/api/session';
const db={prepare:()=>({bind:()=>({first:async()=>({account_id:'a'}),run:async()=>({meta:{changes:1}})})})};
const env={CUSTOMER_AUTH_ENABLED:'true',DB:db};
const request=(method='GET',headers={})=>new Request(url,{method,headers});
test('session disabled by default',async()=>assert.equal((await onRequestGet({request:request(),env:{}})).status,503));
test('missing session rejected',async()=>assert.equal((await onRequestGet({request:request(),env})).status,401));
test('verified session status',async()=>{const r=await onRequestGet({request:request('GET',{Cookie:'__Host-bc_session='+token}),env});assert.equal(r.status,200);assert.deepEqual(await r.json(),{authenticated:true});});
test('cross-origin logout denied',async()=>assert.equal((await onRequestPost({request:request('POST',{Origin:'https://other.example'}),env})).status,403));
test('logout revokes session and clears cookie',async()=>{let revoked=false;const DB={prepare(sql){assert.match(sql,/UPDATE account_sessions/);return {bind:()=>({run:async()=>{revoked=true;return {meta:{changes:1}};}})};}};const r=await onRequestPost({request:request('POST',{Origin:'https://example.com',Cookie:'__Host-bc_session='+token}),env:{...env,DB}});assert.equal(r.status,200);assert.ok(revoked);assert.match(r.headers.get('Set-Cookie'),/Max-Age=0/);});
test('logout database failure does not report success',async()=>assert.equal((await onRequestPost({request:request('POST',{Origin:'https://example.com',Cookie:'__Host-bc_session='+token}),env:{...env,DB:{prepare(){throw Error('offline');}}}})).status,503));
