// Actual Chromium stable direct-history scrolling, synthetic Worker/SQLite;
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
const nodes=[0,1].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n])),[a,b,c,d]=nodes,oldFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),n=map.get(u.origin);if(!n)throw Error('external network disabled');return worker.fetch(new Request(url,opts),n.env);};
const call=async(n,path,body)=>{const response=await worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);assert.equal(response.status,200);return response.json();};

const id=n=>n.toString(16).padStart(32,'0');let browser;const errors=[],mediaRequests=[];
try{
 await call(a,'/api/profile',{name:'Owner fixture'});await call(b,'/api/profile',{name:'Peer fixture'});
 const contact=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const add=a.local.prepare('INSERT INTO messages(contact,id,direction,body,created,delivered,read_at) VALUES(?,?,?,?,?,1,?)'),base=Date.now()-200000;
 for(let i=1;i<=100;i++)add.run(contact,id(i),'in','Synthetic history row '+i+' — '.repeat(2)+('detail '.repeat(i%5)),base+i*1000,base+i*1000);
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){if(u.pathname==='/api/media')mediaRequests.push(u.searchParams.get('id'));const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;}
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
 });
 await page.goto(a.origin+'/');await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible'});
 await page.locator('#contacts .contact-main').filter({hasText:'Peer fixture'}).first().click();
 const rows=page.locator('#messages .message-row'),area=page.locator('#messages'),row=n=>page.locator('#messages .message-row[data-message-id="'+id(n)+'"]');
 await row(100).waitFor();assert.equal(await rows.count(),60);
 const align=async n=>{await row(n).evaluate(r=>{const a=document.getElementById('messages');a.scrollTop+=r.getBoundingClientRect().top-a.getBoundingClientRect().top-50;});await page.waitForTimeout(100);};
 const capture=async n=>page.evaluate(mid=>{const a=document.getElementById('messages'),r=a.querySelector('[data-message-id="'+mid+'"]');window.__historyRows=new Map([...a.querySelectorAll('[data-message-id]')].map(x=>[x.dataset.messageId,x]));return {top:r.getBoundingClientRect().top-a.getBoundingClientRect().top,scroll:a.scrollTop};},id(n));
 const check=async(n,snapshot,min)=>{const result=await page.evaluate(mid=>{const a=document.getElementById('messages'),r=a.querySelector('[data-message-id="'+mid+'"]');return {top:r.getBoundingClientRect().top-a.getBoundingClientRect().top,same:r===window.__historyRows.get(mid),retained:[...a.querySelectorAll('[data-message-id]')].filter(x=>window.__historyRows.get(x.dataset.messageId)===x).length};},id(n));assert.equal(result.same,true);assert.ok(result.retained>=min);assert.ok(Math.abs(result.top-snapshot.top)<=2,JSON.stringify(result));return result.retained;};
 let next=101;
 // New messages while reading older: exact row DOM and offset preserved at all
 // three viewport sizes. Actual sync fetch path, not a fake DOM append.
 for(const [width,height] of [[390,844],[844,390],[1440,900]]){
  await page.setViewportSize({width,height});await page.waitForTimeout(500);await align(65);const before=await capture(65);assert.ok(before.scroll>0);
  const n=next++;await call(b,'/api/send',{contact,id:id(n),text:'Synthetic new incoming '+n});await row(n).waitFor();await check(65,before,58);
  if(out)await page.screenshot({path:join(out,'anchored-'+width+'x'+height+'.png')});
 }
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(500);
 // Explicit older-page button remains the user entry point. Capture the first
 // current row at top after actual manual scroll, then prepend the old page.
 await area.evaluate(e=>e.scrollTop=0);await page.waitForTimeout(100);
 const first=await rows.first().getAttribute('data-message-id'),firstN=parseInt(first,16),beforeOlder=await capture(firstN);
 await page.getByRole('button',{name:'Загрузить предыдущие',exact:true}).click();await row(1).waitFor();await check(firstN,beforeOlder,59);
 // Bottom followers still move to the newest item when a new message arrives.
 await area.evaluate(e=>e.scrollTop=e.scrollHeight);await page.waitForTimeout(100);const n=next++;await call(b,'/api/send',{contact,id:id(n),text:'Latest follower fixture'});await row(n).waitFor();assert.ok(await area.evaluate(e=>e.scrollHeight-e.clientHeight-e.scrollTop<=2));
 // Existing real bitmap is not detached/reloaded by a later text update.
 const raw=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU5kAAAAASUVORK5CYII=','base64'),digest=Buffer.from(await crypto.subtle.digest('SHA-256',raw)).toString('hex'),pic=next++;
 await call(b,'/api/media-start',{contact,id:id(pic),mime:'image/png',name:'fixture.png',size:raw.length,digest});const r=await worker.fetch(new Request(b.origin+'/api/media-part?'+new URLSearchParams({contact,id:id(pic),part:'0'}),{method:'POST',headers:{authorization:'Bearer '+b.key,'content-type':'application/octet-stream'},body:raw}),b.env);assert.equal(r.status,200);await call(b,'/api/media-finish',{contact,id:id(pic)});
 await row(pic).locator('.media-inline-image').waitFor();await page.waitForTimeout(300);await page.evaluate(mid=>{window.__photoNode=document.querySelector('[data-message-id="'+mid+'"] .media-inline-preview');},id(pic));const requests=mediaRequests.filter(m=>m===id(pic)).length;
 const after=next++;await call(b,'/api/send',{contact,id:id(after),text:'Incoming after photo'});await row(after).waitFor();
 assert.equal(await page.evaluate(mid=>window.__photoNode===document.querySelector('[data-message-id="'+mid+'"] .media-inline-preview'),id(pic)),true);assert.equal(mediaRequests.filter(m=>m===id(pic)).length,requests);
 // A real owner-local deletion from a second device invalidates history.
 // The app immediately clears stale rows, but the next surviving anchor
 // in the freshly fetched latest page should retain its viewport offset.
 await align(70);const removed=await page.evaluate(()=>{const a=document.getElementById('messages'),top=a.getBoundingClientRect().top,rows=[...a.querySelectorAll('[data-message-id]')],i=rows.findIndex(r=>r.getBoundingClientRect().bottom>top);return {id:rows[i].dataset.messageId,next:rows[i+1].dataset.messageId,offset:rows[i+1].getBoundingClientRect().top-top};});
 await call(a,'/api/message-local',{contact,id:removed.id,scope:'local',action:'delete',confirm:true});
 await page.locator('#messages [data-message-id="'+removed.id+'"]').waitFor({state:'detached'});
 await page.locator('#messages [data-message-id="'+removed.next+'"]').waitFor();await page.waitForTimeout(200);
 const afterDeletion=await page.evaluate(mid=>{const a=document.getElementById('messages'),r=a.querySelector('[data-message-id="'+mid+'"]');return r.getBoundingClientRect().top-a.getBoundingClientRect().top;},removed.next);
 assert.ok(Math.abs(afterDeletion-removed.offset)<=3,JSON.stringify({before:removed.offset,after:afterDeletion}));
 assert.deepEqual(errors,[]);console.log('PASS actual Chromium ordinary chat 100+ synthetic messages, three viewports, retained 58+ exact DOM rows and anchor ≤2 px on new incoming, older page prepends without jump, bottom follows, mounted photo remains same node with no duplicate download, actual local deletion reanchors surviving neighbor.');
}finally{await browser?.close();globalThis.fetch=oldFetch;for(const n of nodes)n.local.close();}
