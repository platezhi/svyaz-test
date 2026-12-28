// Actual two independent Chromium owner contexts, one isolated Worker/SQLite;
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
 return{origin,key,local,env:{OWNER_KEY:key,DB:db,SVYAZ_AI_CHANNELS:'1',ASSETS:{fetch:async()=>Response.json({version:'1.9.204'})}}};
}
const nodes=[0].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n])),[a,b,c,d]=nodes,oldFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),n=map.get(u.origin);if(!n)throw Error('external network disabled');return worker.fetch(new Request(url,opts),n.env);};
const call=async(n,path,body)=>{const response=await worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);assert.equal(response.status,200);return response.json();};

const id=n=>n.toString(16).padStart(32,'0'),channel=id(1),other=id(2),first=id(11),second=id(12),third=id(13);
const upload=(c,p,text)=>call(a,'/api/channels/post',{channel:c,id:p,text,consent:true}),list=async()=> (await call(a,'/api/channels/list')).channels;
let browser,inject=false,offline=false;const reads=[],errors=[];
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
try{
 await call(a,'/api/profile',{name:'Synthetic owner'});
 for(const [c,title] of [[channel,'Synthetic news'],[other,'Other channel']])await call(a,'/api/channels/create',{action:'create-channel',consent:true,id:c,title,topic:'Fixture',provider:'gpt'});
 await upload(channel,first,'Initial publication');await upload(other,id(21),'Independent publication');
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function make(device,viewport){
  const context=await browser.newContext({viewport,locale:'ru-RU',serviceWorkers:'block'}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const request=route.request(),u=new URL(request.url());if(u.origin!==a.origin){await route.abort();return;}
   if(u.pathname.startsWith('/api/')){
    if(u.pathname==='/api/channels/read'){const receipt=request.postDataJSON();reads.push({device,receipt});if(device==='mobile'&&offline){offline=false;await route.abort('failed');return;}}
    const response=await worker.fetch(new Request(u.href,{method:request.method(),headers:request.headers(),body:request.method()==='GET'||request.method()==='HEAD'?undefined:request.postDataBuffer()}),a.env);
    if(device==='mobile'&&inject&&u.pathname==='/api/channels/posts'&&u.searchParams.get('channel')===channel){inject=false;await upload(channel,second,'New unseen publication');}
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
   }
   const pathname=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(pathname)||!existsSync(join(root,'public',pathname))){await route.fulfill({status:404,body:'not found'});return;}
   await route.fulfill({status:200,contentType:mime[extname(pathname)]||'application/octet-stream',body:readFileSync(join(root,'public',pathname))});
  });
  await page.goto(a.origin+'/');await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible'});return page;
 }
 const mobile=await make('mobile',{width:390,height:844}),desktop=await make('desktop',{width:1440,height:900});
 const select=async p=>{await p.bringToFront();await p.locator('.home-chat-tab[data-category="channels"]').click();await p.locator('.channel-chat-row').filter({hasText:'Synthetic news'}).waitFor();};
 const row=p=>p.locator('.channel-chat-row').filter({hasText:'Synthetic news'});
 const badge=async(p,n)=>{await p.waitForFunction(({name,n})=>{const row=[...document.querySelectorAll('.channel-chat-row')].find(r=>r.textContent.includes(name));return !!row&&(n===0?!row.querySelector('.unread-badge'):row.querySelector('.unread-badge')?.textContent===String(n));},{name:'Synthetic news',n});};
 await select(mobile);await badge(mobile,1);await select(desktop);await badge(desktop,1);
 await mobile.bringToFront();inject=true;await row(mobile).locator('button').click();await mobile.locator('.channel-feed-history').getByText('Initial publication').waitFor();
 assert.equal(await mobile.locator('.channel-feed-history').getByText('New unseen publication').count(),0);
 await mobile.waitForTimeout(500);assert.ok(reads.some(r=>r.device==='mobile'&&r.receipt.post===first));assert.equal((await list()).find(c=>c.id===channel).unread,1);
 if(out)await mobile.screenshot({path:join(out,'mobile-first-snapshot.png')});
 await mobile.locator('#close').click();await select(mobile);await badge(mobile,1);
 await select(desktop);await badge(desktop,1);await row(desktop).locator('button').click();await desktop.locator('.channel-feed-history').getByText('New unseen publication').waitFor();
 await desktop.waitForTimeout(500);assert.ok(reads.some(r=>r.device==='desktop'&&r.receipt.post===second));assert.equal((await list()).find(c=>c.id===channel).unread,0);
 await desktop.locator('#close').click();await select(desktop);await badge(desktop,0);await select(mobile);await badge(mobile,0);
 assert.equal(await mobile.locator('.channel-chat-row').filter({hasText:'Other channel'}).locator('.unread-badge').textContent(),'1');
 if(out)await mobile.screenshot({path:join(out,'mobile-shared-read.png')});
 await upload(channel,third,'Offline receipt fixture');await select(mobile);await badge(mobile,1);
 offline=true;const start=reads.length;await row(mobile).locator('button').click();await mobile.locator('.channel-feed-history').getByText('Offline receipt fixture').waitFor();await mobile.waitForTimeout(500);
 assert.equal((await list()).find(c=>c.id===channel).unread,1);assert.equal(reads.length,start+1);
 await mobile.locator('#close').click();await select(mobile);await badge(mobile,0);assert.equal(reads.length,start+2);assert.deepEqual(reads[start].receipt,reads[start+1].receipt);
 assert.equal((await list()).find(c=>c.id===channel).unread,0);assert.deepEqual(errors,[]);
 console.log('PASS two independent Chromium contexts (390x844, 1440x900) share authoritative channel read cursor; newer unseen publication remains unread, other channel untouched, dropped read replays exact ID/seq.');
}finally{await browser?.close();globalThis.fetch=oldFetch;for(const n of nodes)n.local.close();}
