// Actual Chromium + four isolated Worker/SQLite nodes. Native browser only;
// no external network, provider requests, user data, or real invitations.
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,dirname,extname} from 'node:path';
import {readFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
const root=dirname(fileURLToPath(new URL('../package.json',import.meta.url))),tools=process.env.SVYAZ_BROWSER_TOOLS;
if(!tools)throw Error('Set SVYAZ_BROWSER_TOOLS to pinned local browser dependencies');
const require=createRequire(join(tools,'package.json')),{chromium}=require('playwright'),chromiumPackage=(await import(pathToFileURL(require.resolve('@sparticuz/chromium')).href)).default;
const out=process.env.SVYAZ_SCREENSHOTS;if(out)mkdirSync(out,{recursive:true});
const schema=readdirSync(join(root,'migrations')).filter(x=>x.endsWith('.sql')).sort().map(x=>readFileSync(join(root,'migrations',x),'utf8')).join('\n');
const marker='SVYAZ_GROUP_INVITE1:';
function makeNode(i){
 const local=new DatabaseSync(':memory:');local.exec('PRAGMA foreign_keys=ON');local.exec(schema);
 const db={prepare(q){const stmt=local.prepare(q);return{bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args),execute:()=>/^\s*SELECT\b/i.test(q)?{results:stmt.all(...args)}:stmt.run(...args)}}}},batch:async statements=>{local.exec('BEGIN IMMEDIATE');try{const r=statements.map(s=>s.execute());local.exec('COMMIT');return r;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const key=String(i+1).repeat(32),origin=['https://a.hostlab.workers.dev','https://b.hostlab.workers.dev','https://c.hostlab.workers.dev','https://d.hostlab.workers.dev'][i];
 return{origin,key,local,env:{OWNER_KEY:key,DB:db,SVYAZ_GROUPS_MVP:'1',ASSETS:{fetch:async()=>Response.json({version:'1.9.204'})}}};
}
const nodes=[0,1,2,3].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n])),[a,b,c,d]=nodes,oldFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),n=map.get(u.origin);if(!n)throw Error('external network disabled');return worker.fetch(new Request(url,opts),n.env);};
const call=async(n,path,body)=>{const response=await worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);assert.equal(response.status,200);return response.json();};
let browser,phase='setup',page;const requests=[],errors=[];
try{
 await call(a,'/api/profile',{name:'Лаборатория'});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   requests.push({path:u.pathname,method:req.method()});
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
  }
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
 });
 page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(a.origin+'/');await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 for(const language of ['ru','en']){
  if(language==='en'){await page.evaluate(()=>localStorage.setItem('svyaz-interface-language','en'));await page.reload();await page.locator('#app').waitFor({state:'visible',timeout:30000});}
  await page.evaluate(()=>{
   window.featurePermissionCalls=[];const fail=name=>()=>{window.featurePermissionCalls.push(name);throw Error('Unexpected feature permission/action')};
   if(navigator.mediaDevices){navigator.mediaDevices.getUserMedia=fail('getUserMedia');navigator.mediaDevices.getDisplayMedia=fail('getDisplayMedia');}
   navigator.share=fail('share');window.open=fail('open');window.RTCPeerConnection=fail('RTC');
  });
  const [screen,conference,status,settings]=language==='ru'?['Поделиться экраном','Видеоконференция','В разработке','Настройки']:['Share screen','Video conference','In development','Settings'];
  const dims=language==='ru'?[[320,700],[390,844],[844,390],[1440,900]]:[[390,844]];
  for(const [width,height] of dims){
   phase=language+' settings '+width+'x'+height;
   await page.setViewportSize({width,height});await page.locator('#settings').click();
   const settingsBody=page.locator('#modal-body');assert.equal(await settingsBody.evaluate(e=>getComputedStyle(e).display),'flex');
   assert.ok(await settingsBody.locator('.settings-group').evaluateAll(groups=>groups.every(g=>g.scrollHeight<=g.clientHeight+2)), 'all existing settings groups preserve natural height');
   for(const label of [screen,conference]){
    const row=page.locator('.settings-row').filter({has:page.locator('.settings-label',{hasText:label})});await row.scrollIntoViewIfNeeded();
    const box=await row.boundingBox();assert.ok(box&&box.height>=44&&box.x>=0&&box.x+box.width<=width);
    const expectedStatus=label===screen?(language==='ru'?'Тестируется':'In testing'):status;assert.equal(await row.locator('.settings-value').textContent(),expectedStatus);
    assert.ok(await row.locator('.settings-icon svg').first().isVisible());
    if(out&&language==='ru'&&label===screen)await page.screenshot({path:join(out,'feature-settings-'+width+'x'+height+'.png')});
    await row.click();assert.equal(await page.locator('#modal-title').textContent(),label);
    const body=page.locator('#modal-body');assert.equal(await body.locator('.capability-planned').textContent(),expectedStatus);
    assert.equal(await body.locator('button,input,form,a,video,audio').count(),0);
    assert.ok(await body.locator('p').count()>=2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(out&&language==='ru')await page.screenshot({path:join(out,(label===screen?'screen-status-':'conference-status-')+width+'x'+height+'.png')});
    await page.locator('#close').click();assert.equal(await page.locator('#modal-title').textContent(),settings);
   }
   const last=page.locator('.settings-logout');await last.scrollIntoViewIfNeeded();const lb=await last.boundingBox(),mb=await settingsBody.boundingBox();assert.ok(lb&&mb&&lb.y>=mb.y-1&&lb.y+lb.height<=mb.y+mb.height+1,'last original setting fully reachable');
   await page.locator('#close').click();await page.locator('#modal').waitFor({state:'hidden'});
  }
  assert.deepEqual(await page.evaluate(()=>window.featurePermissionCalls),[]);
 }
 assert.ok(!requests.some(r=>/(?:\/call(?:[/-]|$)|\/federation\/call|conference|screen-share)/i.test(r.path)&&r.method==='POST'));
 assert.deepEqual(errors,[]);
 console.log('PASS native Chromium: actual settings rows and status sheets, RU four viewport checks / EN, back navigation, no screen/camera/mic/share permission or RTC/open/signaling; 44px controls.');
} catch(e){console.error('FAIL phase',phase,e.message);process.exitCode=1;}finally{await browser?.close();globalThis.fetch=oldFetch;nodes.forEach(n=>n.local.close());}
