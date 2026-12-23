import {mountGrowthHub} from './business-growth.js';
import {mountWebsiteBuilder} from './website-builder.js';
import {previewGrowth,previewWebsite} from './growth-adapters.js';
const growthRoot=document.getElementById('bcGrowthRoot'),websiteRoot=document.getElementById('bcWebsiteBuilderRoot'),summary=document.getElementById('bcGrowthSummary');
const growth=mountGrowthHub(growthRoot,{...previewGrowth(),isVisible:()=>!document.getElementById('growth').classList.contains('hidden'),onHealth:r=>{summary.textContent=r?(r.score===null?'Insufficient data for a score.':r.score+' / 100 business health score.')+' '+r.coverage+'% evidence coverage. Open the growth center for details.':'Review saved records to calculate business health.';},onAsk:prompt=>{showPage('assistant');document.getElementById('question').value=prompt;const search=document.getElementById('bcWebSearch');if(search)search.checked=false;document.getElementById('question').focus();}});
let builder=null;
document.addEventListener('bc:page-changed',e=>{if(e.detail.page==='growth'||e.detail.page==='home')void growth.refresh();if(e.detail.page==='websiteBuilder'&&!builder){builder=mountWebsiteBuilder(websiteRoot,{...previewWebsite(),profile:{name:document.getElementById('obName').value},example:true});}});
