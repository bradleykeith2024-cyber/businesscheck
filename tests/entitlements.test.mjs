import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
async function load(path){return import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL(path,import.meta.url))).toString('base64'));}
const {resolveEntitlement}=await load('../server-preparation/entitlements.js');
const {reserveGuarded}=await load('../server-preparation/guarded-reservation.js');
const plans={free:{ai:5,search:0,costMicros:100},paid:{ai:50,search:10,costMicros:1000}};
const billing={status:'active',period_end:200,plan_key:'paid'};
const resolve=(extra={})=>resolveEntitlement({billing,plans,now:100,...extra});
test('active paid membership',()=>assert.equal(resolve().plan,'paid'));
test('expired membership falls back to free',()=>assert.equal(resolve({now:200}).plan,'free'));
test('blocked account cannot use free plan',()=>assert.equal(resolve({restriction:{blocked:true}}).allowed,false));
test('paid restriction falls back to free',()=>assert.equal(resolve({restriction:{paidBlocked:true}}).plan,'free'));
const args={workspace:'w',requestId:'request_1234567890',period:'2026-12',withSearch:false,cost:10,limits:plans.free,platformCeiling:100};
test('search allowance enforced before database access',async()=>assert.equal(await reserveGuarded({}, {...args,withSearch:true}),false));
test('platform ceiling enforced',async()=>assert.equal(await reserveGuarded({}, {...args,platformCeiling:9}),false));
test('database refusal prevents reservation',async()=>assert.equal(await reserveGuarded({prepare:()=>({bind:()=>({run:async()=>({meta:{changes:0}})})})},args),false));
test('database error propagates for fail-closed caller',async()=>assert.rejects(reserveGuarded({prepare(){throw Error('offline');}},args),/offline/));
