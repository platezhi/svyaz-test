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
 await call(a,'/api/profile',{name:'Владелец лаборатории'});
 await call(b,'/api/profile',{name:'Собеседник лаборатории'});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
  }
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
 });
 page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(a.origin+'/');
 const image=async l=>{await l.waitFor({state:'visible'});await l.evaluate(async e=>{await e.decode();});const p=await l.evaluate(e=>({nw:e.naturalWidth,nh:e.naturalHeight,url:e.getAttribute('src'),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}));assert.ok(p.nw>0&&p.nh>0&&Math.abs(p.w-p.h)<2,JSON.stringify(p));return p;};
 phase='login';
 for(const [width,height] of [[320,700],[390,844],[844,390],[768,1024],[1440,900]]){
  await page.setViewportSize({width,height});const p=await image(page.locator('#login .brand-logo-image'));assert.equal(p.nw,512);assert.equal(p.url,'/icon-512.png?v=brand2');
  const heading=await page.locator('#login h1').boundingBox();assert.ok(heading.width<=1&&heading.height<=1);
  const input=await page.locator('#key').boundingBox();assert.ok(input.height>=44&&input.x>=0&&input.x+input.width<=width);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));if(out)await page.screenshot({path:join(out,'brand-login-'+width+'x'+height+'.png')});
 }
 await page.emulateMedia({forcedColors:'active'});await image(page.locator('#login .brand-logo-image'));await page.emulateMedia({forcedColors:'none'});
 phase='owner header and empty chat';
 await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 for(const [width,height] of [[390,844],[844,390],[1440,900]]){
  await page.setViewportSize({width,height});const p=await image(page.locator('#profile-logo .brand-logo-image'));assert.equal(p.url,'/brand-mark-v2.svg');assert.ok(!(await page.locator('.brand-title-mark').isVisible()));assert.equal(await page.locator('.brand-title-word').textContent(),'Связь');if(out)await page.screenshot({path:join(out,'brand-home-'+width+'x'+height+'.png')});
 }
 await image(page.locator('.empty .brand-logo-image').first());
 phase='owner photo remains';
 const avatar=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=64;const t=c.getContext('2d');t.fillStyle='#a13478';t.fillRect(0,0,64,64);return c.toDataURL('image/jpeg');});
 await call(a,'/api/profile',{name:'Владелец лаборатории',avatar});await page.reload();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 const photo=await image(page.locator('#profile-logo .avatar-photo'));assert.equal(photo.url,avatar);assert.equal((await image(page.locator('.brand-title-mark'))).url,'/brand-mark-v2.svg');assert.equal(await page.locator('.brand-title-word').textContent(),'Связь');if(out)await page.screenshot({path:join(out,'brand-owner-avatar-1440x900.png')});
 phase='invitation landing';
 const invite=(await call(b,'/api/invite',{})).link,landing=await ctx.newPage();landing.on('pageerror',e=>errors.push(e.message));await landing.setViewportSize({width:390,height:844});await landing.goto(invite);
 await image(landing.locator('.onboard-hero .brand-logo-image'));if(out)await landing.screenshot({path:join(out,'brand-invite-390x844.png')});
 await landing.setViewportSize({width:844,height:390});await image(landing.locator('.onboard-hero .brand-logo-image'));assert.ok(await landing.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);
 console.log('PASS actual Chromium login 320/390/844 landscape/768/1440, forced colors, header 390/844/1440, empty chat, actual synthetic owner photo preserved, invitation landing; no external network');
} catch(e){console.error('FAIL phase',phase,e.message);process.exitCode=1;}finally{await browser?.close();globalThis.fetch=oldFetch;nodes.forEach(n=>n.local.close());}
