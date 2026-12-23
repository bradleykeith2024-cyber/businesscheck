import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
test('inline dashboard scripts compile',()=>{for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new Script(match[1]);});
test('static element ids are unique',()=>{const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);});
test('all navigation targets exist',()=>{for(const m of html.matchAll(/onclick="showPage\('([^']+)',this\)"/g))assert.ok(html.includes('id="'+m[1]+'"'),m[1]);});
test('dashboard preferences have all five panels',()=>{for(const key of ['overview','quick','finance','activity','social'])assert.equal(html.split('data-bc-dashboard="'+key+'"').length,2);});
test('floating assistant is opt-in and uses original chat',()=>{assert.match(html,/<button type="button" id="bcFloatingAI" hidden>/);assert.match(html,/slot\.appendChild\(panel\)/);assert.match(html,/home\.appendChild\(panel\)/);assert.equal(html.split('id="question"').length,2);});
test('command center keeps the preview disclosure and financial reporting context visible',()=>{
 const home=html.slice(html.indexOf('<section id="home">'),html.indexOf('<section id="marketing"'));
 assert.match(home,/id="bcOverviewHeading">Business overview/);
 assert.match(home,/id="bcOverviewPeriod"/);
 assert.match(home,/id="bcFinancePeriod"/);
 assert.match(home,/Revenue minus expenses/);
 assert.match(home,/aria-label="Estimate a Job"/);
 assert.match(home,/aria-label="Ask AI Assistant"/);
 assert.ok(html.indexOf('<aside class="bc-preview-notice"')<html.indexOf('<div class="topbar">'));
 assert.ok(html.indexOf('<aside class="bc-preview-notice"')<html.indexOf('<section id="home">'));
 assert.ok(html.indexOf('<div class="bc-launch-footer">')>html.indexOf('<section id="settings"'));
 assert.ok(html.indexOf('Planned 14-Day Money-Back Guarantee')<html.indexOf('<div class="bc-dashboard-brand"'));
 assert.ok(html.indexOf('<div class="bc-dashboard-brand"')<html.indexOf('<div class="topbar">'));
 assert.equal(html.match(/class="bc-dashboard-brand"/g)?.length,1);
 assert.equal(html.match(/class="bc-guarantee-banner"/g)?.length,1);
});

test('the getting-started checklist derives progress from saved preview data and links to support',()=>{assert.match(html,/id="bcGuideProgress"/);assert.match(html,/id="bcGuideNext"/);for(const key of ['bcOnboardingV1','bcCustomers','bcMonthlyInsightsV1'])assert.ok(html.includes(key));assert.match(html,/mailto:support@businesscheckai\.com/);});

test('the overview precedes a compact, expandable checklist with a visible next step',()=>{const overview=html.indexOf('class="panel bc-home-overview"'),guide=html.indexOf('class="panel bc-start-guide"'),details=html.indexOf('<details id="bcGuideDetails">'),next=html.indexOf('id="bcGuideNext"');assert.ok(overview<guide&&guide<details&&details<next);assert.ok(html.indexOf('</details>',details)<next);});
