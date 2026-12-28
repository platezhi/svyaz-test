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
 await call(b,'/api/profile',{name:'Синтетический Б'});
 await call(c,'/api/profile',{name:'Синтетический В'});
 const connect=async n=>(await call(n,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id,ab=await connect(b),ac=await connect(c);
 const id=n=>n.toString(16).padStart(32,'0'),send=async(contact,callId,kind)=>call(a,'/api/call-send',{contact,callId,kind,mode:'audio',sdp:kind==='hangup'?'':'v=0\r\na=candidate:synthetic-not-real'});
 for(let i=1;i<=26;i++){const contact=i%3===0?ac:ab;await send(contact,id(i),'offer');await send(contact,id(i),'hangup');}
 await call(a,'/api/send',{contact:ab,id:id(501),text:'Synthetic ordinary history remains'});
 await call(a,'/api/call-usage',{contact:ab,callId:id(1),month:new Date().toISOString().slice(0,7),bytes:1234});
 const initial=(await call(a,'/api/call-history')).calls,remoteB=(await call(b,'/api/call-history')).calls,remoteC=(await call(c,'/api/call-history')).calls;assert.equal(initial.length,26);
 const messages=a.local.prepare('SELECT count(*) n FROM messages').get().n,usage=a.local.prepare('SELECT count(*) n FROM call_usage').get().n;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 const deletions=[];
 async function context(mobile){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},locale:'ru-RU',serviceWorkers:'block',isMobile:mobile,hasTouch:mobile});
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
   if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
    requests.push({path:u.pathname,method:req.method()});
    if(u.pathname==='/api/call-history-delete')deletions.push(req.postDataJSON());
    const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
   }
   const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
   await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
  });
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(a.origin+'/');await p.locator('#key').fill(a.key);await p.locator('#login-form button').click();await p.locator('#app').waitFor({state:'visible',timeout:30000});await p.locator('#nav-calls').click();await p.locator('.call-history-row').first().waitFor({timeout:30000});
  return {ctx,p};
 }
 const m=await context(true);page=m.p;
 const cdp=await m.ctx.newCDPSession(page);
 async function touch(x,y,dx,dy,cancel=false){
  const point=(a,b)=>[{x:a,y:b,id:1,radiusX:5,radiusY:5,force:1}];
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:point(x,y)});
  for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:point(x+dx*i/5,y+dy*i/5)});await page.waitForTimeout(20);}
  await cdp.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});await page.waitForTimeout(220);
 }
 const first=page.locator('.call-history-row').first(),remove=first.locator('.call-history-delete'),list=page.locator('#call-history-list');
 const revealed=async r=>r.locator('.call-history-delete').evaluate(e=>!e.hidden&&!e.disabled);
 assert.equal(await first.locator('.call-history-delete').evaluate(e=>e.hidden),true);assert.equal(await page.locator('#call-history-clear').count(),0);
 phase='short/cancel/vertical';
 let box=await first.boundingBox();await touch(box.x+box.width*.75,box.y+box.height/2,-24,0);assert.equal(await revealed(first),false);assert.equal(deletions.length,0);
 box=await first.boundingBox();await touch(box.x+box.width*.75,box.y+box.height/2,-100,0,true);assert.equal(await revealed(first),false);
 const center=await page.locator('.call-history-row').nth(7).boundingBox();await touch(center.x+center.width*.5,center.y+center.height/2,0,-170);
 assert.ok(await list.evaluate(e=>e.scrollTop>20),'vertical swipe scrolls the actual list');assert.equal(deletions.length,0);assert.equal(await page.locator('#modal').evaluate(e=>e.open),false);
 await page.waitForTimeout(650);await list.evaluate(e=>e.scrollTop=0);await page.waitForTimeout(250);
 phase='mobile swipe reveal, opposite and explicit red delete';
 box=await first.boundingBox();await touch(box.x+box.width*.75,box.y+box.height/2,-110,0);assert.equal(await revealed(first),true);assert.equal(deletions.length,0);assert.equal(await page.locator('#modal').evaluate(e=>e.open),false);
 await touch(box.x+box.width*.3,box.y+box.height/2,110,0);assert.equal(await revealed(first),false);assert.equal(deletions.length,0);
 box=await first.boundingBox();await touch(box.x+box.width*.75,box.y+box.height/2,-110,0);assert.equal(await revealed(first),true);
 const rb=await remove.boundingBox();assert.ok(rb.width>=44&&rb.height>=44&&rb.x>=0&&rb.x+rb.width<=390);
 if(out)await page.screenshot({path:join(out,'call-swipe-reveal-390x844.png')});
 await remove.tap();await page.waitForFunction(()=>document.querySelectorAll('.call-history-row').length===25);
 assert.deepEqual(deletions,[{contact:initial[0].contact,callId:initial[0].callId,created:initial[0].created,confirm:true}]);
 let remaining=(await call(a,'/api/call-history')).calls;assert.equal(remaining.length,25);assert.ok(!remaining.some(r=>r.contact===initial[0].contact&&r.callId===initial[0].callId));
 await m.ctx.close();
 phase='desktop visible actions, keyboard reveal and explicit delete';
 const d=await context(false);page=d.p;
 const desktopFirst=page.locator('.call-history-row').first(),action=desktopFirst.locator('.call-history-reveal'),main=desktopFirst.locator('.call-history-main'),red=desktopFirst.locator('.call-history-delete');
 let actionBox=await action.boundingBox();assert.ok(actionBox&&actionBox.width>=44&&actionBox.height>=44);
 await action.click();assert.equal(await revealed(desktopFirst),true);assert.equal(deletions.length,1);
 await action.press('Escape');assert.equal(await revealed(desktopFirst),false);
 await main.focus();await main.press('Delete');assert.equal(await revealed(desktopFirst),true);assert.equal(deletions.length,1);
 assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('call-history-delete')),true);
 await page.waitForTimeout(200);assert.ok(await red.evaluate(e=>{const b=e.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return hit===e||e.contains(hit);}), 'red action is actually unobscured');
 if(out)await page.screenshot({path:join(out,'call-swipe-reveal-1440x900.png')});
 await red.press('Enter');await page.waitForFunction(()=>document.querySelectorAll('.call-history-row').length===24);
 assert.deepEqual(deletions[1],{contact:remaining[0].contact,callId:remaining[0].callId,created:remaining[0].created,confirm:true});
 assert.deepEqual(await call(b,'/api/call-history'),{calls:remoteB});assert.deepEqual(await call(c,'/api/call-history'),{calls:remoteC});
 assert.equal(a.local.prepare('SELECT count(*) n FROM messages').get().n,messages);assert.equal(a.local.prepare('SELECT count(*) n FROM call_usage').get().n,usage);
 assert.ok(!requests.some(r=>r.path==='/api/call-history-clear'||r.path==='/api/call-send'||r.path.startsWith('/federation/call')));
 assert.deepEqual(errors,[]);
 console.log('PASS real Chromium CDP touch 390×844: short/cancel/vertical scroll/opposite/left swipe reveal only, red tap exact delete. Desktop 1440×900 explicit actions/Escape/Delete reveal/Enter exact local delete. Two remote histories, messages and traffic unchanged; no signaling or bulk call.');
} catch(e){console.error('FAIL phase',phase,e.message);process.exitCode=1;}finally{await browser?.close();globalThis.fetch=oldFetch;nodes.forEach(n=>n.local.close());}
