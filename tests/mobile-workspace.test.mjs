import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderJobCalendar} from '../job-calendar.js';
import {mountOnboarding} from '../customer-onboarding.js';
function element(tag){
 return {tagName:tag.toUpperCase(),textContent:'',className:'',style:{},attributes:{},children:[],hidden:false,isConnected:true,append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;},setAttribute(name,value){this.attributes[name]=value;},addEventListener(name,fn){this['on'+name]=fn;},scrollIntoView(){this.scrolled=true;},querySelector(){return {focus:()=>{this.focused=true;}};}};
}
test('calendar day controls have zero inherited margins, compact counts and full accessible day labels',t=>{
 const old=globalThis.document;globalThis.document={createElement:element};t.after(()=>{globalThis.document=old;});
 const root=element('div');let selected;
 renderJobCalendar(root,'2026-12',Array.from({length:12},()=>({scheduled_date:'2026-12-19'})),'',value=>{selected=value;});
 const grid=root.children[3];assert.equal(grid.className,'job-calendar-grid');assert.equal(grid.style.gridTemplateColumns,'repeat(7,minmax(0,1fr))');
 const day=grid.children.find(e=>e.attributes['aria-label']==='2026-12-19, 12 jobs');assert.ok(day);
 assert.equal(day.style.margin,'0');assert.equal(day.children[1].textContent,'12');assert.equal(day.style.minHeight,'50px');
 day.onclick();assert.equal(selected,'2026-12-19');
});
test('onboarding presents distinct action labels and opens the intended section',t=>{
 const old=globalThis.document;globalThis.document={createElement:element};t.after(()=>{globalThis.document=old;});
 const root=element('div'),targets={profile:element('form'),jobs:element('details'),customers:element('details'),quotes:element('details'),assistant:element('div')};
 mountOnboarding(root,{profile:{},role:'owner',targets});
 const actions=root.children.slice(2).map(row=>row.children[1]);
 assert.deepEqual(actions.map(b=>b.textContent),['Set up profile','Open jobs','Open customers','Open quotes','Open assistant']);
 actions[3].onclick();assert.equal(targets.quotes.open,true);assert.equal(targets.quotes.scrolled,true);assert.equal(targets.quotes.focused,true);assert.ok(!targets.jobs.open);
 assert.match(root.children[1].textContent,/fictional records only/);
});
test('workspace and membership pages retain viewport metadata and narrow-width layout rules',()=>{
 const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
 for(const file of ['account.html','membership-management-preview.html','membership-preview.html','welcome.html'])assert.match(read(file),/name="viewport" content="width=device-width,initial-scale=1"/);
 const account=read('account.html');assert.match(account,/@media\(max-width:540px\)/);assert.match(account,/\.job-calendar-grid button\{margin:0/);assert.match(account,/width:100%;max-width:100%;display:block/);assert.match(account,/href="\/membership-management-preview.html"/);
 assert.match(read('membership-management-preview.html'),/minmax\(min\(180px,100%\),1fr\)/);
 assert.match(read('membership-preview.html'),/minmax\(min\(190px,100%\),1fr\)/);
});
