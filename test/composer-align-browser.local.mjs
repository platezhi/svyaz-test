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
 return{origin,key,local,env:{OWNER_KEY:key,DB:db,SVYAZ_GROUPS_MVP:'1',SVYAZ_GROUP_MEDIA:'1',ASSETS:{fetch:async()=>Response.json({version:'1.9.204'})}}};
}
const nodes=[0,1,2,3].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n])),[a,b,c,d]=nodes,oldFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),n=map.get(u.origin);if(!n)throw Error('external network disabled');return worker.fetch(new Request(url,opts),n.env);};
const call=async(n,path,body)=>{const response=await worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);assert.equal(response.status,200);return response.json();};
let browser,phase='setup',page;const requests=[],errors=[];
try{
 await call(a,'/api/profile',{name:'Лаборатория'});
 await call(b,'/api/profile',{name:'Синтетический контакт'});
 const ab=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 await call(a,'/api/send',{contact:ab,id:'a'.repeat(32),text:'Synthetic composer geometry only'});
 const group=(await call(a,'/api/groups/create',{title:'Синтетическая группа',consent:true,avatar:null})).group.id;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 const baseline=process.env.SVYAZ_COMPOSER_BASELINE==='1';
 async function context(mobile,theme){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},locale:'ru-RU',serviceWorkers:'block',isMobile:mobile,hasTouch:mobile});
  await ctx.addInitScript(theme=>{try{localStorage.setItem('svyaz-theme',theme);localStorage.setItem('svyaz-record-mode','audio');}catch{}window.composerPermissionCalls=[];if(navigator.mediaDevices){navigator.mediaDevices.getUserMedia=()=>{window.composerPermissionCalls.push('capture');throw Error('not permitted in layout test')};navigator.mediaDevices.getDisplayMedia=()=>{window.composerPermissionCalls.push('screen');throw Error('not permitted in layout test')};}},theme);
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
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(a.origin+'/');await p.locator('#key').fill(a.key);await p.locator('#login-form button').click();await p.locator('#app').waitFor({state:'visible',timeout:30000});assert.equal(await p.locator('html').getAttribute('data-theme'),theme);return {ctx,p};
 }
 async function measure(p,kind,theme,width,height,mode,active=false){
  const selectors=kind==='direct'?['#composer','#voice-record','#composer .send','#attach-media']:['.group-chat-compose','.group-record-button','.group-chat-send',null];
  await p.locator(selectors[1]).waitFor({state:'visible'});await p.locator(selectors[2]).waitFor({state:'visible'});
  const data=await p.evaluate(([compose,record,send,plus])=>{
   const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:r.width,h:r.height,x:r.left+r.width/2,y:r.top+r.height/2};};
   const detail=sel=>{const e=document.querySelector(sel),svg=e.querySelector('svg'),shape=svg.querySelector('g[filter]')||svg,c=shape.getBBox(),m=shape.getScreenCTM(),point=new DOMPoint(c.x+c.width/2,c.y+c.height/2).matrixTransform(m),style=getComputedStyle(e);return{button:box(e),svg:box(svg),glyph:{x:point.x,y:point.y},display:style.display,padding:style.padding,margin:style.margin,clip:style.backgroundClip,gap:getComputedStyle(e.parentElement).columnGap,mode:e.dataset.recordGlyph||null};};
   const c=box(document.querySelector(compose)),r=detail(record),s=detail(send),a=plus?detail(plus):null;return {compose:c,record:r,send:s,plus:a,gap:s.button.left-r.button.right,buttonDy:r.button.y-s.button.y,svgDy:r.svg.y-s.svg.y,glyphDy:r.glyph.y-s.glyph.y,recordDx:r.glyph.x-r.button.x,recordDy:r.glyph.y-r.button.y,sendDx:s.glyph.x-s.button.x,sendDy:s.glyph.y-s.button.y,plusInset:a?a.button.left-c.left:null,sendInset:c.right-s.button.right};
  },selectors);
  const rounded=Object.fromEntries(Object.entries(data).filter(([k,v])=>typeof v==='number').map(([k,v])=>[k,Math.round(v*100)/100]));
  console.log(JSON.stringify({kind,theme,width,height,mode,active,...rounded,recordDisplay:data.record.display,recordSvg:[data.record.svg.w,data.record.svg.h],sendSvg:[data.send.svg.w,data.send.svg.h],recordSize:[data.record.button.w,data.record.button.h],sendSize:[data.send.button.w,data.send.button.h],recordClip:data.record.clip}));
  assert.equal(data.record.mode,mode);
  if(!baseline){
   assert.ok(data.record.button.w>=44&&data.record.button.h>=44&&data.send.button.w>=44&&data.send.button.h>=44);
   assert.ok(data.gap>=1&&data.gap<=2.1,'right gap compact/nonoverlapping');
   for(const value of [data.buttonDy,data.svgDy,data.glyphDy,data.recordDx,data.recordDy,data.sendDx,data.sendDy])assert.ok(Math.abs(value)<=0.6,JSON.stringify(data));
   assert.equal(data.record.svg.w,data.send.svg.w);assert.equal(data.record.svg.h,data.send.svg.h);assert.equal(data.record.svg.w,20);assert.equal(data.record.clip,'content-box');assert.ok(Math.abs(data.sendInset-7)<0.6);if(kind==='direct')assert.ok(Math.abs(data.plusInset-7)<0.6);
  }
  if(out)await p.screenshot({path:join(out,kind+'-'+theme+'-'+width+'x'+height+'-'+mode+(active?'-active':'')+'.png')});
 }
 for(const theme of (baseline?['light']:['light','dark'])){
  for(const mobile of [true,false]){
   if(baseline&&!mobile)continue;
   const {ctx,p}=await context(mobile,theme);page=p;
   const dims=mobile?(baseline?[[390,844]]:[[320,700],[390,844],[844,390]]):[[1440,900]];
   phase='direct chat entry';await p.locator('#contacts .contact-main').filter({hasText:'Синтетический контакт'}).first().click();await p.locator('#voice-record').waitFor({state:'visible'});
   for(const [width,height] of dims){
    await p.setViewportSize({width,height});
    for(const mode of ['audio','video']){
     const button=p.locator('#voice-record');if(await button.getAttribute('data-record-glyph')!==mode)await button.press('Shift+Enter');
     phase='direct '+theme+' '+width+' '+mode;await measure(p,'direct',theme,width,height,mode);
     if(!baseline&&mode==='audio'){await p.locator('#message').fill('Synthetic draft\nSecond line');await measure(p,'direct',theme,width,height,mode,true);await p.locator('#message').fill('');}
    }
   }
   if(mobile)await p.setViewportSize({width:390,height:844});
   if(await p.locator('#back').isVisible())await p.locator('#back').click();
   phase='group chat entry';await p.getByText('Группы',{exact:true}).first().click();await p.locator('#contacts').getByText('Синтетическая группа',{exact:true}).click();await p.locator('.group-record-button').waitFor({state:'visible',timeout:30000});
   for(const [width,height] of dims){
    await p.setViewportSize({width,height});
    for(const mode of ['audio','video']){
     const button=p.locator('.group-record-button');if(await button.getAttribute('data-record-glyph')!==mode)await button.press('Shift+Enter');
     phase='group '+theme+' '+width+' '+mode;await measure(p,'group',theme,width,height,mode);
     if(!baseline&&mode==='audio'){await p.locator('.group-chat-field').fill('Synthetic draft\nSecond line');await measure(p,'group',theme,width,height,mode,true);await p.locator('.group-chat-field').fill('');}
    }
   }
   assert.deepEqual(await p.evaluate(()=>window.composerPermissionCalls),[]);
   await ctx.close();
  }
 }
 assert.deepEqual(errors,[]);
 console.log(baseline?'BASELINE measured before changes':'PASS actual composer geometry across RU voice/video, light/dark, mobile/desktop; no recording permissions');
} catch(e){console.error('FAIL phase',phase,e.message);process.exitCode=1;}finally{await browser?.close();globalThis.fetch=oldFetch;nodes.forEach(n=>n.local.close());}
