// Deterministic, dependency-free bundle specifically for the standalone
// dashboard-deployed fictional Worker. Fails on any unexpected module syntax.
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=new URL('../',import.meta.url);
function module(path,imports,names,pre=''){
 let source=readFileSync(new URL(path,root),'utf8');
 for(const line of imports){assert.equal(source.split(line).length,2,path+' unexpected import');source=source.replace(line,'');}
 for(const name of names){const re=new RegExp('^export (async )?function '+name+'\\(','m');assert.ok(re.test(source),path+' missing export');source=source.replace(re,(_,a)=>(a||'')+'function '+name+'(');}
 assert.ok(!/^\s*(import|export)\s/m.test(source),path+' unexpected module syntax');
 return '(()=>{'+pre+'\n'+source+'\nreturn {'+names.join(',')+'};})()';
}
const core=module('ky-commercial-monitor-core.js',[],['scanKyCommercialMonitor','formatKyMonitorAlert']);
const journal=module('server-preparation/ky-monitor-journal.js',[],['openKyMonitorJournal','openKyFictionalMonitorJournal']);
const auth=module('server-preparation/ky-monitor-auth.js',[],['authorized']);
const delivery=module('server-preparation/ky-commercial-alert-delivery.js',["import {scanKyCommercialMonitor,formatKyMonitorAlert} from '../ky-commercial-monitor-core.js';"],['deliverKyMonitorAlert'],'const {scanKyCommercialMonitor,formatKyMonitorAlert}=core;');
let worker=readFileSync(new URL('rehearsals/ky-monitor-fictional-worker.js',root),'utf8');
for(const line of ["import {openKyFictionalMonitorJournal} from '../server-preparation/ky-monitor-journal.js';","import {authorized} from '../server-preparation/ky-monitor-auth.js';","import {deliverKyMonitorAlert} from '../server-preparation/ky-commercial-alert-delivery.js';"]){assert.equal(worker.split(line).length,2);worker=worker.replace(line,'');}
assert.ok(!/^\s*import\s/m.test(worker));
assert.ok(/^export default /m.test(worker));
const bundle='// GENERATED FROM REVIEWED REPOSITORY SOURCES — FICTIONAL LAB ONLY\nconst core='+core+';\nconst journalModule='+journal+';\nconst authModule='+auth+';\nconst transportModule='+delivery+';\nconst {openKyFictionalMonitorJournal}=journalModule;\nconst {authorized}=authModule;\nconst {deliverKyMonitorAlert}=transportModule;\n'+worker;
assert.ok(process.argv[2],'Supply a new local output path');writeFileSync(resolve(process.argv[2]),bundle,{flag:'wx'});
