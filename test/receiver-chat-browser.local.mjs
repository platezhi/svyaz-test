// Actual Chromium + four isolated Worker/SQLite nodes. Native browser only;
// no external network, provider requests, user data, or real invitations.
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,dirname,extname} from 'node:path';
import {readFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac} from 'node:crypto';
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
 return{origin,key,local,env:{OWNER_KEY:key,DB:db,SVYAZ_GROUPS_MVP:'1',ENABLE_API_RECEIVER:'1',ASSETS:{fetch:async()=>Response.json({version:'1.9.204'})}}};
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
 let created=null;const receipts=[];
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   requests.push({path:u.pathname,method:req.method()});
   if(u.pathname==='/api/receiver/mark-read')receipts.push(req.postDataJSON());
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   if(u.pathname==='/api/receiver/create'&&response.status===201)created=await response.clone().json();
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
  }
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
 });
 const count=async id=>(await call(a,'/api/receiver/sources')).sources.find(x=>x.id===id).unreadCount;
 const make=async (name,deliveryMode='quiet')=>{const r=await worker.fetch(new Request(a.origin+'/api/receiver/create',{method:'POST',headers:{authorization:'Bearer '+a.key,'content-type':'application/json'},body:JSON.stringify({name,allowedKind:'both',blockedTerms:[],deliveryMode})}),a.env);assert.equal(r.status,201);return r.json();};
 const eid=i=>i.toString(16).padStart(32,'0');
 async function ingest(src,i){
  const raw=JSON.stringify({v:1,kind:'notification',title:'Fixture '+i,text:'Синтетическое событие '+i+' — '.repeat(5)}),time=String(Math.floor(Date.now()/1000)),id=eid(i),digest=createHash('sha256').update(raw).digest('hex'),signature=createHmac('sha256',Buffer.from(src.secret,'hex')).update(['svyaz-api-receiver-v1','POST',a.origin,src.path,time,id,digest].join('\n')).digest('hex');
  const r=await worker.fetch(new Request(a.origin+src.path,{method:'POST',headers:{'content-type':'application/json','X-Svyaz-Time':time,'X-Svyaz-Event':id,'X-Svyaz-Signature':signature},body:raw}),a.env);assert.equal(r.status,202);
 }
 page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(a.origin+'/');await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 phase='direct settings create';
 await page.locator('#settings').click();
 await page.getByRole('button',{name:'Добавить источник',exact:true}).click();assert.equal(await page.locator('#modal-title').textContent(),'Новый источник API');
 assert.equal(await page.locator('#modal details').evaluate(e=>e.open),false);
 await page.getByRole('textbox',{name:'Название источника'}).fill('Камера синтетика');
 await page.getByRole('button',{name:'Создать источник',exact:true}).click();
 const secret=page.getByLabel('Ключ подписи источника',{exact:true});await secret.waitFor();assert.equal(await secret.getAttribute('type'),'password');assert.ok(created);
 const first=created;
 await page.getByRole('button',{name:'Готово',exact:true}).click();await page.locator('.receiver-chat-screen').waitFor();await page.locator('.receiver-chat-history').getByText('Нет событий в этой ленте',{exact:true}).waitFor();
 assert.ok(await page.locator('.receiver-source-row').filter({hasText:'Камера синтетика'}).count()===1);
 assert.equal(await page.locator('.receiver-chat-screen').locator('input,textarea,form,[data-provider]').count(),0);
 assert.equal(await page.locator('#modal input[type=password]').count(),0);
 if(out)await page.screenshot({path:join(out,'source-empty-390.png')});
 await page.locator('#close').click();
 assert.equal(await page.locator('.receiver-chat-screen').count(),0);
 phase='duplicate source and 101 signed events';
 const second=await make('Камера синтетика');
 for(let i=1;i<=51;i++)await ingest(first,i);
 a.local.prepare('UPDATE receiver_events SET received_at=? WHERE source_id=?').run(Date.now()-2*3600000,first.id);
 for(let i=52;i<=101;i++)await ingest(first,i);
 await ingest(second,1);assert.equal(await count(first.id),101);assert.equal(await count(second.id),1);
 await page.reload();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 const row=page.locator('.receiver-source-row').filter({hasText:first.id.slice(-6)});await row.waitFor();assert.equal(await row.locator('.receiver-unread').textContent(),'101');
 const other=page.locator('.receiver-source-row').filter({hasText:second.id.slice(-6)});assert.equal(await other.locator('.receiver-unread').textContent(),'1');
 if(out)await page.screenshot({path:join(out,'source-duplicate-390.png')});
 await row.locator('button').click();const screen=page.locator('.receiver-chat-screen'),history=screen.locator('.receiver-chat-history');await history.locator('article').first().waitFor();
 assert.equal(await history.locator('article').count(),100);
 await page.waitForFunction(()=>document.querySelectorAll('.receiver-chat-event:not(.receiver-event-unread)').length>0);
 assert.ok(await count(first.id)>1&&await count(first.id)<101);assert.equal(await count(second.id),1);
 assert.ok(receipts.length&&receipts.every(r=>r.id===first.id&&r.eventIds.length<=80));
 assert.ok(receipts.every(r=>!r.eventIds.includes(eid(51))));
 for(const [width,height] of [[390,844],[844,390],[1440,900]]){
  await page.setViewportSize({width,height});const box=await screen.boundingBox();assert.ok(box&&box.width<=width&&box.height<=height);
  assert.equal(await screen.locator('input,textarea,form,[data-provider]').count(),0);assert.ok(await page.locator('#receiver-chat-title').isVisible());assert.match(await page.locator('#receiver-chat-title').textContent(),/Камера синтетика/);
  if(out)await page.screenshot({path:join(out,'source-chat-'+width+'x'+height+'.png')});
 }
 phase='older unread only after actually visible';
 await page.setViewportSize({width:390,height:844});
 await history.evaluate(e=>e.scrollTop=0);
 await history.getByRole('button',{name:'Загрузить предыдущие'}).click();
 await page.waitForFunction(()=>document.querySelectorAll('.receiver-chat-event').length===101);
 await history.evaluate(e=>e.scrollTop=0);
 await page.waitForFunction(id=>!document.querySelector('[data-receiver-event-id="'+id+'"]').classList.contains('receiver-event-unread'),eid(51));
 assert.ok(receipts.some(r=>r.eventIds.includes(eid(51))));assert.equal(await count(second.id),1);
 phase='source settings and back';
 await page.getByRole('button',{name:'Настройки источника',exact:true}).click();
 assert.equal(await page.locator('#modal-title').textContent(),'Настройки источника');
 assert.equal(await page.getByRole('textbox',{name:'Название источника'}).inputValue(),'Камера синтетика');
 await page.locator('#close').click();await page.locator('.receiver-chat-screen').waitFor();
 await page.locator('#close').click();await page.locator('#nav-contacts').click();
 assert.equal(await page.locator('.receiver-source-row').count(),0);
 phase='silent source unread presentation';
 const muted=await make('Muted fixture','muted'),digest=await make('Digest fixture','digest');await ingest(muted,1);await ingest(digest,1);
 const audible=await count(first.id)+await count(second.id);
 await page.reload();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 const mutedRow=page.locator('.receiver-source-row').filter({hasText:'Muted fixture'}),digestRow=page.locator('.receiver-source-row').filter({hasText:'Digest fixture'});
 await mutedRow.waitFor();await digestRow.waitFor();
 const red=page.locator('#home-chat-filters [data-filter="unread"]'),green=page.locator('#home-chat-filters [data-filter="all"]');
 assert.equal(Number((await red.getAttribute('aria-label')).match(/\d+/)[0]),audible);
 assert.equal(await mutedRow.locator('.receiver-unread').count(),0);assert.equal(await digestRow.locator('.receiver-unread').count(),0);
 await red.click();assert.equal(Number((await red.getAttribute('aria-label')).match(/\d+/)[0]),audible+2);
 assert.equal(await mutedRow.locator('.receiver-unread').textContent(),'1');assert.equal(await digestRow.locator('.receiver-unread').textContent(),'1');
 assert.equal(await count(muted.id),1);assert.equal(await count(digest.id),1);
 if(out)await page.screenshot({path:join(out,'source-silent-explicit-unread-390.png')});
 await green.click();assert.equal(await mutedRow.locator('.receiver-unread').count(),0);assert.equal(await digestRow.locator('.receiver-unread').count(),0);
 phase='gate withdrawal';
 await row.locator('button').click();await history.locator('article').first().waitFor();
 a.env.ENABLE_API_RECEIVER='0';
 await page.getByRole('button',{name:'Обновить',exact:true}).click();await page.locator('#modal').waitFor({state:'hidden'});
 assert.equal(await page.locator('.receiver-source-row').count(),0);
 await page.locator('#settings').click();assert.equal(await page.getByRole('button',{name:'Добавить источник',exact:true}).count(),0);
 assert.ok(!requests.some(x=>x.path.includes('ai-dialogs/ask')||x.path.includes('/api/send')||x.path.includes('/api/call')));
 assert.deepEqual(errors,[]);
 console.log('PASS actual Chromium Settings→Add source→masked one-time key→empty chat; duplicate names exact IDs; 101 signed events and independent source; ≤80 visible-only receipts and older page; 390×844,844×390,1440×900; settings/back, muted/digest suppression and explicit unread view, gate withdrawal; no peer contact, send/call/AI.');
} catch(e){console.error('FAIL phase',phase,e.message);process.exitCode=1;}finally{await browser?.close();globalThis.fetch=oldFetch;nodes.forEach(n=>n.local.close());}
