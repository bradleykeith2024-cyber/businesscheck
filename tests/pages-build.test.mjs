import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildPublicSite,publicFiles,pagesRevision} from '../scripts/build-pages.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
test('Pages build includes reviewed browser assets and excludes server-only source and migrations',async t=>{
 const output=await mkdtemp(join(tmpdir(),'bc-pages-'));t.after(()=>rm(output,{recursive:true,force:true}));
 assert.equal(await buildPublicSite(root,output,'a'.repeat(40)),publicFiles.length+2);
 assert.deepEqual(JSON.parse(await readFile(join(output,'release-info.json'),'utf8')),{revision:'a'.repeat(40)});
 assert.equal(await readFile(join(output,'_headers'),'utf8'),'/release-info.json\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n');
 for(const f of ['index.html','workspace-preview.html','welcome.html','account.html','customer-dashboard.js','launch-readiness.js','ky-commercial-monitor.html','ky-commercial-monitor.js','ky-commercial-monitor-core.js','pilot-feedback.js','pilot-preview.js','server-preparation/estimate-validation.js'])assert.ok((await stat(join(output,f))).isFile());
 assert.match(await readFile(join(output,'index.html'),'utf8'),/Run your service business with less paperwork/);
 assert.match(await readFile(join(output,'workspace-preview.html'),'utf8'),/fictional records only/);
 for(const f of ['database','functions','workers','tests','.github','package.json','server-preparation/PRODUCTION-LAUNCH.md','server-preparation/kentucky-supervised-recovery-runbook.md','server-preparation/sessions.js'])await assert.rejects(stat(join(output,f)),{code:'ENOENT'});
 assert.deepEqual((await readdir(join(output,'server-preparation'))).sort(),['contract-validation.js','customer-validation.js','estimate-validation.js','financial-validation.js']);
 for(const file of publicFiles.filter(f=>f.endsWith('.js'))){
  const text=await readFile(join(output,file),'utf8');
  for(const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)){
   const imported=resolve(dirname(join(output,file)),match[1]);
   assert.ok(imported.startsWith(output+'/')||imported.startsWith(output+'\\'),'Import escaped public output: '+file);
   assert.ok((await stat(imported)).isFile(),'Missing browser module: '+file+' -> '+match[1]);
  }
 }
});

test('Pages release identifier must match checked-out SHA; only the SHA is public',()=>{
 const good='a'.repeat(40);
 assert.equal(pagesRevision(root,{CF_PAGES:'1',CF_PAGES_COMMIT_SHA:good,STRIPE_TEST_SECRET:'never-publish'},()=>good),good);
 assert.equal(pagesRevision(root,{CF_PAGES_COMMIT_SHA:good},()=>{throw Error('not in Pages')}),null);
 for(const env of [{CF_PAGES:'1'},{CF_PAGES:'1',CF_PAGES_COMMIT_SHA:'private-token'},{CF_PAGES:'1',CF_PAGES_COMMIT_SHA:'b'.repeat(40)}])assert.throws(()=>pagesRevision(root,env,()=>good),/could not be confirmed/);
});
