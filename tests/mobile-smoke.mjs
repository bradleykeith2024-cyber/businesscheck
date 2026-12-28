// Local built-site browser smoke test: no real accounts, provider calls, or customer data.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';
const root=resolve('dist');
const mime={'.html':'text/html;charset=utf-8','.js':'text/javascript;charset=utf-8','.webp':'image/webp','.png':'image/png'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path.startsWith('/api/')){res.writeHead(401,{'Content-Type':'application/json'});return res.end('{"error":"Unauthenticated test stub"}');}
 const file=resolve(root,'.'+(path==='/'?'/index.html':path));
 if(!file.startsWith(root+sep)){res.writeHead(404);return res.end();}
 try{const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(body);}
 catch{res.writeHead(404);res.end();}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const origin='http://127.0.0.1:'+server.address().port;
let browser;
async function fit(page,label){
 const dimensions=await page.evaluate(()=>({width:document.documentElement.clientWidth,content:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)}));
 assert.ok(dimensions.content<=dimensions.width+1,label+' horizontal overflow: '+JSON.stringify(dimensions));
}

async function keyboardReach(page,target,label){
 for(let n=0;n<20;n++){
  await page.keyboard.press('Tab');
  if(await target.evaluate(el=>el===document.activeElement)){
   const focus=await target.evaluate(el=>{
    const style=getComputedStyle(el),rect=el.getBoundingClientRect();
    return {visible:el.matches(':focus-visible'),outline:style.outlineStyle!=='none'&&parseFloat(style.outlineWidth)>0,
     inViewport:rect.width>0&&rect.height>0&&rect.right>0&&rect.left<innerWidth&&rect.bottom>0&&rect.top<innerHeight};
   });
   assert.ok(focus.visible&&focus.outline&&focus.inViewport,label+' missing visible keyboard focus: '+JSON.stringify(focus));
   return;
  }
 }
 assert.fail(label+' not reachable with Tab within 20 steps');
}
try{
 browser=await chromium.launch({headless:true});
 // Logout must work while the owner workspace is still loading, not only after it mounts.
 {
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  let releaseWorkspace;
  const workspaceGate=new Promise(resolve=>{releaseWorkspace=resolve;});
  let workspacePending=false,authenticated=true,logoutPosts=0;
  try{
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method();
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    let status=401,body={error:'Unauthenticated fictional fixture'};
    if(url.pathname==='/api/session'&&method==='GET'&&authenticated){status=200;body={account:{id:'fictional-owner'}};}
    else if(url.pathname==='/api/workspaces'&&method==='GET'&&authenticated){
     workspacePending=true;
     await workspaceGate;
     if(authenticated){status=200;body={workspaces:[{id:'fictional',name:'Fictional business',role:'owner'}]};}
     // A successful logout reload may already have cancelled this read.
     return route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}).catch(()=>{});
    }else if(url.pathname==='/api/logout'&&method==='POST'){
     logoutPosts++;authenticated=false;status=200;body={authenticated:false};
     releaseWorkspace();
    }else if(!['GET','HEAD'].includes(method))throw Error('Unexpected fixture write '+method+' '+url.pathname);
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   });
   const page=await context.newPage();
   await page.goto(origin+'/account.html',{waitUntil:'commit'});
   const logout=page.getByRole('button',{name:'Sign out',exact:true});
   await logout.waitFor();
   await page.waitForRequest(req=>new URL(req.url()).pathname==='/api/workspaces',{timeout:1000}).catch(()=>{if(!workspacePending)throw Error('Workspace request did not start');});
   assert.equal(workspacePending,true);
   assert.equal(authenticated,true);
   await logout.click();
   await page.getByText('Sign in to access your cloud workspace.',{exact:true}).waitFor({timeout:10000});
   assert.equal(logoutPosts,1);
   assert.equal(await logout.isVisible(),false);
   await page.reload();
   await page.getByText('Sign in to access your cloud workspace.',{exact:true}).waitFor();
   console.log('PASS: logout during a pending fictional workspace read remains signed out after reload.');
  }finally{releaseWorkspace();await context.close();}
 }
 // An invitation acceptance response can be lost after the membership is granted.
 // Verify the real account screen recovers through a read, never a second POST.
 for(const outcome of ['confirmed','lost-response']){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:'block'});
  let joined=false,acceptPosts=0,workspaceReads=0;
  const unexpected=[];
  try{
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method();
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    let status=404,body={error:'No fictional record'};
    if(url.pathname==='/api/session'&&method==='GET'){status=200;body={account:{id:'fictional-invitee'}};}
    else if(url.pathname==='/api/workspaces'&&method==='GET'){
     workspaceReads++;status=200;body={workspaces:joined?[{id:'fictional-joined',name:'Fictional invited business',role:'member'}]:[]};
    }else if(url.pathname==='/api/team-invitations'&&method==='GET'){
     status=200;body={invitations:joined?[]:[{id:'fictional-invitation',workspace_name:'Fictional invited business',expires_at:Math.floor(Date.now()/1000)+3600}]};
    }else if(url.pathname==='/api/team-invitations'&&method==='POST'&&url.searchParams.get('action')==='accept'&&url.searchParams.get('id')==='fictional-invitation'){
     acceptPosts++;joined=true;
     if(outcome==='lost-response')return route.abort('failed');
     status=200;body={accepted:true};
    }else if(!['GET','HEAD'].includes(method)){unexpected.push(method+' '+url.pathname);return route.abort();}
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   });
   const page=await context.newPage();
   await page.goto(origin+'/account.html');
   await page.getByText('No cloud workspace is available. Contact support or check your team invitations.',{exact:true}).waitFor();
   await page.locator('summary').filter({hasText:'Your team invitations'}).click();
   const accept=page.getByRole('button',{name:'Accept invitation for Fictional invited business',exact:true});
   await accept.waitFor();
   page.once('dialog',dialog=>dialog.dismiss());
   await accept.click();
   await accept.waitFor();
   assert.equal(acceptPosts,0,'cancel must not submit');
   page.once('dialog',dialog=>dialog.accept());
   await accept.click();
   if(outcome==='lost-response'){
    await page.getByText('Acceptance could have completed. Reload the workspace list before trying again.',{exact:true}).waitFor();
    assert.equal(await accept.count(),0,'uncertain acceptance must remove the retry control');
    assert.equal(await page.getByRole('button',{name:'Refresh invitations',exact:true}).isDisabled(),true);
    const reload=page.getByRole('button',{name:'Reload workspace list',exact:true});
    assert.equal(await reload.isEnabled(),true);
    await fit(page,'Team invitation uncertain acceptance');
    await reload.click();
   }
   await page.locator('option[value="fictional-joined"]').waitFor({state:'attached'});
   assert.equal(await page.locator('option[value="fictional-joined"]').count(),1);
   assert.ok(workspaceReads>=2,'reload must re-read workspace memberships');
   assert.equal(acceptPosts,1,'accept must be submitted only once');
   await page.reload();
   await page.locator('option[value="fictional-joined"]').waitFor({state:'attached'});
   assert.equal(acceptPosts,1,'subsequent reload is read-only');
   assert.deepEqual(unexpected,[]);
   console.log('PASS: mobile team invitation '+outcome+' — cancellation, exactly one acceptance and reload recovery.');
  }finally{await context.close();}
 }
 // The public calculator promises no sign-in, saved records or payment/provider use.
 // Exercise it in a fresh context, allowing only same-origin static GET resources.
 {
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:'block'});
  try{
   const requests=[],blocked=[];
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),kind=req.resourceType();
    requests.push(kind+' '+req.method()+' '+url.pathname);
    if(url.origin!==origin||req.method()!=='GET'||url.pathname.startsWith('/api/')||!['document','script','image','stylesheet','font'].includes(kind)){
     blocked.push(kind+' '+req.method()+' '+url.pathname);
     await route.abort();
    }else await route.continue();
   });
   const page=await context.newPage();
   await page.goto(origin+'/welcome.html');
   await page.locator('#demo-scenario').waitFor();
   await page.waitForFunction(()=>document.querySelector('#demo-scenario').disabled===false);
   const baseline=requests.length;
   assert.equal(await page.locator('#industry-demo-select option').count(),15);
   assert.equal(await page.locator('#industry-demo-heading').textContent(),'Cleaning workflow');
   await page.locator('#industry-demo-select').selectOption('Painting');
   assert.equal(await page.locator('#industry-demo-heading').textContent(),'Painting workflow');
   assert.match(await page.locator('#industry-demo-steps').textContent(),/Measure paintable surfaces/);
   await page.locator('#industry-demo-select').selectOption('Roofing & exterior work');
   assert.equal(await page.locator('#industry-demo-heading').textContent(),'Roofing & exterior work workflow');
   assert.equal(await page.locator('#industry-demo-steps li').count(),3);
   const results=async()=>Promise.all(['labor','cost','remaining'].map(key=>page.locator('#demo-'+key).textContent()));
   assert.deepEqual(await results(),['$90.00','$105.00','$45.00']);
   await page.locator('#demo-scenario').selectOption('repair');
   assert.deepEqual(await results(),['$210.00','$385.00','$165.00']);
   await page.locator('#demo-price').fill('385');
   assert.deepEqual(await results(),['$210.00','$385.00','$0.00']);
   assert.equal(await page.locator('#demo-remaining').evaluate(el=>el.classList.contains('positive')||el.classList.contains('negative')),false);
   await page.locator('#demo-hours').fill('-1');
   assert.equal(await page.locator('#demo-hours').getAttribute('aria-invalid'),'true');
   assert.equal(await page.locator('#demo-error').isVisible(),true);
   assert.deepEqual(await results(),['—','—','—']);
   await page.locator('#demo-scenario').selectOption('lawn');
   assert.deepEqual(await results(),['$70.00','$90.00','$50.00']);
   assert.equal(await page.locator('#demo-hours').getAttribute('aria-invalid'),'false');
   assert.equal(await page.locator('#demo-error').isVisible(),false);
   await fit(page,'Fictional quote privacy');
   // No additional network request should be initiated by changing sample inputs.
   assert.equal(requests.length,baseline);
   const storage=await page.evaluate(async()=>({
    local:localStorage.length,session:sessionStorage.length,
    databases:(await indexedDB.databases()).length,cache:(await caches.keys()).length
   }));
   assert.deepEqual(storage,{local:0,session:0,databases:0,cache:0});
   assert.deepEqual(await context.cookies(),[]);
   // A second page in the same browser context must start with the fictional default.
   const fresh=await context.newPage();
   await fresh.goto(origin+'/welcome.html');
   await fresh.waitForFunction(()=>document.querySelector('#demo-scenario').disabled===false);
   assert.equal(await fresh.locator('#industry-demo-select').inputValue(),'Cleaning');
   assert.equal(await fresh.locator('#demo-scenario').inputValue(),'cleaning');
   assert.equal(await fresh.locator('#demo-remaining').textContent(),'$45.00');
   assert.deepEqual(blocked,[],'The public quote must not attempt API, provider, external or non-GET requests');
   console.log('PASS: fictional quote — all three presets, break-even, invalid input recovery, no interaction requests or stored browser records.');
  }finally{await context.close();}
 }
 // A no-JavaScript visit should communicate that the visible values are only an
 // example and prevent edits against an inactive calculator.
 {
  const context=await browser.newContext({javaScriptEnabled:false,viewport:{width:360,height:800}});
  try{
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage();
   await page.goto(origin+'/welcome.html');
   assert.equal(await page.locator('#demo-remaining').textContent(),'$45.00');
   assert.equal(await page.locator('#industry-demo-select').isEnabled(),false);
   assert.equal(await page.locator('#industry-demo-heading').textContent(),'Cleaning workflow');
   assert.equal(await page.locator('#industry-demo-steps li').count(),3);
   for(const key of ['scenario','hours','rate','materials','price'])assert.equal(await page.locator('#demo-'+key).isEnabled(),false);
   assert.ok(await page.getByText('The fictional default example is shown; enable JavaScript to adjust it.',{exact:true}).isVisible());
   await fit(page,'No-JavaScript quote');
   console.log('PASS: fictional quote — clear disabled-controls fallback without JavaScript.');
  }finally{await context.close();}
 }
 // Command center layout: browser-only fictional fixtures, no real financial data.
 for(const width of [1280,768,390,320]){
  const context=await browser.newContext({viewport:{width,height:900}});
  try{
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage();
   await page.route('**/api/chat',route=>route.fulfill({status:200,contentType:'application/json',body:'{"prototypeAvailable":false}'}));
   await page.goto(origin+'/index.html');
   await page.getByRole('heading',{name:'Business overview',exact:true}).waitFor();
   assert.equal(await page.locator('#home .bc-promise').textContent(),'Grow Your Business. Understand It. Improve It.');
   assert.equal(await page.locator('#bcOverviewPeriod').textContent(),'No monthly figures saved yet. Add them in Business Insights.');
   assert.equal(await page.locator('#overviewProfit').textContent(),'$0.00');
   assert.match(await page.locator('#bcGuideProgress').textContent(),/0 of 3/);
   assert.match(await page.locator('#bcGuideNext').textContent(),/Set up your business profile/);
   const guide=page.locator('#bcGuideDetails');
   assert.equal(await guide.evaluate(el=>el.open),false,'checklist should be compact on first view');
   assert.ok(await page.locator('#bcGuideNext').isVisible(),'recommendation visible before expanding');
   const overviewBox=await page.locator('.bc-home-overview').boundingBox(),guideBox=await page.locator('.bc-start-guide').boundingBox();
   assert.ok(overviewBox.y+overviewBox.height<=guideBox.y,'business overview precedes checklist');
   assert.ok(guideBox.height<=150,'compact guide leaves room for dashboard');
   await guide.locator('summary').click();assert.ok(await page.getByRole('button',{name:'Try Customer Manager',exact:true}).isVisible());
   await guide.locator('summary').click();assert.equal(await guide.evaluate(el=>el.open),false);
   assert.equal(await page.getByRole('link',{name:'support@businesscheckai.com',exact:true}).getAttribute('href'),'mailto:support@businesscheckai.com');
   const brand=page.locator('.bc-dashboard-brand'),guarantee=page.locator('.bc-guarantee-banner'),header=page.locator('.topbar');
   assert.ok(await brand.isVisible()&&await guarantee.isVisible(),'original branding and planned guarantee visible');
   assert.match(await brand.textContent(),/BusinessCheck AI/);
   const brandBox=await brand.boundingBox(),guaranteeBox=await guarantee.boundingBox(),headerBox=await header.boundingBox();
   assert.ok(guaranteeBox.y<brandBox.y&&brandBox.y+brandBox.height<=headerBox.y,'original header order is restored above dashboard');
   assert.ok(brandBox.width>0&&brandBox.x>=0&&brandBox.x+brandBox.width<=width+1,'branding fits viewport');
   const rects=await page.locator('#home .overview-grid>.card').evaluateAll(els=>els.map(e=>({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y,width:e.getBoundingClientRect().width})));
   const surfaces=await page.locator('#home .overview-grid>.card, #home .bc-dashboard-search, #home .bc-home-panels>.panel').evaluateAll(els=>els.map(e=>{const css=getComputedStyle(e);return {background:css.backgroundColor,border:css.borderTopWidth,color:css.borderTopColor};}));
   assert.ok(surfaces.length>=8,'check visible workspace card surfaces');
   assert.ok(surfaces.every(s=>s.background==='rgb(255, 255, 255)'&&s.border==='2px'&&s.color==='rgb(125, 138, 153)'),'white cards with consistent bold outlines at '+width);
   const welcomeTheme=await page.locator('#home .welcome').evaluate(el=>{const css=getComputedStyle(el);return {background:css.backgroundColor,border:css.borderTopWidth,borderColor:css.borderTopColor,color:css.color};});
   assert.deepEqual(welcomeTheme,{background:'rgb(15, 23, 42)',border:'2px',borderColor:'rgb(51, 65, 85)',color:'rgb(255, 255, 255)'},'navy welcome card retains a strong border and white text at '+width);
   const sidebarTheme=await page.locator('#bcSidebar').evaluate(el=>getComputedStyle(el).backgroundColor);
   assert.equal(sidebarTheme,'rgb(15, 23, 42)','navy navigation at '+width);
   assert.equal(rects.length,4);
   assert.ok(rects.every(r=>r.width>0),'overview cards visible');
   if(width===1280){
    assert.ok(rects.every(r=>Math.abs(r.y-rects[0].y)<2),'desktop metrics share one row');
    const quick=await page.locator('[data-bc-dashboard="quick"]').boundingBox(),finance=await page.locator('[data-bc-dashboard="finance"]').boundingBox();
    assert.ok(Math.abs(quick.y-finance.y)<2&&finance.x>quick.x,'command center panels are beside one another');
   }else{assert.ok(Math.abs(rects[0].y-rects[1].y)<2&&rects[2].y>rects[0].y,'narrow overview uses two columns');}
   await fit(page,'Command center layout '+width);
   await page.evaluate(()=>{
    const month='2026-01';
    localStorage.setItem('bcMonthlyInsightsV1',JSON.stringify({[month]:{month,revenue:248000,expenses:112000,customers:14,goal:null,variable:null}}));
    localStorage.setItem('bcRevenue','2480');localStorage.setItem('bcExpenses','1120');
   });
   await page.reload();
   assert.equal(await page.locator('#bcOverviewPeriod').textContent(),'Latest saved reporting month: January 2026.');
   assert.equal(await page.locator('#bcFinancePeriod').textContent(),'Latest saved reporting month: January 2026.');
   assert.equal(await page.locator('#overviewRevenue').textContent(),'$2,480.00');
   assert.equal(await page.locator('#overviewProfit').textContent(),'$1,360.00');
   assert.match(await page.locator('#bcGuideProgress').textContent(),/1 of 3/);
   assert.equal(await page.locator('#bcStartFinance .bc-start-state').textContent(),'Saved');
   await page.evaluate(()=>localStorage.setItem('bcOnboardingV1',JSON.stringify({name:'Fictional preview business',industry:'Cleaning',stage:'solo',goal:'Try setup'})));
   await page.reload();
   assert.match(await page.locator('#bcGuideProgress').textContent(),/2 of 3/);
   assert.match(await page.locator('#bcGuideNext').textContent(),/fictional customer/);
   assert.equal(await page.locator('#profitMargin').textContent(),'54.8%');
   await fit(page,'Command center with financial values '+width);
   await page.evaluate(()=>localStorage.setItem('bcDashboardPrefsV1',JSON.stringify({quick:false,finance:false})));
   await page.reload();
   assert.equal(await page.locator('[data-bc-dashboard="quick"]').isVisible(),false);
   assert.equal(await page.locator('[data-bc-dashboard="finance"]').isVisible(),false);
   assert.equal(await page.locator('[data-bc-dashboard="quick"]').evaluate(el=>el.parentElement.hidden),true);
   assert.equal(await page.locator('[data-bc-dashboard="overview"]').isVisible(),true);
   await fit(page,'Command center preferences '+width);
   console.log('PASS: command center responsive layout, reporting month, figures and panel preferences '+width);
  }finally{await context.close();}
 }
 // Desktop keyboard checks, including narrow CSS viewports as reflow proxies.
 // These are not physical-device, actual browser-zoom or screen-reader tests.
 for(const viewport of [{width:1280,height:960},{width:640,height:480},{width:320,height:480}]){
  const context=await browser.newContext({viewport});
  try{
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage(),label=viewport.width+'x'+viewport.height;
   await page.goto(origin+'/welcome.html');
   await page.getByRole('heading',{name:'Grow Your Business. Understand It. Improve It.'}).waitFor();
   assert.equal(await page.title(),'BusinessCheck AI | Grow Your Business. Understand It. Improve It.');
   assert.equal(await page.getByRole('link',{name:'How it works',exact:true}).getAttribute('href'),'#workflow');
   assert.equal(await page.locator('#workflow li').count(),4);
   assert.equal(await page.locator('#workflow').getByRole('link',{name:'Try the fictional quote calculator.',exact:true}).getAttribute('href'),'#sample-quote');
   await fit(page,'Keyboard welcome '+label);
   await keyboardReach(page,page.getByRole('link',{name:'Customer sign-in',exact:true}),'Welcome sign-in '+label);
   await page.keyboard.press('Enter');
   await page.getByText('Sign in to access your cloud workspace.').waitFor();
   await fit(page,'Keyboard account '+label);
   await keyboardReach(page,page.getByRole('link',{name:'Sign in',exact:true}),'Account sign-in '+label);
   await keyboardReach(page,page.getByRole('link',{name:'Membership and usage'}),'Membership link '+label);
   await page.keyboard.press('Enter');
   await page.getByText('Sign in to BusinessCheck to view your membership.').waitFor();
   assert.equal(await page.locator('#details').isVisible(),false);
   await fit(page,'Keyboard membership '+label);
   assert.equal(await page.getByRole('link',{name:'← Return to customer workspace',exact:true}).getAttribute('href'),'/account.html');
   assert.equal(await page.getByRole('link',{name:'support@businesscheckai.com',exact:true}).getAttribute('href'),'mailto:support@businesscheckai.com');
   await page.goto(origin+'/membership-preview.html');
   await page.getByRole('heading',{name:'Build your business. Not your credit balance.'}).waitFor();
   assert.equal(await page.getByRole('link',{name:'Return to BusinessCheck AI',exact:true}).getAttribute('href'),'/welcome.html');
   assert.equal(await page.getByRole('link',{name:'Customer sign-in',exact:true}).getAttribute('href'),'/account.html');
   assert.equal(await page.getByRole('link',{name:'support@businesscheckai.com',exact:true}).getAttribute('href'),'mailto:support@businesscheckai.com');
   await fit(page,'Keyboard planned memberships '+label);
   await page.goto(origin+'/pilot-feedback.html');
   assert.equal(await page.getByRole('link',{name:'support@businesscheckai.com',exact:true}).getAttribute('href'),'mailto:support@businesscheckai.com');
   await fit(page,'Keyboard pilot feedback '+label);
   console.log('PASS: keyboard navigation and reflow '+label+' — welcome, sign-in and gated membership.');
  }finally{await context.close();}
 }

 for(const viewport of [{width:360,height:800},{width:390,height:844},{width:844,height:390}]){
  const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  try{
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage();
   const label=viewport.width+'x'+viewport.height;
   // Prototype availability is a read-only fixture. A disabled preview must never prompt for a password or send a chat request.
   let capabilityReads=0,chatPosts=0;
   await page.route('**/api/chat',async route=>{
    if(route.request().method()==='GET'){capabilityReads++;await route.fulfill({status:200,contentType:'application/json',body:'{"prototypeAvailable":false}'});}
    else{chatPosts++;await route.fulfill({status:503,contentType:'application/json',body:'{"error":"Unexpected chat request"}'});}
   });
   await page.goto(origin+'/index.html');
   await page.getByText('AI generation is currently unavailable in this preview. Manual business tools still work.',{exact:true}).waitFor();
   // Business Insights belongs immediately after Customer Manager in Customers & Sales.
   const sidebar=page.locator('#bcSidebar');
   await page.locator('#bcMenuToggle').click();
   const customerNav=sidebar.locator('.nav').filter({has:page.getByRole('button',{name:'Customer Manager',exact:true})});
   assert.equal(await customerNav.count(),1);
   assert.equal(await customerNav.evaluate(el=>el.previousElementSibling.textContent.trim()),'CUSTOMERS & SALES');
   assert.deepEqual((await customerNav.locator('button').allTextContents()).map(t=>t.trim()),['Customer Manager','Business Insights','Customer Replies','Quotes & Invoices']);
   assert.equal(await sidebar.getByRole('button',{name:'Business Insights',exact:true}).count(),1);
   await customerNav.getByRole('button',{name:'Customer Manager',exact:true}).click();
   await page.locator('#customerManager').waitFor();
   assert.equal(await page.locator('#pageTitle').textContent(),'Customer Manager');
   await page.locator('#bcMenuToggle').click();
   await customerNav.getByRole('button',{name:'Business Insights',exact:true}).click();
   await page.locator('#insights').waitFor();
   assert.equal(await page.locator('#pageTitle').textContent(),'Business Insights');
   await fit(page,'Business Insights '+label);
   await page.locator('#bcMenuToggle').click();
   await sidebar.getByRole('button',{name:'Dashboard',exact:true}).click();
   await page.locator('#home').waitFor();
   console.log('PASS: Customer Manager and Business Insights adjacent and navigable '+label);
   // Search is local, case-insensitive and respects tool visibility preferences.
   await page.locator('#bcMenuToggle').click();
   const menuSearch=sidebar.getByRole('searchbox',{name:'Search menu'});
   await menuSearch.fill('  BUSINESS insights  ');
   assert.equal(await page.locator('#bcSidebarSearchStatus').textContent(),'1 matching tool');
   assert.equal(await sidebar.getByRole('button',{name:'Business Insights',exact:true}).isVisible(),true);
   assert.equal(await sidebar.getByRole('button',{name:'Customer Manager',exact:true}).count(),0);
   await menuSearch.fill('no matching tool xyz');
   assert.equal(await page.locator('#bcSidebarSearchStatus').textContent(),'No matching tools. Try another search.');
   assert.equal(await sidebar.locator('.nav button:visible').count(),0);
   await menuSearch.fill('');
   assert.equal(await sidebar.getByRole('button',{name:'Customer Manager',exact:true}).isVisible(),true);
   await menuSearch.fill('Business Insights');
   await menuSearch.press('Enter');
   await page.locator('#insights').waitFor();
   assert.equal(await page.locator('#bcSidebarSearch').inputValue(),'');
   await page.locator('#bcMenuToggle').click();
   await sidebar.getByRole('button',{name:'Dashboard',exact:true}).click();
   const dashboardSearch=page.getByRole('searchbox',{name:'Search business tools'});
   const results=page.locator('#bcDashboardSearchResults');
   await dashboardSearch.fill('estimate materials');
   await results.getByRole('button',{name:'Job Intelligence',exact:true}).waitFor();
   await fit(page,'Dashboard tool search '+label);
   await results.getByRole('button',{name:'Job Intelligence',exact:true}).click();
   await page.locator('#jobIntelligence').waitFor();
   assert.equal(await page.locator('#bcDashboardSearch').inputValue(),'');
   await page.locator('#bcMenuToggle').click();
   await sidebar.getByRole('button',{name:'Settings',exact:true}).click();
   await page.locator('#wsChoices').getByRole('checkbox',{name:'Business Insights',exact:true}).uncheck();
   await page.locator('#bcMenuToggle').click();
   await sidebar.getByRole('button',{name:'Dashboard',exact:true}).click();
   await dashboardSearch.fill('Business Insights');
   assert.equal(await page.locator('#bcDashboardSearchStatus').textContent(),'No matching tools. Try another search.');
   assert.equal(await results.isVisible(),false);
   await page.locator('#bcMenuToggle').click();
   await menuSearch.fill('Business Insights');
   assert.equal(await page.locator('#bcSidebarSearchStatus').textContent(),'No matching tools. Try another search.');
   await menuSearch.fill('');
   await sidebar.getByRole('button',{name:'Settings',exact:true}).click();
   await page.locator('#wsChoices').getByRole('checkbox',{name:'Business Insights',exact:true}).check();
   await page.locator('#bcMenuToggle').click();
   await sidebar.getByRole('button',{name:'Dashboard',exact:true}).click();
   await dashboardSearch.fill('Business Insights');
   await results.getByRole('button',{name:'Business Insights',exact:true}).waitFor();
   await dashboardSearch.fill('');
   assert.equal(await results.isVisible(),false);
   console.log('PASS: sidebar and dashboard tool search, empty states, keyboard navigation and visibility preferences '+label);

   await page.getByRole('button',{name:'Ask AI Assistant',exact:true}).click();
   await page.getByText('AI generation unavailable',{exact:true}).waitFor();
   await page.locator('#question').fill('Fictional draft');
   const denied=page.waitForEvent('dialog').then(async dialog=>{const detail=[dialog.type(),dialog.message()];await dialog.dismiss();return detail;});
   await page.locator('#bcSendChat').click();
   assert.deepEqual(await denied,['alert','AI generation is currently unavailable in this preview. Manual business tools still work.']);
   assert.equal(await page.locator('#question').inputValue(),'Fictional draft');
   assert.ok(capabilityReads>=2);
   assert.equal(chatPosts,0);
   await fit(page,'Disabled preview assistant '+label);
   await page.unroute('**/api/chat');
   console.log('PASS: disabled preview AI '+label+' — honest availability, no password prompt, no chat request, draft preserved.');
   await page.goto(origin+'/welcome.html');
   await page.getByRole('heading',{name:'Grow Your Business. Understand It. Improve It.'}).waitFor();
   assert.equal(await page.title(),'BusinessCheck AI | Grow Your Business. Understand It. Improve It.');
   assert.ok(await page.getByText(/Early development preview/).isVisible());
   await page.locator('#demo-hours').fill('4');
   await page.waitForFunction(()=>document.querySelector('#demo-remaining').textContent==='$15.00');
   await page.locator('#demo-price').fill('100');
   await page.waitForFunction(()=>document.querySelector('#demo-remaining').textContent==='-$35.00');
   await page.locator('#demo-hours').fill('');
   await page.locator('#demo-error').waitFor();
   assert.equal(await page.locator('#demo-remaining').textContent(),'—');
   await page.locator('#demo-scenario').selectOption('lawn');
   await page.waitForFunction(()=>document.querySelector('#demo-remaining').textContent==='$50.00');
   assert.equal(await page.locator('#demo-error').isVisible(),false);
   await fit(page,'Welcome '+label);
   const nav=page.getByRole('link',{name:'Customer sign-in',exact:true});
   await nav.click();
   await page.getByText('Sign in to access your cloud workspace.').waitFor();
   assert.ok(await page.getByRole('link',{name:'Sign in',exact:true}).isVisible());
   await fit(page,'Account sign-in '+label);
   await page.getByRole('link',{name:'Membership and usage'}).click();
   await page.getByText('Sign in to BusinessCheck to view your membership.').waitFor();
   assert.equal(await page.locator('#details').isVisible(),false);
   await fit(page,'Membership sign-in '+label);
   await page.goto(origin+'/pilot-feedback.html');
   await page.getByText('Sign in to your customer account first.').waitFor();
   assert.equal(await page.locator('#owner').isVisible(),false);
   await fit(page,'Feedback sign-in '+label);
   // Only a fictional owner is simulated; all API actions are intercepted in this browser.
   let submissions=0;
   await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    let status=404,body={error:'Unrecognized mock'};
    if(url.pathname==='/api/workspaces'){status=200;body={workspaces:[{id:'fictional',name:'Fictional service business',role:'owner'}]};}
    if(url.pathname==='/api/pilot-feedback'&&url.searchParams.get('summary')==='true'){status=403;}
    else if(url.pathname==='/api/pilot-feedback'&&url.searchParams.get('workspace')==='fictional'){
     if(request.method()==='GET'){status=200;body={feedback:null};}
     else if(request.method()==='POST'){submissions++;const data=request.postDataJSON();assert.equal(data.consent,true);assert.equal(data.ease,4);status=200;body={saved:true};}
    }
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   });
   await page.reload();
   await page.getByText('Feedback is voluntary.',{exact:true}).waitFor();
   await fit(page,'Owner feedback '+label);
   await page.locator('[name=ease]').selectOption('4');
   await page.locator('[name=return_intent]').selectOption('yes');
   await page.locator('[name=blocker]').selectOption('none');
   const save=page.getByRole('button',{name:'Save feedback'});
   await save.click();
   assert.equal(submissions,0,'Consent must be required before submission');
   await page.locator('[name=consent]').check();
   await save.click();
   await page.getByText('Feedback saved. Thank you.',{exact:true}).waitFor();
   assert.equal(submissions,1);
   await fit(page,'Saved feedback '+label);
   console.log('PASS: mobile viewport '+label+' — welcome, gated account and membership, voluntary feedback.');

   // Read/write mocks remain in memory, never use a real account or provider.
   await page.unroute('**/api/**');
   const workspace='mobile-fixture';
   const docs=new Map([['chats',{revision:1,payload:{remember:true,messages:[{role:'user',content:'PRIVATE_FIXTURE_HISTORY'}]}}]]);
   let advisorPosts=0,followupPosts=0;
   const jobs=[];
   const mutations=[];
   let pendingPrivacy=null,badPrivacyConfirmation=false;
   const privacyActions=[];
   await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    let status=404,body={error:'Unrecognized fictional fixture'};
    const ok=value=>{status=200;body=value;};
    const scoped=url.searchParams.get('workspace')===workspace;
    if(url.pathname==='/api/session'&&method==='GET')ok({account:{id:'owner-fixture'}});
    else if(url.pathname==='/api/workspaces'&&method==='GET')ok({workspaces:[{id:workspace,name:'Mobile fixture business',role:'owner'}]});
    else if(url.pathname==='/api/chat'&&method==='POST'&&req.postDataJSON().message.startsWith('Draft a concise, friendly customer follow-up')){const data=req.postDataJSON();followupPosts++;assert.equal(data.workspace,workspace);assert.deepEqual(data.history,[]);assert.equal(data.useBusinessProfile,false);assert.equal(data.webSearch,false);assert.doesNotMatch(data.message,/Mobile fictional customer|Fictional mowing|PRIVATE_FIXTURE_HISTORY/);status=503;body={error:'Fictional AI unavailable'};}
    else if(url.pathname==='/api/chat'&&method==='POST'){const data=req.postDataJSON();advisorPosts++;assert.equal(data.workspace,workspace);assert.deepEqual(data.history,[]);assert.equal(data.useBusinessProfile,false);assert.equal(data.webSearch,false);assert.doesNotMatch(data.message,/PRIVATE_FIXTURE_HISTORY|Mobile fictional customer|Fictional completed job/);assert.match(data.message,/Saved completed-job evidence: 1 snapshots/);ok({response:'Fictional mock Advisor response'});}
    else if(url.pathname==='/api/team'&&scoped&&method==='GET')ok({members:[]});
    else if(url.pathname==='/api/documents'&&scoped){
     const key=url.searchParams.get('key'),previous=docs.get(key);
     if(method==='GET'){if(previous)ok(previous);}
     else if(['POST','PUT'].includes(method)&&['profile','customers','drafts','growth','website','preferences','estimates'].includes(key)){
      const data=req.postDataJSON();
      if(data.revision!==(previous?.revision??0)||method!==(previous?'PUT':'POST')){status=409;body={error:'Revision conflict'};}
      else {const saved={payload:data.payload,revision:data.revision+1};docs.set(key,saved);mutations.push(key);ok(saved);}
     }
    }else if(url.pathname==='/api/workspace-privacy'&&scoped){
     if(method==='GET')ok({pending:pendingPrivacy});
     else if(method==='POST'){
      const data=req.postDataJSON();privacyActions.push(data.action);
      if(data.action==='request_deletion'){
       assert.equal(data.confirmation,'REQUEST WORKSPACE DELETION');
       pendingPrivacy={id:'fictional-deletion-request',requested_at:1797616800};
       ok(badPrivacyConfirmation?{pending:null}:{pending:pendingPrivacy,deletionPerformed:false});
      }else if(data.action==='cancel_deletion'){
       assert.equal(data.requestId,pendingPrivacy.id);pendingPrivacy=null;ok({pending:null,cancelled:true});
      }
     }
    }else if(url.pathname==='/api/jobs'&&scoped){
     if(method==='GET')ok({jobs:jobs.filter(job=>job.scheduled_date.startsWith(url.searchParams.get('month')+'-')),truncated:false});
     else if(method==='POST'){
      const data=req.postDataJSON();assert.ok(!data.assigned_account_id);
      const job={...data,id:'job-fixture-'+(jobs.length+1),assigned_account_id:data.assigned_account_id??null,status:'scheduled',revision:1};jobs.push(job);mutations.push('job');ok(job);
     }
    }
    // Any unrecognized write is a failure, not a real request.
    if(!['GET','HEAD'].includes(method)&&status===404)throw Error('Unexpected mock write '+method+' '+url.pathname);
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   });
   await page.goto(origin+'/account.html');
   await page.getByText('Cloud workspace selected.',{exact:true}).waitFor();
   assert.equal(await page.locator('.bc-promise').textContent(),'Grow Your Business. Understand It. Improve It.');
   // The tour is voluntary, device-local, and navigates only visible sections.
   const startTour=page.getByRole('button',{name:'Start tour',exact:true});
   const restartTour=page.getByRole('button',{name:'Restart tour',exact:true});
   const tour=page.getByRole('region',{name:'Guided workspace tour',exact:true});
   assert.equal(await tour.isVisible(),false);
   await startTour.waitFor();
   await page.getByRole('button',{name:'Skip for now',exact:true}).click();
   assert.ok(await restartTour.isVisible());
   assert.equal(await page.evaluate(()=>localStorage.getItem('bc.workspaceTour.v1')),'skipped');
   await page.reload();
   await page.getByText('Cloud workspace selected.',{exact:true}).waitFor();
   assert.equal(await startTour.isVisible(),false);
   await restartTour.click();
   await tour.getByText('Step 1 of 5',{exact:true}).waitFor();
   assert.equal(await tour.getByRole('button',{name:'Back',exact:true}).isEnabled(),false);
   assert.equal(await page.locator('.bc-tour-target').textContent(),'Find a business tool');
   assert.equal(await tour.getByRole('heading').evaluate(el=>document.activeElement===el),true);
   await fit(page,'Guided tour first step '+label);
   await tour.getByRole('button',{name:'Next',exact:true}).click();
   await tour.getByText('Step 2 of 5',{exact:true}).waitFor();
   assert.equal(await page.locator('.bc-tour-target').textContent(),'Business Growth & Autopilot');
   assert.equal(await page.locator('.bc-tour-target').evaluate(el=>el.closest('details').open),false);
   await tour.getByRole('button',{name:'Back',exact:true}).click();
   await tour.getByText('Step 1 of 5',{exact:true}).waitFor();
   await page.keyboard.press('Escape');
   assert.equal(await tour.isVisible(),false);
   assert.equal(await page.locator('.bc-tour-target').count(),0);
   assert.equal(await restartTour.evaluate(el=>document.activeElement===el),true);
   await restartTour.click();
   for(const [step,target] of [[2,'Business Growth & Autopilot'],[3,'Customer Manager'],[4,'Website Builder'],[5,'BusinessCheck AI']]){
    await tour.getByRole('button',{name:'Next',exact:true}).click();
    await tour.getByText('Step '+step+' of 5',{exact:true}).waitFor();
    assert.equal(await page.locator('.bc-tour-target').textContent(),target);
    await fit(page,'Guided tour step '+step+' '+label);
   }
   await tour.getByRole('button',{name:'Finish tour',exact:true}).click();
   assert.equal(await tour.isVisible(),false);
   assert.equal(await page.locator('.bc-tour-target').count(),0);
   assert.equal(await page.evaluate(()=>localStorage.getItem('bc.workspaceTour.v1')),'completed');
   assert.deepEqual(mutations,[]);
   assert.equal(advisorPosts,0);
   await page.reload();
   await page.getByText('Cloud workspace selected.',{exact:true}).waitFor();
   assert.equal(await startTour.isVisible(),false);
   assert.ok(await restartTour.isVisible());
   console.log('PASS: optional owner tour '+label+' — skip/reload, highlight, keyboard exit, finish/restart, no mutations or AI calls.');
   const finder=page.getByRole('searchbox',{name:'Search workspace tools',exact:true});
   {
    const toggle=page.locator('summary').filter({hasText:/^Job Intelligence$/});
    await toggle.click();
    const job=toggle.locator('..');
    await job.getByLabel('Productivity basis').selectOption('fixed');
    await job.getByLabel('Basis units per worker-hour').fill('0.25');
    await job.getByLabel('Loaded labor cost per worker-hour').fill('30');
    await job.getByLabel('Proposed customer price').fill('200');
    await job.getByRole('button',{name:'Calculate estimate',exact:true}).click();
    const prepareQuote=job.getByRole('button',{name:'Prepare quote from estimate',exact:true});
    await page.getByText('Saved financial records loaded.',{exact:true}).waitFor({state:'attached'});
    await prepareQuote.click();
    const quoteEntry=page.locator('summary').filter({hasText:/^Quotes & invoices$/}).locator('..');
    assert.equal(await quoteEntry.getByLabel('Unit price ($)',{exact:true}).inputValue(),'200.00');
    assert.equal(await quoteEntry.getByLabel('Tax rate (%)',{exact:true}).inputValue(),'');
    assert.equal(await quoteEntry.getByLabel('Customer name',{exact:true}).inputValue(),'');
    assert.equal(await quoteEntry.getByLabel('Service description',{exact:true}).inputValue(),'');
    await quoteEntry.getByLabel('Service description',{exact:true}).fill('Keep this unsaved entry');
    page.once('dialog',dialog=>dialog.dismiss());
    await prepareQuote.click();
    assert.equal(await quoteEntry.getByLabel('Service description',{exact:true}).inputValue(),'Keep this unsaved entry');
    page.once('dialog',dialog=>dialog.accept());
    await prepareQuote.click();
    assert.equal(await quoteEntry.getByLabel('Service description',{exact:true}).inputValue(),'');
    assert.equal(await quoteEntry.getByLabel('Tax rate (%)',{exact:true}).evaluate(el=>el.checkValidity()),false);
    assert.deepEqual(mutations,[]);
    await job.getByText('Compare a completed job with this estimate',{exact:true}).click();
    for(const [key,value] of [['Actual revenue','200'],['Actual loaded labor','150'],['Actual materials','10'],['Other costs including overhead','0'],['Actual paid worker-hours','5']])
     await job.getByLabel(key).fill(value);
    await job.getByRole('button',{name:'Compare actual results'}).click();
    await job.getByText('-$40.00',{exact:true}).waitFor();
    await job.getByText('1 over',{exact:true}).waitFor();
    await fit(page,'Completed job comparison '+label);
    await job.getByLabel('Actual revenue').fill('210');
    assert.equal(await job.getByText('-$40.00',{exact:true}).count(),0);
    await job.getByLabel('Proposed customer price').fill('220');
    assert.equal(await job.getByLabel('Actual revenue').count(),0);
    assert.deepEqual(mutations,[]);
    await job.getByRole('button',{name:'Calculate estimate',exact:true}).click();
    await job.getByText('Compare a completed job with this estimate',{exact:true}).click();
    for(const [key,value] of [['Actual revenue','200'],['Actual loaded labor','150'],['Actual materials','10'],['Other costs including overhead','0'],['Actual paid worker-hours','5']])await job.getByLabel(key).fill(value);
    await job.getByRole('button',{name:'Compare actual results'}).click();
    await job.getByLabel('Completed job name (for saving)').fill('Fictional completed job');
    await job.getByRole('button',{name:'Save completed job',exact:true}).click();
    await job.getByText('Fictional completed job',{exact:true}).waitFor();
    assert.deepEqual(mutations.splice(0),['estimates']);
    assert.equal(docs.get('estimates').payload.completedJobs[0].actual.hours,5);
    assert.equal(docs.get('estimates').payload.completedJobs[0].input.price,220);
    assert.deepEqual(docs.get('estimates').payload.estimates,[]);
    await page.reload();
    await page.getByText('Cloud workspace selected.',{exact:true}).waitFor();
    await toggle.click();
    await job.getByText('Fictional completed job',{exact:true}).waitFor();
    await job.getByRole('heading',{name:'Recorded job performance'}).waitFor();
    await job.getByRole('heading',{name:'Scope per paid worker-hour'}).waitFor();
    const savedSearch=job.getByLabel('Search completed jobs',{exact:true});
    await savedSearch.fill('Not a saved job');
    await job.getByText('No matching completed jobs.',{exact:true}).waitFor();
    assert.equal(await job.getByText('Fictional completed job',{exact:true}).isVisible(),false);
    await job.getByRole('heading',{name:'Recorded job performance'}).waitFor();
    await savedSearch.fill('COMPLETED fictional');
    await job.getByText('1 of 1 completed jobs shown.',{exact:true}).waitFor();
    await job.getByText('Review saved comparison',{exact:true}).click();
    await job.getByText('$220.00 / $200.00',{exact:true}).waitFor();
    await job.getByText('$120.00 / $150.00',{exact:true}).waitFor();
    await savedSearch.fill('');
    await job.getByText('0.25 jobs',{exact:true}).waitFor();
    await job.getByText('0.2 jobs',{exact:true}).waitFor();
    await job.getByText('1 saved completed job(s). Based on entered amounts only, separate from financial reports and taxes.',{exact:true}).waitFor();
    assert.equal(await job.getByText('Recent saved jobs compared with prior saved jobs',{exact:true}).count(),0);
    const downloadButton=job.getByRole('button',{name:'Download completed jobs CSV',exact:true});
    const downloadPromise=page.waitForEvent('download');
    await downloadButton.click();
    const download=await downloadPromise;
    assert.equal(download.suggestedFilename(),'businesscheck-completed-jobs.csv');
    const csv=await readFile(await download.path(),'utf8');
    assert.match(csv,/Recorded margin \(%\)/);
    assert.match(csv,/"Fictional completed job"/);
    assert.match(csv,/"220","200","120","160","100","40","-60","4","5"/);
    await fit(page,'Saved job performance '+label);
    assert.deepEqual(mutations,[]);
    assert.equal(advisorPosts,0);
    await toggle.click();
   }
   await finder.fill('quotes');
   assert.ok(await page.getByRole('button',{name:'Go to Quotes & invoices',exact:true}).isVisible());
   await finder.fill('no matching fictional term');
   assert.ok(await page.getByText('No matching tools available in this workspace. Try another search.',{exact:true}).isVisible());
   await finder.fill('');
   assert.equal(await page.getByRole('link',{name:'support@businesscheckai.com',exact:true}).getAttribute('href'),'mailto:support@businesscheckai.com');
   await page.getByRole('button',{name:'Set up profile',exact:true}).click();
   await page.getByRole('textbox',{name:'Business display name'}).fill('Mobile fixture business');
   await page.getByRole('textbox',{name:'Industry (optional)'}).fill('Lawn care');
   await page.getByRole('textbox',{name:'Services offered (optional)'}).fill('Fictional mowing');
   await page.getByLabel('Business stage (optional)',{exact:true}).selectOption('team');
   await page.getByLabel('Biggest challenge (optional)',{exact:true}).selectOption('finances');
   await page.getByLabel('Desired outcome (optional)',{exact:true}).selectOption('jobs');
   await page.getByLabel('Approximate active customer count (optional)',{exact:true}).selectOption('11-50');
   await page.getByRole('button',{name:'Clear optional answers',exact:true}).click();
   assert.equal(await page.getByLabel('Desired outcome (optional)',{exact:true}).inputValue(),'');
   assert.equal(mutations.length,0);
   await page.getByLabel('Business stage (optional)',{exact:true}).selectOption('team');
   await page.getByLabel('Biggest challenge (optional)',{exact:true}).selectOption('finances');
   const websiteField=page.getByRole('textbox',{name:'Website (optional)',exact:true});
   for(const [value,valid] of [['example.test',false],['https://example.test',true],['',true]]){
    await websiteField.fill(value);
    assert.equal(await websiteField.evaluate(el=>el.checkValidity()),valid);
   }
   await fit(page,'Authenticated profile '+label);
   await page.getByRole('button',{name:'Save business profile'}).click();
   await page.getByText('Business profile saved.',{exact:true}).waitFor();
   assert.equal(docs.get('profile').payload.name,'Mobile fixture business');
   assert.equal(docs.get('profile').payload.website,'');
   assert.equal(docs.get('profile').payload.businessStage,'team');
   assert.equal(docs.get('profile').payload.biggestChallenge,'finances');
   assert.equal(docs.get('profile').payload.desiredOutcome,'');
   await page.getByText(/^Based on your saved optional answers: Record your first financial activity/).waitFor();
   await page.getByRole('button',{name:'Review profile',exact:true}).waitFor();
   const starter=page.getByRole('heading',{name:'Lawn care & landscaping starter tools',exact:true});
   await starter.waitFor();
   await starter.locator('..').getByText('Measure the service area and account for setup, travel, materials and crew hours.',{exact:true}).waitFor();
   await starter.locator('..').getByRole('button',{name:'Job Intelligence',exact:true}).click();
   await page.getByRole('heading',{name:'Lawn care & landscaping estimating starting point',exact:true}).waitFor();
   const estimator=page.getByRole('heading',{name:'Lawn care & landscaping estimating starting point',exact:true}).locator('../..');
   const laborBasis=estimator.getByLabel('Productivity basis'),rateInput=estimator.getByLabel('Basis units per worker-hour');
   await laborBasis.selectOption('fixed');await rateInput.fill('0.25');
   page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'Use square-foot labor basis',exact:true}).click();
   assert.equal(await laborBasis.inputValue(),'fixed');assert.equal(await rateInput.inputValue(),'0.25');
   page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Use square-foot labor basis',exact:true}).click();
   assert.equal(await laborBasis.inputValue(),'area');assert.equal(await rateInput.inputValue(),'');
   assert.deepEqual(mutations,['profile']);assert.equal(advisorPosts,0);
   await fit(page,'Service industry playbook '+label);
   await page.getByRole('button',{name:'Open customers',exact:true}).click();
   const customerForm=page.locator('form').filter({has:page.getByRole('button',{name:'Add customer',exact:true})});
   await customerForm.getByRole('textbox',{name:'Customer name',exact:true}).fill('Mobile fictional customer');
   await customerForm.getByRole('textbox',{name:'Service',exact:true}).fill('Fictional mowing');
   await customerForm.getByLabel('Next scheduled service',{exact:true}).fill('2000-01-01');
   await fit(page,'Authenticated customer form '+label);
   await customerForm.getByRole('button',{name:'Add customer',exact:true}).click();
   await page.getByText('Customer saved.',{exact:true}).waitFor();
   assert.equal(docs.get('customers').payload.records[0].name,'Mobile fictional customer');
   await page.getByText('1 past recorded next service dates; 0 today; 0 in the next seven days; 0 later; 0 missing; 0 invalid.',{exact:true}).waitFor();
   const serviceDateFilter=page.getByLabel('Filter by recorded next service date',{exact:true});
   await serviceDateFilter.selectOption('today');
   await page.getByText('No matching customers.',{exact:true}).waitFor();
   await serviceDateFilter.selectOption('past');
   await page.getByRole('button',{name:'Prepare customer quote',exact:true}).waitFor();
   await page.getByRole('button',{name:'Prepare service job',exact:true}).click();
   const serviceJobForm=page.locator('form').filter({has:page.getByRole('button',{name:'Schedule job',exact:true})});
   await serviceJobForm.getByLabel('Job title',{exact:true}).waitFor();
   assert.equal(await serviceJobForm.getByLabel('Job title',{exact:true}).inputValue(),'Fictional mowing');
   assert.equal(await serviceJobForm.getByLabel('Scheduled date',{exact:true}).inputValue(),'');
   assert.equal(await serviceJobForm.getByLabel('Job location',{exact:true}).inputValue(),'');
   assert.equal(await serviceJobForm.getByLabel('Employee instructions',{exact:true}).inputValue(),'');
   await serviceJobForm.getByLabel('Job title',{exact:true}).fill('');
   await serviceDateFilter.selectOption('');
   assert.deepEqual(mutations,['profile','customers']);
   // A malformed legacy or imported customer document must fail closed without replacing it.
   const validCustomerFixture=structuredClone(docs.get('customers'));
   const reloadCustomers=page.getByRole('button',{name:'Reload customer records',exact:true});
   for(const records of [[null],[{...validCustomerFixture.payload.records[0],communications:[null]}]]){
    docs.set('customers',{revision:validCustomerFixture.revision,payload:{records}});
    page.once('dialog',dialog=>dialog.accept());await reloadCustomers.click();
    await page.getByText('Unable to load customers. Existing records have not been changed; reload or contact support.',{exact:true}).waitFor();
    assert.equal(await customerForm.getByRole('button',{name:'Add customer',exact:true}).isEnabled(),false);
    assert.deepEqual(docs.get('customers').payload.records,records);
    assert.deepEqual(mutations,['profile','customers']);
   }
   docs.set('customers',validCustomerFixture);
   page.once('dialog',dialog=>dialog.accept());await reloadCustomers.click();
   await page.getByRole('button',{name:'Prepare customer quote',exact:true}).waitFor();
   assert.equal(await customerForm.getByRole('button',{name:'Add customer',exact:true}).isEnabled(),true);
   assert.deepEqual(mutations,['profile','customers']);
   // Core local follow-up drafting never requests a provider or mutates records.
   await page.getByRole('button',{name:'Draft follow-up',exact:true}).click();
   const localFollowup=page.getByRole('textbox',{name:'Follow-up draft',exact:true});
   await localFollowup.waitFor();
   assert.match(await localFollowup.inputValue(),/\[customer name\]/);
   assert.doesNotMatch(await localFollowup.inputValue(),/Mobile fictional customer|Fictional mowing/);
   await page.getByText(/^Local template — no AI provider used/).waitFor();
   await fit(page,'Local customer follow-up '+label);
   assert.equal(followupPosts,0);
   const localText=await localFollowup.inputValue();
   await page.getByRole('button',{name:'Customize follow-up with AI',exact:true}).click();
   await page.getByText('Customer AI is not enabled. Local template retained; no message sent.',{exact:true}).waitFor();
   assert.equal(followupPosts,1);
   assert.equal(await localFollowup.inputValue(),localText);
   await page.getByRole('button',{name:'Close draft',exact:true}).click();
   assert.equal(await localFollowup.count(),0);
   await page.getByRole('button',{name:'Draft inactive customer campaign',exact:true}).click();
   await page.getByText('No inactive customers found.',{exact:true}).waitFor();
   assert.equal(advisorPosts,0);
   assert.deepEqual(mutations,['profile','customers']);
   await page.getByRole('button',{name:'Open quotes',exact:true}).click();
   await page.getByText('Saved quotes',{exact:true}).click();
   await page.getByText('No saved quotes yet.',{exact:true}).waitFor();
   await page.getByText('Saved invoices',{exact:true}).click();
   await page.getByText('No saved invoices yet.',{exact:true}).waitFor();
   const quoteForm=page.locator('form').filter({has:page.getByRole('textbox',{name:'Service description',exact:true})});
   const customerId=docs.get('customers').payload.records[0].id;
   const crmQuote=page.getByRole('button',{name:'Prepare customer quote',exact:true});
   await crmQuote.click();
   await quoteForm.getByText('Saved customer selected. Review the service, price and tax before saving.',{exact:true}).waitFor();
   assert.equal(await quoteForm.getByLabel('Saved customer (optional)',{exact:true}).inputValue(),customerId);
   assert.equal(await quoteForm.getByRole('textbox',{name:'Customer name',exact:true}).inputValue(),'Mobile fictional customer');
   await quoteForm.getByLabel('Saved customer (optional)',{exact:true}).selectOption('');
   await quoteForm.getByRole('textbox',{name:'Customer name',exact:true}).fill('Unsaved manual customer');
   const cancelledCustomer=page.waitForEvent('dialog').then(async dialog=>{assert.match(dialog.message(),/Use the selected customer/);await dialog.dismiss();});
   await Promise.all([cancelledCustomer,crmQuote.click()]);
   await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(el=>el.textContent==='Prepare customer quote'&&!el.disabled));
   assert.equal(await quoteForm.getByRole('textbox',{name:'Customer name',exact:true}).inputValue(),'Unsaved manual customer');
   const confirmedCustomer=page.waitForEvent('dialog').then(async dialog=>{assert.match(dialog.message(),/Use the selected customer/);await dialog.accept();});
   await Promise.all([confirmedCustomer,crmQuote.click()]);
   await page.waitForFunction(()=>[...document.querySelectorAll('input')].some(el=>el.readOnly&&el.value==='Mobile fictional customer'));
   assert.equal(await quoteForm.getByLabel('Saved customer (optional)',{exact:true}).inputValue(),customerId);
   assert.deepEqual(mutations,['profile','customers']);
   assert.equal(await quoteForm.getByRole('textbox',{name:'Customer name',exact:true}).inputValue(),'Mobile fictional customer');
   await quoteForm.getByRole('textbox',{name:'Service description',exact:true}).fill('Fictional mowing');
   await quoteForm.getByRole('spinbutton',{name:'Quantity',exact:true}).fill('2');
   await quoteForm.getByRole('spinbutton',{name:'Unit price ($)',exact:true}).fill('45');
   await page.getByRole('button',{name:'Preview quote',exact:true}).click();
   await page.getByRole('heading',{name:'Total: $90.00',exact:true}).waitFor();
   await fit(page,'Authenticated quote preview '+label);
   await page.getByRole('button',{name:'Save current quote',exact:true}).click();
   await page.getByText('Quote saved.',{exact:true}).waitFor();
   assert.equal(docs.get('drafts').payload.quotes[0].total,9000);
   assert.equal(docs.get('drafts').payload.quotes[0].customerId,customerId);
   assert.equal(await page.getByText('No saved quotes yet.',{exact:true}).isVisible(),false);
   assert.ok(await page.getByText('No saved invoices yet.',{exact:true}).isVisible());
   const quoteSearch=page.getByRole('searchbox',{name:'Search saved quotes',exact:true});
   const quoteStatus=page.getByLabel('Filter quotes by status',{exact:true});
   const savedQuote=page.getByRole('button',{name:'View saved quote',exact:true});
   const recordedStatus=page.getByLabel('Recorded quote status',{exact:true});
   await recordedStatus.selectOption('sent');
   await quoteSearch.fill('  FICTIONAL mowing  ');
   await savedQuote.waitFor();
   await quoteSearch.fill('does not match');
   await page.getByText('No matching quotes. Try another search or status.',{exact:true}).waitFor();
   assert.equal(await savedQuote.isVisible(),false);
   await quoteSearch.fill('');
   await quoteStatus.selectOption('accepted');
   assert.equal(await savedQuote.isVisible(),false);
   await quoteStatus.selectOption('draft');
   await savedQuote.waitFor();
   assert.equal(await recordedStatus.inputValue(),'sent'); // search doesn't reconstruct editable controls
   assert.deepEqual(mutations,['profile','customers','drafts']); // filtering made no writes
   await recordedStatus.selectOption('accepted');
   await page.getByRole('button',{name:'Record status',exact:true}).click();
   await page.getByText('Quote status recorded manually.',{exact:true}).waitFor();
   assert.equal(await savedQuote.isVisible(),false); // the active draft filter still applies after save
   await quoteStatus.selectOption('accepted');
   await savedQuote.waitFor();
   await page.getByRole('button',{name:'Prepare quote follow-up',exact:true}).click();
   const followupDraft=page.getByLabel('Review and edit message',{exact:true});
   assert.match(await followupDraft.inputValue(),/Thank you for confirming quote Q-/);
   await followupDraft.fill('Fictional reviewed message');
   assert.equal(await followupDraft.inputValue(),'Fictional reviewed message');
   await page.getByRole('button',{name:'Close follow-up draft',exact:true}).click();
   assert.equal(await followupDraft.isVisible(),false);
   assert.deepEqual(mutations,['profile','customers','drafts','drafts']);
   assert.equal(advisorPosts,0);
   const prepareJob=page.getByRole('button',{name:'Prepare job from quote',exact:true});
   await prepareJob.click();
   await page.getByText(/Unsaved job draft\. Review the copied service title/).waitFor();
   assert.equal(await page.getByLabel('Job title',{exact:true}).inputValue(),'Fictional mowing');
   assert.equal(await page.getByLabel('Scheduled date',{exact:true}).inputValue(),'');
   assert.equal(await page.getByLabel('Job location',{exact:true}).inputValue(),'');
   assert.equal(await page.getByLabel('Employee instructions',{exact:true}).inputValue(),'');
   assert.equal(jobs.length,0);
   await page.getByLabel('Job title',{exact:true}).fill('Custom unsaved job');
   page.once('dialog',dialog=>dialog.dismiss());await prepareJob.click();
   assert.equal(await page.getByLabel('Job title',{exact:true}).inputValue(),'Custom unsaved job');
   page.once('dialog',dialog=>dialog.accept());await prepareJob.click();
   assert.equal(await page.getByLabel('Job title',{exact:true}).inputValue(),'Fictional mowing');
   assert.deepEqual(mutations,['profile','customers','drafts','drafts']);
   assert.equal(advisorPosts,0);
   await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
   await page.getByText('Invoice draft created. No payment requested or message sent.',{exact:true}).waitFor();
   assert.equal(docs.get('drafts').payload.invoices[0].customerId,customerId);
   assert.ok(await page.getByRole('button',{name:'Create invoice draft',exact:true}).isDisabled());
   assert.ok(await page.getByRole('button',{name:'Record status',exact:true}).isDisabled());
   const invoiceSearch=page.getByRole('searchbox',{name:'Search saved invoices',exact:true});
   const invoiceStatus=page.getByLabel('Filter invoices by status',{exact:true});
   const invoiceView=page.getByRole('button',{name:'View invoice',exact:true});
   await invoiceView.waitFor();
   await invoiceSearch.fill('not a match');
   await page.getByText('No matching invoices. Try another search or status.',{exact:true}).waitFor();
   assert.equal(await invoiceView.isVisible(),false);
   await invoiceSearch.fill('fictional mowing');
   await invoiceView.waitFor();
   await invoiceStatus.selectOption('issued');
   assert.equal(await invoiceView.isVisible(),false);
   await invoiceStatus.selectOption('draft');
   await invoiceView.waitFor();
   assert.equal(await page.getByText('Issued invoices: $0.00',{exact:true}).isVisible(),true);
   assert.deepEqual(mutations,['profile','customers','drafts','drafts','drafts']);
   await page.getByRole('button',{name:'Open local business briefing',exact:true}).click();
   await page.getByRole('button',{name:'Refresh business briefing',exact:true}).click();
   await page.getByText(/^0 accepted quotes without an invoice; 0 issued invoices with balances/).waitFor();
   await page.getByText(/^0 due and 0 upcoming within seven days, among 1 saved customer records/).waitFor();
   await page.getByText(/^1 saved completed-job snapshots: 0 recorded losses; 1 exceeded estimated paid hours/).waitFor();
   await page.getByRole('button',{name:'Review completed-job performance',exact:true}).click();
   await page.getByRole('heading',{name:'Recorded job performance',exact:true}).waitFor();
   assert.equal(advisorPosts,0);
   assert.deepEqual(mutations,['profile','customers','drafts','drafts','drafts']);
   await fit(page,'Local briefing '+label);
   // Existing manual payment flow, entirely intercepted: no provider or actual charge.
   await page.getByLabel('Invoice payment due date',{exact:true}).fill('2020-01-01');
   page.once('dialog',dialog=>dialog.accept());
   await page.getByRole('button',{name:'Record invoice as issued',exact:true}).click();
   await page.getByText('Invoice details saved. No message sent.',{exact:true}).waitFor();
   await invoiceStatus.selectOption('issued');
   const originalInvoice=structuredClone(docs.get('drafts').payload.invoices[0]);
   const voidButton=page.getByRole('button',{name:'Void unpaid invoice',exact:true});
   page.once('dialog',dialog=>dialog.dismiss());await voidButton.click();
   assert.deepEqual(docs.get('drafts').payload.invoices[0],originalInvoice);
   page.once('dialog',dialog=>dialog.accept());await voidButton.click();
   await page.getByText('Invoice voided. No money moved or message sent.',{exact:true}).waitFor();
   assert.equal(docs.get('drafts').payload.invoices[0].status,'void');
   await invoiceStatus.selectOption('void');
   await page.getByRole('button',{name:'View invoice',exact:true}).click();
   await page.getByText(/VOID — no payment due/).waitFor();
   assert.equal(await page.getByRole('button',{name:'Record payment',exact:true}).count(),0);
   assert.equal(await page.getByRole('button',{name:'Prepare invoice follow-up',exact:true}).count(),0);
   await page.getByRole('button',{name:'Refresh business briefing',exact:true}).click();
   await page.getByText(/^1 accepted quotes without an invoice; 0 issued invoices with balances/).waitFor();
   await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
   await page.getByText('Invoice draft created. No payment requested or message sent.',{exact:true}).waitFor();
   assert.equal(docs.get('drafts').payload.invoices.length,2);
   assert.ok(await page.getByRole('button',{name:'Create invoice draft',exact:true}).isDisabled());
   await invoiceStatus.selectOption('draft');
   await page.getByLabel('Invoice payment due date',{exact:true}).fill('2020-01-01');
   page.once('dialog',dialog=>dialog.accept());
   await page.getByRole('button',{name:'Record invoice as issued',exact:true}).click();
   await page.getByText('Invoice details saved. No message sent.',{exact:true}).waitFor();
   await invoiceStatus.selectOption('issued');
   await page.getByLabel('Payment amount in dollars',{exact:true}).fill('30');
   page.once('dialog',dialog=>dialog.accept());
   await page.getByRole('button',{name:'Record payment',exact:true}).click();
   await page.getByText('Payment recorded.',{exact:true}).waitFor();
   assert.equal(docs.get('drafts').payload.invoices[1].paidCents,3000);
   assert.equal(docs.get('drafts').payload.invoices[1].payments.length,1);
   await page.getByRole('button',{name:'Prepare invoice follow-up',exact:true}).click();
   assert.match(await followupDraft.inputValue(),/remaining balance of \$60\.00/);
   assert.equal(advisorPosts,0);
   const reportSection=page.locator('details').filter({has:page.getByText('Financial reports',{exact:true})}).first();
   await reportSection.locator('summary').first().click();
   await reportSection.getByRole('button',{name:'Refresh report',exact:true}).click();
   await reportSection.locator('dt').filter({hasText:'Recorded payments'}).locator('xpath=following-sibling::dd[1]').filter({hasText:'$30.00'}).waitFor();
   await reportSection.locator('dt').filter({hasText:'Outstanding invoices'}).locator('xpath=following-sibling::dd[1]').filter({hasText:'$60.00'}).waitFor();
   await page.getByRole('button',{name:'Refresh business briefing',exact:true}).click();
   await page.getByText(/^0 accepted quotes without an invoice; 1 issued invoices with balances, 1 past a recorded due date. Outstanding: \$60\.00/).waitFor();
   assert.equal(advisorPosts,0);

   // Confirm/cancel clerical correction without deleting the original manual payment.
   const originalPayment=structuredClone(docs.get('drafts').payload.invoices[1].payments[0]);
   await page.getByText('Payment history (1)',{exact:true}).click();
   const correct=page.getByRole('button',{name:'Correct mistaken payment',exact:true});
   page.once('dialog',dialog=>dialog.dismiss());
   await correct.click();
   assert.equal(docs.get('drafts').payload.invoices[1].paidCents,3000);
   page.once('dialog',dialog=>dialog.accept());
   await correct.click();
   await page.getByText('Mistaken payment corrected in the records. No money moved.',{exact:true}).waitFor();
   assert.equal(await followupDraft.isVisible(),false);
   assert.equal(await followupDraft.inputValue(),'');
   await page.getByRole('button',{name:'Prepare invoice follow-up',exact:true}).click();
   assert.match(await followupDraft.inputValue(),/remaining balance of \$90\.00/);
   await page.getByRole('button',{name:'Close follow-up draft',exact:true}).click();
   assert.deepEqual(docs.get('drafts').payload.invoices[1].payments,[originalPayment]);
   assert.equal(docs.get('drafts').payload.invoices[1].paymentCorrections[0].paymentId,originalPayment.id);
   assert.equal(docs.get('drafts').payload.invoices[1].paidCents,0);
   await page.getByText('Payment history (1)',{exact:true}).click();
   await page.getByText(/^Clerical correction: -\$30\.00/).waitFor();
   assert.equal(await correct.count(),0);
   await reportSection.getByRole('button',{name:'Refresh report',exact:true}).click();
   await reportSection.locator('dt').filter({hasText:'Recorded payments'}).locator('xpath=following-sibling::dd[1]').filter({hasText:'$0.00'}).waitFor();
   await reportSection.locator('dt').filter({hasText:'Outstanding invoices'}).locator('xpath=following-sibling::dd[1]').filter({hasText:'$90.00'}).waitFor();
   // A separate correct receipt leaves the original correction visible after reload.
   await page.getByLabel('Payment amount in dollars',{exact:true}).fill('30');
   page.once('dialog',dialog=>dialog.accept());
   await page.getByRole('button',{name:'Record payment',exact:true}).click();
   await page.getByText('Payment recorded.',{exact:true}).waitFor();
   assert.equal(docs.get('drafts').payload.invoices[1].paidCents,3000);
   assert.equal(docs.get('drafts').payload.invoices[1].payments.length,2);
   assert.equal(docs.get('drafts').payload.invoices[1].paymentCorrections.length,1);
   assert.equal(advisorPosts,0);
   await fit(page,'Authenticated quote and invoice filters '+label);
   await page.getByRole('button',{name:'Open jobs',exact:true}).click();
   const month=await page.getByLabel('Schedule month',{exact:true}).inputValue();
   const date=month+'-20';
   await page.getByLabel('Job title',{exact:true}).fill('Mobile fictional job');
   await page.getByLabel('Scheduled date',{exact:true}).fill(date);
   await page.getByLabel('Job location',{exact:true}).fill('Fictional site');
   await page.getByRole('button',{name:'Schedule job',exact:true}).click();
   await page.getByRole('heading',{name:'Mobile fictional job',exact:true}).waitFor();
   const secondDate=month+'-21';
   await page.getByLabel('Job title',{exact:true}).fill('Fictional exterior repair');
   await page.getByLabel('Scheduled date',{exact:true}).fill(secondDate);
   await page.getByLabel('Job location',{exact:true}).fill('Sample west site');
   await page.getByRole('button',{name:'Schedule job',exact:true}).click();
   const firstJob=page.getByRole('heading',{name:'Mobile fictional job',exact:true}),secondJob=page.getByRole('heading',{name:'Fictional exterior repair',exact:true});
   await secondJob.waitFor();
   await page.getByText('2 job(s) shown.',{exact:true}).waitFor();
   const jobSearch=page.getByRole('searchbox',{name:'Search jobs',exact:true}),statusFilter=page.getByLabel('Filter jobs by status',{exact:true});
   const dayButton=page.getByRole('button',{name:date+', 1 jobs',exact:true});
   await jobSearch.fill('  EXTERIOR   west  ');
   await secondJob.waitFor();
   assert.equal(await firstJob.isVisible(),false);
   await dayButton.waitFor(); // calendar counts remain the unfiltered schedule
   await dayButton.click();
   await page.getByText('No jobs match your search or status filter.',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Clear job filters',exact:true}).click();
   await firstJob.waitFor();
   assert.equal(await secondJob.isVisible(),false); // clear search does not clear the selected day
   await page.getByRole('button',{name:'Show entire month',exact:true}).click();
   await secondJob.waitFor();
   await statusFilter.selectOption('completed');
   await page.getByText('No jobs match your search or status filter.',{exact:true}).waitFor();
   assert.equal(await firstJob.isVisible(),false);
   await statusFilter.selectOption('scheduled');
   await page.getByText('2 job(s) shown.',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Clear job filters',exact:true}).click();
   assert.deepEqual(mutations,['profile','customers',...Array(10).fill('drafts'),'job','job']);
   await page.getByRole('button',{name:'Open local business briefing',exact:true}).click();
   await page.getByRole('button',{name:'Refresh business briefing',exact:true}).click();
   await page.getByText(/^2 active jobs in /).waitFor();
   await page.getByRole('button',{name:'Review upcoming work',exact:true}).click();
   await page.getByRole('heading',{name:'Job scheduling',exact:true}).waitFor();
   assert.deepEqual(mutations,['profile','customers',...Array(10).fill('drafts'),'job','job']);
   assert.equal(advisorPosts,0);
   await fit(page,'Authenticated calendar and job filters '+label);
   await page.reload();
   await page.getByText('Cloud workspace selected.',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Review profile',exact:true}).waitFor();
   assert.equal(await page.getByLabel('Business stage (optional)',{exact:true}).inputValue(),'team');
   assert.equal(await page.getByLabel('Biggest challenge (optional)',{exact:true}).inputValue(),'finances');
   assert.equal(await page.getByLabel('Desired outcome (optional)',{exact:true}).inputValue(),'');
   await page.getByText(/^Based on your saved optional answers: Record your first financial activity/).waitFor();
   await page.getByRole('button',{name:'Open customers',exact:true}).click();
   await page.getByText('Mobile fictional customer · active · Fictional mowing',{exact:false}).first().waitFor();
   await page.getByText('1 customer',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Open quotes',exact:true}).click();
   await page.getByText('Saved quotes',{exact:true}).click();
   await page.getByText(/^Q-[A-Z0-9-]+ · Mobile fictional customer · \$90\.00/).waitFor();
   await page.getByText('Saved invoices',{exact:true}).click();
   await page.getByText(/^INV-[A-Z0-9-]+ · Mobile fictional customer · \$90\.00 · issued/).waitFor();
   await page.getByText('Payment history (2)',{exact:true}).click();
   await page.getByText(/^Clerical correction: -\$30\.00/).waitFor();
   await page.getByRole('button',{name:'Open jobs',exact:true}).click();
   await page.getByRole('heading',{name:'Mobile fictional job',exact:true}).waitFor();
   await page.getByRole('heading',{name:'Fictional exterior repair',exact:true}).waitFor();
   assert.equal(await page.getByRole('searchbox',{name:'Search jobs',exact:true}).inputValue(),'');
   await fit(page,'Authenticated restored workspace '+label);
   await page.getByText('Workspace data & privacy',{exact:true}).click();
   await page.getByText('Data controls ready.',{exact:true}).waitFor();
   const confirmation=page.getByRole('textbox',{name:'Type REQUEST WORKSPACE DELETION',exact:true});
   const requestDeletion=page.getByRole('button',{name:'Submit deletion request',exact:true});
   assert.equal(await requestDeletion.isEnabled(),false);
   await confirmation.fill('REQUEST WORKSPACE DELETION');
   await requestDeletion.click();
   await page.getByText('Deletion request submitted for manual review. No data has been deleted.',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Cancel pending request',exact:true}).click();
   await page.getByText('Pending deletion request cancelled.',{exact:true}).waitFor();
   badPrivacyConfirmation=true;
   await confirmation.fill('REQUEST WORKSPACE DELETION');
   await requestDeletion.click();
   await page.getByText('Unable to verify the deletion request status. Reload this workspace before retrying.',{exact:true}).waitFor();
   assert.equal(await requestDeletion.isVisible(),false);
   assert.equal(await page.getByRole('button',{name:'Download JSON',exact:true}).isEnabled(),false);
   assert.deepEqual(privacyActions,['request_deletion','cancel_deletion','request_deletion']);
   await fit(page,'Authenticated privacy controls '+label);
   assert.deepEqual(mutations,['profile','customers',...Array(10).fill('drafts'),'job','job']);
   // Owner-only growth workspace: persisted goals and approvals, no provider calls.
   await page.getByRole('button',{name:'Open Health Dashboard',exact:true}).click();
   const gr=page.locator('.bc-growth-tool').filter({has:page.getByRole('button',{name:'Business Autopilot',exact:true})});
   await gr.getByRole('heading',{name:'Insufficient data',exact:true}).waitFor();
   await gr.getByRole('heading',{name:'AI Advisor',exact:true}).waitFor();
   await gr.getByRole('heading',{name:'Completed-job evidence (not scored)',exact:true}).waitFor();
   await gr.getByText(/1 saved completed-job snapshots\. 0 recorded a loss, 1 exceeded estimated paid hours/).waitFor();
   await gr.getByLabel('Advisor focus',{exact:true}).selectOption('operations');
   await gr.getByText(/Review completed-job profitability · 7 days/).waitFor();
   assert.equal(advisorPosts,0);
   await gr.getByLabel('Advisor focus',{exact:true}).selectOption('customers');
   await gr.getByRole('button',{name:'Prepare AI Advisor review',exact:true}).click();
   assert.equal(advisorPosts,0);
   await page.getByText(/Private Advisor draft: no conversation history/).waitFor();
   await page.getByRole('button',{name:'Ask AI',exact:true}).click();
   await page.getByText('Fictional mock Advisor response',{exact:true}).waitFor();
   assert.equal(advisorPosts,1);
   await page.getByRole('button',{name:'Return to general assistant',exact:true}).click();
   await gr.getByRole('button',{name:'Business Growth Roadmap',exact:true}).click();
   await gr.getByLabel('Monthly revenue target ($)',{exact:true}).fill('5000');
   await gr.getByLabel('Target date',{exact:true}).fill('2027-12-31');
   await gr.getByRole('button',{name:'Save growth goal',exact:true}).click();
   await gr.getByText('Growth goal saved.',{exact:true}).waitFor();
   await gr.getByRole('button',{name:'Business Autopilot',exact:true}).click();
   await gr.getByLabel('Enable open-tool monitoring',{exact:true}).check();
   await gr.getByText('Open-tool monitoring enabled.',{exact:true}).waitFor();
   await gr.getByRole('button',{name:'Approve & add to roadmap',exact:true}).first().click();
   await gr.getByText('Approved: internal roadmap task added. No external actions taken.',{exact:true}).waitFor();
   assert.equal(docs.get('growth').payload.tasks.length,1);
   assert.equal(docs.get('growth').payload.autopilot,true);
   assert.equal(docs.get('growth').payload.goal.revenueCents,500000);
   await gr.getByRole('heading',{name:'Owner approval center',exact:true}).waitFor();
   await gr.getByRole('button',{name:'Postpone 7 days',exact:true}).first().click();
   await gr.getByText('Recommendation postponed for seven days. No external actions taken.',{exact:true}).waitFor();
   assert.equal(docs.get('growth').payload.deferred.length,1);
   await gr.getByRole('button',{name:'Restore to approval queue',exact:true}).click();
   await gr.getByText('Recommendation restored to the approval queue.',{exact:true}).waitFor();
   assert.equal(docs.get('growth').payload.deferred.length,0);
   await gr.getByRole('button',{name:'Save today’s review',exact:true}).click();
   await gr.getByText('Review snapshot saved. No external actions taken.',{exact:true}).waitFor();
   assert.equal(docs.get('growth').payload.reviews.length,1);
   await page.getByRole('button',{name:'Open Website Builder',exact:true}).click();
   const wb=page.locator('.bc-growth-tool').filter({has:page.getByRole('button',{name:'Save website draft',exact:true})});
   await wb.getByText('Ready to edit. Save the draft when you want to keep your changes.',{exact:true}).waitFor();
   await wb.getByLabel('Main website headline',{exact:true}).fill('Fictional dependable service');
   await wb.getByLabel('About your business',{exact:true}).fill('Fictional service business for testing.');
   await wb.getByLabel('Services (one per line, up to eight)',{exact:true}).fill('Mowing\nSeasonal cleanup');
   await wb.getByLabel('Public business phone',{exact:true}).fill('202-555-0100');
   await wb.getByLabel('Website layout',{exact:true}).selectOption('local');
   await wb.getByRole('button',{name:'Save website draft',exact:true}).click();
   await wb.getByText('Website draft saved privately.',{exact:true}).waitFor();
   assert.equal(docs.get('website').payload.headline,'Fictional dependable service');assert.equal(docs.get('website').payload.layout,'local');
   assert.ok(await wb.getByRole('button',{name:'Download website HTML',exact:true}).isEnabled());
   await page.getByRole('button',{name:'Refresh saved progress',exact:true}).click();
   await page.getByText('7 of 7 saved milestones complete.',{exact:true}).waitFor();
   await fit(page,'Authenticated growth and website '+label);
   assert.deepEqual(mutations.slice(-7),['growth','growth','growth','growth','growth','growth','website']);
   const floating=page.getByRole('button',{name:'Open BusinessCheck AI assistant',exact:true});
   assert.equal(await floating.isVisible(),false);
   await page.getByLabel('Floating AI assistant',{exact:true}).check();
   await page.getByRole('button',{name:'Save workspace preferences',exact:true}).click();
   await floating.waitFor();
   assert.equal(docs.get('preferences').payload.floatingAI,true);
   const previousAdvisorPosts=advisorPosts;
   await floating.click();
   assert.equal(await page.getByRole('textbox',{name:'Question for BusinessCheck AI'}).evaluate(el=>el===document.activeElement),true);
   assert.equal(advisorPosts,previousAdvisorPosts);
   await fit(page,'Opt-in floating assistant '+label);
   await page.reload();
   await floating.waitFor();
   await page.getByLabel('Floating AI assistant',{exact:true}).uncheck();
   await page.getByRole('button',{name:'Save workspace preferences',exact:true}).click();
   await floating.waitFor({state:'hidden'});
   assert.equal(docs.get('preferences').payload.floatingAI,false);
   assert.equal(advisorPosts,previousAdvisorPosts);
   console.log('PASS: connected health, advisor, roadmap, Business Autopilot and website draft ownership workflow '+label);
   console.log('PASS: fictional authenticated owner '+label+' — profile, customers, quote, job, reload persistence and privacy response guards.');

  }finally{await context.close();}
 }
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}

