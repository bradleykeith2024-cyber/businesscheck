import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';

const origin='https://businesscheck-staging.pages.dev';
const cases=[
 ['/api/registration-status','GET',200,{registrationOpen:false,customerAccess:false}],
 ['/api/session','GET',401,{authenticated:false}],
 ['/api/payment-sandbox','GET',503,{error:'Sandbox billing unavailable.'}],
 ['/api/stripe-webhook-sandbox','POST',503,{error:'Sandbox webhook unavailable.'}],
 ['/api/checkout-live','POST',503,{error:'Live checkout unavailable.'}],
 ['/api/stripe-webhook-live','POST',503,{error:'Live webhook unavailable.'}],
 ['/api/ky-commercial-operator','POST',503,{error:'Commercial operator unavailable or requires review.'}],
 ['/api/refund-tax-completion-sandbox','POST',503,{error:'Tax refund completion unavailable.'}]
];
const isSha=s=>/^[a-f0-9]{40}$/.test(s??'');
function options(method){return {method,redirect:'manual',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000),...(method==='POST'?{body:'{}',headers:{Origin:origin,'Content-Type':'application/json'}}:{})};}
async function exact(path,method,status,body,fetcher=fetch){
 const r=await fetcher(origin+path,options(method));
 if(r.status!==status)throw Error('unexpected status '+r.status);
 if(!/application\/json/i.test(r.headers.get('content-type')??'')||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(r.headers.get('cache-control')??''))throw Error('unexpected API headers');
 const data=await r.json();
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==Object.keys(body).length||!Object.entries(body).every(([k,v])=>Object.hasOwn(data,k)&&data[k]===v))throw Error('unexpected API response');
}
const fake=(data,status,headers={'content-type':'application/json','cache-control':'no-store'})=>async()=>Response.json(data,{status,headers});
for(const c of cases){
 await exact(...c,async(url,opts)=>{
  assert.equal(url,origin+c[0]);assert.equal(opts.method,c[1]);assert.equal(opts.redirect,'manual');assert.equal(opts.credentials,'omit');
  assert.equal(opts.body,c[1]==='POST'?'{}':undefined);
  if(c[1]==='POST')assert.equal(opts.headers.Origin,origin);
  return fake(c[3],c[2])();
 });
 await assert.rejects(exact(...c,fake({...c[3],unexpected:true},c[2])));
 await assert.rejects(exact(...c,fake(c[3],c[2]===503?200:503)));
 await assert.rejects(exact(...c,fake(c[3],c[2],{'content-type':'application/json'})));
}
console.log('PASS bounded anonymous staging probe self-tests');
if(process.env.STAGE_HOST_PROBE_SELF_TEST==='1')process.exit(0);
assert.equal(process.env.GITHUB_REF,'refs/heads/sandbox/tax-acceptance');
assert.ok(isSha(process.env.GITHUB_SHA));
let ready=false;
for(let n=0;n<12&&!ready;n++){
 try{await exact('/release-info.json','GET',200,{revision:process.env.GITHUB_SHA});ready=true;}catch{}
 if(!ready&&n<11)await sleep(10000);
}
if(!ready){console.error('FAIL canonical isolated staging revision unavailable');process.exit(1);}
console.log('PASS exact canonical isolated staging revision');
const outcomes=await Promise.all(cases.map(async c=>{
 try{await exact(...c);console.log('PASS '+c[1]+' '+c[0]+' HTTP '+c[2]);return true;}
 catch{console.error('FAIL '+c[1]+' '+c[0]+' expected HTTP '+c[2]+' and exact redacted response');return false;}
}));
console.log('Staging closure checks: '+outcomes.filter(Boolean).length+'/'+outcomes.length+' passed');
if(outcomes.some(x=>!x))process.exitCode=1;
