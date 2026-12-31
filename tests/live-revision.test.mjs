import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyLiveRevision,revisionOriginsForBranch} from '../scripts/verify-live-revision.mjs';
const expected='a'.repeat(40),origin='https://businesscheck.pages.dev',www='https://www.businesscheckai.com',apex='https://businesscheckai.com';
const reply=(body=JSON.stringify({revision:expected}),headers={'content-type':'application/json','cache-control':'no-store'},status=200)=>new Response(body,{headers,status});
test('revision verifier checks exact public JSON and does not expose or transmit private data',async()=>{
 await verifyLiveRevision(origin,expected,async(url,opts)=>{
  assert.equal(url,origin+'/release-info.json');
  assert.equal(opts.method,'GET');assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'manual');assert.equal(opts.cache,'no-store');assert.equal(opts.body,undefined);
  return reply();
 });
 for(const [body,pattern] of [[JSON.stringify({revision:'b'.repeat(40)}),/differs/],[JSON.stringify({revision:expected,secret:'synthetic-private-value'}),/invalid/],['not JSON',/invalid/],[JSON.stringify({revision:null}),/invalid/]]){
  await assert.rejects(verifyLiveRevision(origin,expected,async()=>reply(body)),pattern);
 }
 await assert.rejects(verifyLiveRevision(origin,expected,async()=>reply(undefined,{'content-type':'application/json'})),/no-store/);
 await assert.rejects(verifyLiveRevision(origin,expected,async()=>reply(undefined,{'content-type':'text/html','cache-control':'no-store'})),/content type/);
 await assert.rejects(verifyLiveRevision(origin,expected,async()=>reply(undefined,undefined,404)),/unavailable/);
 await assert.rejects(verifyLiveRevision('https://unreviewed.example.test',expected,async()=>{throw Error('must not fetch')}),/invalid review scope/);
 await assert.rejects(verifyLiveRevision(origin,'invalid',async()=>{throw Error('must not fetch')}),/invalid review scope/);
});
test('revision verifier follows only exact WWW-to-apex HTTPS redirect',async()=>{
 const seen=[];
 await verifyLiveRevision(www,expected,async(url)=>{
  seen.push(url);
  return url.startsWith(www)?new Response(null,{status:301,headers:{location:apex+'/release-info.json'}}):reply();
 });
 assert.deepEqual(seen,[www+'/release-info.json',apex+'/release-info.json']);
 for(const location of ['https://unexpected.example.test/release-info.json','http://businesscheckai.com/release-info.json',apex+'/another-path'])await assert.rejects(verifyLiveRevision(www,expected,async()=>new Response(null,{status:301,headers:{location}})),/unexpected canonical redirect/);
 await assert.rejects(verifyLiveRevision(origin,expected,async()=>new Response(null,{status:301,headers:{location:apex+'/release-info.json'}})),/unavailable/);
});

test('production and independently deployed staging revisions have disjoint exact branch scopes',()=>{
 const production=revisionOriginsForBranch('refs/heads/main');
 const staging=revisionOriginsForBranch('refs/heads/sandbox/tax-acceptance');
 assert.deepEqual(production,[origin,apex,www]);
 assert.deepEqual(staging,['https://businesscheck-staging.pages.dev']);
 assert.equal(production.some(x=>staging.includes(x)),false);
 for(const branch of [undefined,'main','refs/heads/main-copy','refs/pull/123/merge','refs/heads/staging'])assert.throws(()=>revisionOriginsForBranch(branch),/invalid deployment branch/);
});
