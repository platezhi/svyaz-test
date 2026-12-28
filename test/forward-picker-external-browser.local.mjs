// Actual browser + in-memory isolated Worker/D1 federation. No public network.
// Run with SVYAZ_BROWSER_TOOLS=/path/to/pinned/playwright-and-chromium node test/forward-browser.local.mjs.
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {join,dirname,extname} from 'node:path';
import {readFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
const root=dirname(fileURLToPath(new URL('../package.json',import.meta.url)));
const tools=process.env.SVYAZ_BROWSER_TOOLS;
if(!tools)throw Error('Set SVYAZ_BROWSER_TOOLS to isolated pinned browser dependencies directory');
const require=createRequire(join(tools,'package.json')), {chromium}=require('playwright');
const chromiumPackage=(await import(pathToFileURL(require.resolve('@sparticuz/chromium')).href)).default;
const out=process.env.SVYAZ_SCREENSHOTS;
if(out)mkdirSync(out,{recursive:true});
const schema=readdirSync(join(root,'migrations')).filter(x=>x.endsWith('.sql')).sort().map(x=>readFileSync(join(root,'migrations',x),'utf8')).join('\n');
const syntheticOrigin=i=>['https://one.alpha.workers.dev','https://two.beta.workers.dev','https://three.gamma.workers.dev','https://four.delta.workers.dev'][i];
function makeNode(i){
 const local=new DatabaseSync(':memory:');local.exec(schema);
 const db={prepare(q){const stmt=local.prepare(q);return{bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args)}}}},batch:async statements=>Promise.all(statements.map(s=>s.run()))};
 const key=String(i+1).repeat(32);
 return{origin:syntheticOrigin(i),key,local,env:{OWNER_KEY:key,DB:db,ASSETS:{fetch:async()=>Response.json({version:'1.9.204'})}}}
}
const nodes=[0,1,2,3].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n]));
const [a,b,c,d]=nodes;
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),node=map.get(u.origin);if(!node)throw Error('external network disabled in synthetic fixture');return worker.fetch(new Request(url,opts),node.env)};
const call=async(n,path,data)=>{const res=await worker.fetch(new Request(n.origin+path,{method:data===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),n.env);assert.equal(res.status,200);return res.json()};

const raw=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU5kAAAAASUVORK5CYII=','base64'),digest=Buffer.from(await crypto.subtle.digest('SHA-256',raw)).toString('hex');
const sourceText='Мда — синтетическое сообщение',oldText='Старая переписка, которую нельзя раздваивать',photo='fixture.png';
const alias='0'.repeat(31)+'1',mediaId='a'.repeat(32),sourceId='b'.repeat(32),historyId='c'.repeat(32);
let browser,page,phase='setup';const sendRequests=[],errors=[];
try{
 for(const [n,name] of [[a,'Владелец'],[b,'Источник'],[c,'ink5054'],[d,'ink5054']])await call(n,'/api/profile',{name});
 const s=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const t=(await call(c,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const sourceAlias='0'.repeat(31)+'2';
 for(const [n,peer,name] of [[a,b,'Источник'],[b,a,'Владелец']])n.local.prepare('INSERT INTO contacts(id,secret,peer,name,created) VALUES(?,?,?,?,?)').run(sourceAlias,'d'.repeat(64),peer.origin,name,Date.now());

 const u=(await call(d,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 // Simulate a legacy accepted duplicate pair with exact shared secret on
 // both endpoints; current invitation code cannot create this duplicate.
 for(const [n,peer,name] of [[a,c,'ink5054'],[c,a,'Владелец']])n.local.prepare('INSERT INTO contacts(id,secret,peer,name,created) VALUES(?,?,?,?,?)').run(alias,'e'.repeat(64),peer.origin,name,Date.now());
 await call(c,'/api/send',{contact:t,id:historyId,text:oldText});
 await call(b,'/api/send',{contact:s,id:sourceId,text:sourceText});
 await call(b,'/api/media-start',{contact:s,id:mediaId,mime:'image/png',name:photo,size:raw.length,digest});
 const uploaded=await worker.fetch(new Request(b.origin+'/api/media-part?'+new URLSearchParams({contact:s,id:mediaId,part:'0'}),{method:'POST',headers:{authorization:'Bearer '+b.key,'content-type':'application/octet-stream'},body:raw}),b.env);assert.equal(uploaded.status,200);
 await call(b,'/api/media-finish',{contact:s,id:mediaId});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});page=await context.newPage();
 await page.addInitScript(()=>{globalThis.__externalCalls=[];globalThis.__copyCalls=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>globalThis.__copyCalls.push(text)},configurable:true});Object.defineProperty(navigator,'canShare',{value:data=>typeof data.text==='string'||Array.isArray(data.files),configurable:true});Object.defineProperty(navigator,'share',{value:async data=>globalThis.__externalCalls.push(data.files?{files:await Promise.all(data.files.map(async f=>({name:f.name,type:f.type,size:f.size,bytes:[...new Uint8Array(await f.arrayBuffer())]})))}:{text:data.text}),configurable:true});});
 page.on('pageerror',e=>errors.push(e.message));const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   if(['/api/send','/api/media-forward'].includes(u.pathname)&&req.method()==='POST')sendRequests.push({path:u.pathname,body:req.postDataJSON()});
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
  }
  const pathname=u.pathname==='/'?'index.html':u.pathname.slice(1);
  if(!/^[A-Za-z0-9._-]+$/.test(pathname)||!existsSync(join(root,'public',pathname))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(pathname)]||'application/octet-stream',body:readFileSync(join(root,'public',pathname))});
 });
 await page.goto(a.origin+'/');await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 const chat=id=>page.locator('#contacts [data-home-chat-selection="direct:'+id+'"]');
 async function openChat(id){if(!await page.locator('#contacts').isVisible())await page.locator('#back').click();await chat(id).locator('button').click();}
 async function openPicker(id,isMedia=false){await openChat(s);const bubble=page.locator('.message-row[data-message-id="'+id+'"] .bubble');await bubble.waitFor();if(isMedia)await bubble.locator('small').last().click({button:'right'});else await bubble.click({button:'right'});await page.locator('.direct-message-actions').getByRole('menuitem',{name:'Переслать',exact:true}).click();await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('ink5054');}
 const selected=()=>page.getByRole('button',{name:'ink5054 · '+c.origin+' · '+t.slice(-8),exact:true});
 const blocked=()=>page.getByRole('button',{name:'ink5054 · '+c.origin+' · '+alias.slice(-8),exact:true});
 const distinct=()=>page.getByRole('button',{name:'ink5054 · '+d.origin,exact:true});
 phase='external text and selected circle geometry';
 await openPicker(sourceId);assert.ok(await selected().isEnabled());
 const share=()=>page.locator('.forward-external-actions').getByRole('button',{name:'Поделиться…',exact:true});
 const copy=()=>page.locator('.forward-external-actions').getByRole('button',{name:'Копировать',exact:true});
 assert.ok(await share().isVisible());await selected().click();
 let samples=0;
 for(const theme of ['light','dark'])for(const [width,height] of [[320,568],[390,844],[844,390],[1440,900]]){
  await page.setViewportSize({width,height});await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
  const geometry=await selected().locator('.forward-recipient-circle').evaluate(circle=>{const shape=circle.querySelector('svg path'),b=shape.getBBox(),pt=new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(shape.getScreenCTM()),r=circle.getBoundingClientRect(),row=circle.parentElement.getBoundingClientRect();return {dx:pt.x-r.x-r.width/2,dy:pt.y-r.y-r.height/2,w:r.width,h:r.height,rowH:row.height,color:getComputedStyle(shape).stroke,fill:getComputedStyle(circle).backgroundColor};});
  assert.ok(Math.abs(geometry.dx)<.25&&Math.abs(geometry.dy)<.25,JSON.stringify(geometry));assert.equal(geometry.w,22);assert.equal(geometry.h,22);assert.ok(geometry.rowH>=44);assert.equal(geometry.color,theme==='dark'?'rgb(34, 34, 37)':'rgb(255, 255, 255)');
  samples++;if(out)await page.screenshot({path:join(out,'forward-picker-'+theme+'-'+width+'x'+height+'.png')});
 }
 console.log('PASS centered registry SVG geometry '+samples+' viewport/theme samples; circle 22×22, row >=44px');
 await page.setViewportSize({width:390,height:844});
 await share().click();await page.waitForFunction(()=>globalThis.__externalCalls.length===1);
 assert.deepEqual(await page.evaluate(()=>globalThis.__externalCalls),[{text:sourceText}]);assert.equal(await selected().getAttribute('aria-pressed'),'true');assert.equal(sendRequests.length,0);
 await copy().click();await page.waitForFunction(()=>globalThis.__copyCalls.length===1);assert.deepEqual(await page.evaluate(()=>globalThis.__copyCalls),[sourceText]);assert.equal(sendRequests.length,0);
 console.log('PASS actual picker click invokes injected native Share/explicit Copy only, no local send or selection change');
 phase='attachment external share';
 await page.keyboard.press('Escape');
 assert.equal(await page.locator('#modal').evaluate(e=>e.open),false);
 await openPicker(mediaId,true);await share().click();
 await page.locator('.photo-gallery-action').waitFor({state:'visible',timeout:12000});
 assert.equal((await page.evaluate(()=>globalThis.__externalCalls)).length,1);
 const pinTab=await context.newPage();await pinTab.goto(a.origin+'/release.json');await page.bringToFront();
 await pinTab.evaluate(contact=>new Promise((resolve,reject)=>{const r=indexedDB.open('svyaz-e2ee-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('keys',{keyPath:'contact'});r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('keys','readwrite');tx.oncomplete=()=>{db.close();resolve(true);};tx.onerror=()=>reject(tx.error);tx.objectStore('keys').put({contact,verified:['synthetic-local-pin']});};}),sourceAlias);
 await page.locator('.photo-gallery-action').click();await page.getByText('Передача остановлена: чат защищён или проверка ключей недоступна.',{exact:true}).waitFor({timeout:3000});assert.equal(await page.evaluate(()=>globalThis.__externalCalls.length),1);
 await pinTab.evaluate(contact=>new Promise((resolve,reject)=>{const r=indexedDB.open('svyaz-e2ee-v1',1);r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('keys','readwrite');tx.oncomplete=()=>{db.close();resolve(true);};tx.onerror=()=>reject(tx.error);tx.objectStore('keys').delete(contact);};}),sourceAlias);await pinTab.close();await page.bringToFront();
 await page.locator('.photo-gallery-action').click();await page.waitForFunction(()=>globalThis.__externalCalls.length===2);
 const file=(await page.evaluate(()=>globalThis.__externalCalls))[1].files[0];
 assert.equal(file.name,'svyaz-media.png');assert.equal(file.type,'image/png');assert.equal(file.size,raw.length);assert.deepEqual(Buffer.from(file.bytes),raw);assert.equal(sendRequests.length,0);assert.deepEqual(errors,[]);
 console.log('PASS actual attachment picker click prepares viewer; second explicit tap invokes injected native share File with exact bytes and sanitized filename');
 phase='unsupported native share fallback';
 await page.keyboard.press('Escape');await page.evaluate(()=>{Object.defineProperty(navigator,'share',{value:undefined,configurable:true});});
 await openPicker(sourceId);assert.equal(await share().count(),0);assert.ok(await copy().isVisible());assert.match(await page.locator('.forward-external-hint').innerText(),/Скопируй текст/);
 await copy().click();await page.waitForFunction(()=>globalThis.__copyCalls.length===2);assert.equal(await page.evaluate(()=>globalThis.__externalCalls.length),2);
 assert.equal(sendRequests.length,0);console.log('PASS actual no native Share: shows explicit Copy fallback; no automatic share or local send');
 await context.close();
}catch(e){console.log('FAIL',phase,e.name,String(e.message).split('\n').slice(0,6).join(' ').slice(0,400));if(out&&page)await page.screenshot({path:join(out,'legacy-debug.png')}).catch(()=>{});process.exitCode=1;}
finally{await browser?.close();globalThis.fetch=originalFetch;for(const n of nodes)n.local.close();}
