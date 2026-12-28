// Actual Chromium decline control + isolated Worker/SQLite pair.
// No ICE/camera/microphone: synthetic caller emits only a local fake SDP.
// This verifies signaling and consent, not an actual media connection.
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
function makeNode(i){
 const local=new DatabaseSync(':memory:');local.exec('PRAGMA foreign_keys=ON');local.exec(schema);
 const db={prepare(q){const stmt=local.prepare(q);return{bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args),execute:()=>/^\s*SELECT\b/i.test(q)?{results:stmt.all(...args)}:stmt.run(...args)}}}},batch:async statements=>{local.exec('BEGIN IMMEDIATE');try{const r=statements.map(s=>s.execute());local.exec('COMMIT');return r;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const key=String(i+1).repeat(32),origin=['https://a.hostlab.workers.dev','https://b.hostlab.workers.dev','https://c.hostlab.workers.dev','https://d.hostlab.workers.dev'][i];
 return{origin,key,local,env:{OWNER_KEY:key,DB:db,SVYAZ_GROUPS_MVP:'1',ASSETS:{fetch:async()=>Response.json({version:'1.9.204'})}}};
}
const nodes=[0,1].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n])),[a,b]=nodes,oldFetch=globalThis.fetch;
let dropFirst=false;const terminal=[];
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),n=map.get(u.origin);if(!n)throw Error('external network disabled');
 if(u.pathname==='/federation/call'&&JSON.parse(opts.body).kind==='hangup'){const data=JSON.parse(opts.body);terminal.push({callId:data.callId,mode:data.mode,id:data.id});if(dropFirst){dropFirst=false;throw Error('synthetic transient signal loss');}}
 return worker.fetch(new Request(url,opts),n.env);};
const call=async(n,path,body)=>{const response=await worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);assert.equal(response.status,200);return response.json();};

let browser;const errors=[];
try{
 await call(a,'/api/profile',{name:'Lab A',language:'ru'});await call(b,'/api/profile',{name:'Lab B',language:'ru'});
 const contact=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 for(const [mobile,deny] of [[true,0],[false,0],[true,401],[false,409],[false,429]]){
  let denialRequests=0;
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},locale:'ru-RU',serviceWorkers:'block',isMobile:mobile,hasTouch:mobile});
  await ctx.addInitScript(()=>{window.__captureAttempts=0;window.__rtcAttempts=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.__captureAttempts++;throw Error('must not capture');}});window.RTCPeerConnection=class{constructor(){window.__rtcAttempts++;throw Error('must not create connection');}};});
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==a.origin){await route.abort();return;}
   if(u.pathname.startsWith('/api/')){
    const headers=new Headers(req.headers()),raw=req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer();
    const denied=deny&&u.pathname==='/api/call-send'&&JSON.parse(raw).kind==='hangup';
    if(denied){
     denialRequests++;
     if(deny===401||deny===429)headers.set('authorization','Bearer synthetic-revoked-owner');
     if(deny===409)a.local.prepare('UPDATE contacts SET archived=1 WHERE id=?').run(contact);
     if(deny===429){headers.set('cf-connecting-ip','203.0.113.7');a.env.RATE_LIMIT_MVP_ENABLED='1';a.env.RATE_LIMIT_MVP_KEY='synthetic-test-rate-key'.repeat(2);a.env.LOGIN_FAILURE_RATE={async limit(){return {success:false};}};}
    }
    const request=new Request(u.href,{method:req.method(),headers,body:raw});if(denied&&deny===429)Object.defineProperty(request,'cf',{value:{colo:'TEST'}});
    const response=await worker.fetch(request,a.env);
    if(denied){assert.equal(response.status,deny);assert.deepEqual(Object.keys(await response.clone().json()),['error']);}

    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
   }
   const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
   await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(a.origin+'/');await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});
  const callId=(deny?deny.toString(16).padStart(32,'0'):(mobile?'1':'2').repeat(32));await call(b,'/api/call-send',{contact,callId,kind:'offer',mode:'video',sdp:'v=0\r\na=candidate:synthetic-not-real'});
  const dialog=page.locator('dialog.call-dialog');await dialog.waitFor({state:'visible',timeout:15000});
  assert.deepEqual(await page.evaluate(()=>[window.__captureAttempts,window.__rtcAttempts]),[0,0]);dropFirst=!deny;
  const started=Date.now(),decline=dialog.locator('.call-end');if(mobile)await decline.tap();else await decline.click();
  await dialog.waitFor({state:'detached',timeout:1000});assert.ok(Date.now()-started<1500,'dialog closed before retry');
  if(deny){
   await page.waitForTimeout(2200);assert.equal(denialRequests,1,'definite denial must not retry');assert.equal(terminal.filter(x=>x.callId===callId).length,0);
   assert.deepEqual(await page.evaluate(()=>[window.__captureAttempts,window.__rtcAttempts]),[0,0]);assert.equal((await call(b,'/api/call-events')).events.filter(e=>e.callId===callId)[0]?.kind,undefined);
   // Explicitly restore only the synthetic fixture; no production state.
   a.local.prepare('UPDATE contacts SET archived=0 WHERE id=?').run(contact);delete a.env.RATE_LIMIT_MVP_ENABLED;
   console.log('PASS actual Chromium decline definite generic HTTP',deny,'no retry/federation/media');await ctx.close();continue;
  }
  const deadline=Date.now()+10000;while(terminal.filter(x=>x.callId===callId).length<2&&Date.now()<deadline)await page.waitForTimeout(100);
  const matching=terminal.filter(x=>x.callId===callId);assert.equal(matching.length,2);assert.deepEqual(matching[0],matching[1]);assert.equal(matching[0].id,contact);assert.equal(matching[0].mode,'video');
  const signals=(await call(b,'/api/call-events')).events.filter(e=>e.callId===callId);assert.deepEqual(signals.map(e=>e.kind),['hangup']);
  assert.equal(b.local.prepare("SELECT count(*) n FROM call_event_markers WHERE contact=? AND call_id=? AND kind='hangup'").get(contact,callId).n,1);
  await call(b,'/api/call-ack',{contact,callId,kind:'hangup'});
  assert.deepEqual(await page.evaluate(()=>[window.__captureAttempts,window.__rtcAttempts]),[0,0]);
  await page.waitForTimeout(100);assert.equal(terminal.filter(x=>x.callId===callId).length,2);
  console.log('PASS actual Chromium decline',mobile?'390×844 touch':'1440×900 desktop','immediate close; first hangup loss; same retry delivered; no media, no ICE');
  await ctx.close();
 }
 assert.deepEqual(errors,[]);
}finally{await browser?.close();globalThis.fetch=oldFetch;for(const n of nodes)n.local.close();}
