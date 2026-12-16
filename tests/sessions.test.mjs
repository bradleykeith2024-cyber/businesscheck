import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../server-preparation/sessions.js',import.meta.url),'utf8');
const {readSessionToken,authenticatedAccount,sessionHash,sessionCookie}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const token='a'.repeat(64);
const req=cookie=>new Request('https://example.com',{headers:{Cookie:cookie}});
test('valid cookie',()=>assert.equal(readSessionToken(req('other=1; __Host-bc_session='+token)),token));
test('malformed cookie',()=>assert.equal(readSessionToken(req('__Host-bc_session=bad')),null));
test('duplicate cookie',()=>assert.equal(readSessionToken(req('__Host-bc_session='+token+'; __Host-bc_session='+token)),null));
test('missing cookie never queries database',async()=>assert.equal(await authenticatedAccount({},req('other=1'),100),null));
test('verified account uses hashed token and expiration constraints',async()=>{
 const db={prepare(sql){assert.match(sql,/revoked_at IS NULL/);assert.match(sql,/expires_at>\?/);return {bind(...args){assert.deepEqual(args,[expected,100,100,100]);return {first:async()=>({account_id:'account-1'})};}};}};
 const expected=await sessionHash(token);
 assert.notEqual(expected,token);
 assert.equal(await authenticatedAccount(db,req('__Host-bc_session='+token),100),'account-1');
});
test('unknown session rejected',async()=>assert.equal(await authenticatedAccount({prepare:()=>({bind:()=>({first:async()=>null})})},req('__Host-bc_session='+token),100),null));
test('cookie security flags',()=>{const c=sessionCookie(token,3600);for(const flag of ['Secure','HttpOnly','SameSite=Lax','Path=/'])assert.ok(c.includes(flag));});
