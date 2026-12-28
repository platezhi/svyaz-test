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
const raw=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU5kAAAAASUVORK5CYII=','base64'),digest=Buffer.from(await crypto.subtle.digest('SHA-256',raw)).toString('hex'),text='fixture.png';
let browser,phase='setup',page;
const sendRequests=[];let external=0,lostRecipient=null,dropOnce=false;
try{
 for(const [n,name] of [[a,'Алиса'],[b,'Источник'],[c,'Получатель'],[d,'Второй получатель']])await call(n,'/api/profile',{name});
 const s=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const t=(await call(c,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;const u=(await call(d,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 await call(b,'/api/media-start',{contact:s,id:'a'.repeat(32),mime:'image/png',name:text,size:raw.length,digest});
 const uploaded=await worker.fetch(new Request(b.origin+'/api/media-part?'+new URLSearchParams({contact:s,id:'a'.repeat(32),part:'0'}),{method:'POST',headers:{authorization:'Bearer '+b.key,'content-type':'application/octet-stream'},body:raw}),b.env);assert.equal(uploaded.status,200);
 await call(b,'/api/media-finish',{contact:s,id:'a'.repeat(32)});
 await call(c,'/api/send',{contact:t,id:'b'.repeat(32),text:'Ранее в чате получателя'});
 // Real Worker state returns these synthetic local contact rows; no external
 // network communication and no actual invitation or fake contact names.
 for(let i=0;i<32;i++){const id=(1000+i).toString(16).padStart(32,'0');a.local.prepare('INSERT INTO contacts(id,secret,peer,name,created) VALUES(?,?,?,?,?)').run(id,'f'.repeat(64),'https://fixture-'+i+'.contacts.workers.dev','Контакт '+String(i).padStart(2,'0'),Date.now());}
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);
  if(!n){external++;await route.abort();return}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   if(u.pathname==='/api/media-forward'&&req.method()==='POST')sendRequests.push(req.postDataJSON());
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   if(dropOnce&&u.pathname==='/api/media-forward'&&req.method()==='POST'&&req.postDataJSON().contact===lostRecipient){dropOnce=false;assert.equal(response.status,200);await route.abort('failed');return;}
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return
  }
  const pathname=u.pathname==='/'?'index.html':u.pathname.slice(1);
  if(!/^[A-Za-z0-9._-]+$/.test(pathname)||!existsSync(join(root,'public',pathname))){await route.fulfill({status:404,body:'not found'});return}
  await route.fulfill({status:200,contentType:mime[extname(pathname)]||'application/octet-stream',body:readFileSync(join(root,'public',pathname))});
 });
 await page.goto(a.origin+'/');
 await page.locator('#key').fill(a.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});
 const openChat=async(name)=>{if(await page.locator('#back').isVisible()&&!await page.locator('#contacts').isVisible())await page.locator('#back').click();await page.locator('#contacts .contact-main').filter({hasText:name}).first().click();};
 await openChat('Источник');
 const source=page.locator('.message-row[data-message-id="'+ 'a'.repeat(32)+'"] .bubble');await source.waitFor({timeout:30000});
 async function picker(){await source.locator('small').last().click({button:'right'});await page.locator('.direct-message-actions').getByRole('menuitem',{name:'Переслать',exact:true}).click();await page.getByRole('searchbox',{name:'Поиск получателя'}).waitFor();}
 async function assertPicker(w,h){
  const sheet=page.locator('#modal'),rows=page.locator('.forward-recipient-list'),close=page.locator('#close');
  assert.ok(await sheet.evaluate(e=>e.classList.contains('forward-picker-screen')));assert.equal(await close.getAttribute('aria-label'),'Закрыть');
  const box=await sheet.boundingBox(),closeBox=await close.boundingBox();if(w<=1000&&h<=500||w<=680)assert.ok(Math.abs(box.width-w)<=1&&Math.abs(box.height-h)<=1);assert.ok(closeBox.width>=44&&closeBox.height>=44&&closeBox.y>=0&&closeBox.y+closeBox.height<=h);
  const visibleRow=rows.locator('.forward-recipient-row').first();assert.ok(await visibleRow.locator('.avatar').count());assert.equal(await visibleRow.evaluate(e=>getComputedStyle(e).fontWeight),'400');
  assert.equal(await rows.locator('.group-invite-detail').count(),0);
  assert.ok(await rows.evaluate(e=>e.scrollHeight>e.clientHeight));await rows.evaluate(e=>e.scrollTop=e.scrollHeight);const last=await rows.locator('.forward-recipient-row').last().boundingBox(),area=await rows.boundingBox();assert.ok(last.y+last.height<=area.y+area.height+2&&last.y>=area.y-2,'last row visible');assert.ok(await close.isVisible());
  if(out)await page.screenshot({path:join(out,'picker-scroll-end-'+w+'x'+h+'.png')});await rows.evaluate(e=>e.scrollTop=0);
  if(out)await page.screenshot({path:join(out,'picker-'+w+'x'+h+'.png')});
 }

 async function choose(){await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('three.gamma');await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).click();await page.locator('#group-picker-next').click();await page.locator('.message-action-preview').filter({hasText:text}).waitFor();}

 await picker();
 for(const [w,h] of [[390,844],[844,390],[1440,900]]){
  await page.setViewportSize({width:w,height:h});await page.waitForTimeout(500);await assertPicker(w,h);
 }
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(500);
 await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('three.gamma');await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).click();
 await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('four.delta');await page.getByRole('button',{name:'Второй получатель · '+d.origin,exact:true}).click();
 await page.locator('#group-picker-next').click();
 await page.locator('.message-action-preview').filter({hasText:text}).waitFor();assert.equal(sendRequests.length,0);
 if(out)await page.screenshot({path:join(out,'media-confirm-390x844.png')});
 lostRecipient=u;dropOnce=true;
 await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#modal-body button')].some(b=>b.textContent==='Повторить незавершённое'&&!b.disabled));
 assert.equal(sendRequests.length,2);assert.equal(sendRequests[0].contact,t);assert.equal(sendRequests[1].contact,u);
 await page.locator('#modal-body').getByRole('button',{name:'Повторить незавершённое',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#modal-body button')].some(b=>b.textContent==='Готово'&&!b.disabled));
 assert.equal(sendRequests.length,3);assert.equal(sendRequests[1].id,sendRequests[2].id);
 for(const [n,contact] of [[c,t],[d,u]]){const messages=(await call(n,'/api/messages?contact='+contact)).messages.filter(m=>m.media);assert.equal(messages.length,1);assert.equal(messages[0].media.digest,digest);const f=await worker.fetch(new Request(n.origin+'/api/media?'+new URLSearchParams({contact,id:messages[0].id}),{headers:{authorization:'Bearer '+n.key}}),n.env);assert.deepEqual(Buffer.from(await f.arrayBuffer()),raw);}
 assert.ok(!sendRequests.some(r=>r.contact===s));assert.deepEqual(errors,[]);
 if(out)await page.screenshot({path:join(out,'media-result-390x844.png')});
 console.log('PASS real Chromium: three recipient-picker viewports, explicit two-recipient media confirmation, lost HTTP response repeats same ID, real isolated receiving Worker nodes have exact PNG bytes, no source or external recipient');
}finally{await browser?.close();globalThis.fetch=originalFetch;for(const n of nodes)n.local.close();}
