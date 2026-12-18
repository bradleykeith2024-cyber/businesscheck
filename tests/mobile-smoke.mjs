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
try{
 browser=await chromium.launch({headless:true});
 for(const viewport of [{width:360,height:800},{width:390,height:844},{width:844,height:390}]){
  const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  try{
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage();
   const label=viewport.width+'x'+viewport.height;
   await page.goto(origin+'/welcome.html');
   await page.getByRole('heading',{name:'Run your business with more clarity and less busywork.'}).waitFor();
   assert.ok(await page.getByText(/Early development preview/).isVisible());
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
  }finally{await context.close();}
 }
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
