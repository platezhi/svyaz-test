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
const text='Уникальное синтетическое сообщение для пересылки', forwarded='Пересланное сообщение:\n'+text;
let browser,phase='setup',page;
const sendRequests=[];let external=0,lostRecipient=null,dropOnce=false;
try{
 for(const [n,name] of [[a,'Алиса'],[b,'Источник'],[c,'Получатель'],[d,'Второй получатель']])await call(n,'/api/profile',{name});
 const s=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const t=(await call(c,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;const u=(await call(d,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 await call(b,'/api/send',{contact:s,id:'a'.repeat(32),text});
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
   if(u.pathname==='/api/send'&&req.method()==='POST')sendRequests.push(req.postDataJSON());
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   if(dropOnce&&u.pathname==='/api/send'&&req.method()==='POST'&&req.postDataJSON().contact===lostRecipient){dropOnce=false;assert.equal(response.status,200);await route.abort('failed');return;}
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
 const source=page.locator('.bubble').filter({hasText:text});await source.waitFor({timeout:30000});
 async function picker(){await source.click({button:'right'});await page.locator('.direct-message-actions').getByRole('menuitem',{name:'Переслать',exact:true}).click();await page.getByRole('searchbox',{name:'Поиск получателя'}).waitFor();}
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
 await picker();await assertPicker(390,844);await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('no such recipient');assert.equal(await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).count(),0);await choose();
 assert.equal(sendRequests.length,0);if(out)await page.screenshot({path:join(out,'forward-390x844-preview.png')});
 await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#peer-name').textContent.includes('Получатель'));
 await page.locator('.bubble').filter({hasText:text}).waitFor({timeout:30000});
 assert.equal(sendRequests.length,1);assert.equal(sendRequests[0].contact,t);assert.equal(sendRequests[0].text,forwarded);
 const delivered=(await call(c,'/api/messages?contact='+t)).messages.filter(m=>m.body===forwarded);
 assert.equal(delivered.length,1);assert.equal(delivered[0].direction,'in');assert.equal((await call(b,'/api/messages?contact='+s)).messages.filter(m=>m.body===forwarded).length,0);
 if(out)await page.screenshot({path:join(out,'forward-390x844-sent.png')});
 console.log('PASS actual Chromium context menu → search by peer → explicit confirm → ordinary Worker send and exact receiver stored text on independent federated node; source peer not sent');
 // Existing draft survives a failed confirmation; no request.
 phase='type target draft';await page.locator('#message').fill('Сохранить мой черновик');
 phase='switch to source for draft guard';await openChat('Источник');await source.waitFor();phase='open draft guard picker';await picker();await choose();
 phase='confirm with existing draft';await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.getByText('У получателя есть черновик, незавершённая отправка или защищённый чат.',{exact:true}).waitFor();assert.equal(sendRequests.length,1);
 phase='back to picker and cancel, then return to saved draft';await page.locator('#close').click();await page.locator('#close').click();await page.locator('#modal').waitFor({state:'hidden'});await openChat('Получатель');assert.equal(await page.locator('#message').inputValue(),'Сохранить мой черновик');await page.locator('#message').fill('');
 // Both landscape and desktop can open real picker, no send before confirmation.
 for(const [width,height] of [[844,390],[1440,900]]){phase='viewport '+width;
  await page.setViewportSize({width,height});await openChat('Источник');await source.waitFor();await picker();await assertPicker(width,height);await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('Получатель');
  const rect=await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).boundingBox();assert(rect&&rect.width>0&&rect.height>=44&&rect.x>=-1&&rect.x+rect.width<=width+1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);if(out)await page.screenshot({path:join(out,'forward-'+width+'x'+height+'-picker.png')});
  await page.locator('#close').click();assert.equal(sendRequests.length,1);
 }
 phase='multi-recipient actual Worker lost ACK and retry';
 await page.setViewportSize({width:390,height:844});await openChat('Источник');await source.waitFor();await page.locator('#message').fill('Черновик источника не изменять');
 await picker();await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('Получатель');
 await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).click();await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('Второй получатель');await page.getByRole('button',{name:'Второй получатель · '+d.origin,exact:true}).click();
 assert.equal(await page.locator('#group-picker-count').textContent(),'Выбрано: 2');if(out)await page.screenshot({path:join(out,'multi-selected-390x844.png')});
 await page.locator('#group-picker-next').click();await page.locator('.forward-batch-status').waitFor();assert.equal(sendRequests.length,1);
 assert.equal(await page.locator('.forward-batch-status .forward-preview-person').count(),2);if(out)await page.screenshot({path:join(out,'multi-confirm-390x844.png')});
 // Same-origin second tab changes only local verified pins after the preview,
 // leaving the first tab's contact snapshots untouched.
 const pinTab=await context.newPage();await pinTab.goto(a.origin+'/release.json');await page.bringToFront();
 const pin=async(contact,enabled)=>pinTab.evaluate(({contact,enabled})=>new Promise((resolve,reject)=>{const request=indexedDB.open('svyaz-e2ee-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('keys',{keyPath:'contact'});request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys');tx.oncomplete=()=>{db.close();resolve(true);};tx.onerror=()=>reject(tx.error);if(enabled)store.put({contact,verified:['synthetic-pin-no-key-material']});else store.delete(contact);};}),{contact,enabled});
 await pin(s,true);await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.forward-batch-name small')).filter(e=>e.textContent==='Не отправлено: черновик, контакт или защита изменились').length===2);assert.equal(sendRequests.length,1);
 await pin(s,false);await pin(t,true);lostRecipient=u;dropOnce=true;await page.getByRole('button',{name:'Повторить незавершённое',exact:true}).click();
 await page.locator('.forward-batch-status').getByText('Отправка не подтверждена. Повтор использует тот же номер.',{exact:true}).waitFor();await page.getByRole('button',{name:'Повторить незавершённое',exact:true}).waitFor();assert.equal(sendRequests.length,2);assert.equal(sendRequests.at(-1).contact,u);
 await pin(s,true);await pin(t,false);await page.getByRole('button',{name:'Повторить незавершённое',exact:true}).click();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('#modal-body button')).find(e=>e.textContent==='Повторить незавершённое')?.disabled);assert.equal(sendRequests.length,2);
 await pin(s,false);await pin(u,true);await page.getByRole('button',{name:'Повторить незавершённое',exact:true}).click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('.forward-batch-name small')).filter(e=>e.textContent==='Отправлено').length===1);assert.equal(sendRequests.length,3);assert.equal(sendRequests.at(-1).contact,t);
 await pin(u,false);await page.getByRole('button',{name:'Повторить незавершённое',exact:true}).click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('.forward-batch-name small')).filter(e=>e.textContent==='Отправлено').length===2);await pinTab.close();await page.bringToFront();
 console.log('PASS actual second-tab local pin flips after multi confirmation and retry: source blocks all, each target blocks only itself, no dispatch while protected, original ambiguous ID retained');
 assert.equal(sendRequests.length,4);const onlyC=sendRequests.filter(r=>r.contact===t),onlyD=sendRequests.filter(r=>r.contact===u);
 assert.equal(onlyC.length,2);assert.equal(onlyD.length,2);assert.equal(onlyD[0].id,onlyD[1].id);assert.equal(onlyD[0].text,onlyD[1].text);assert.notEqual(onlyC[1].id,onlyD[0].id);
 assert.equal((await call(d,'/api/messages?contact='+u)).messages.filter(m=>m.body===forwarded).length,1);assert.equal((await call(c,'/api/messages?contact='+t)).messages.filter(m=>m.body===forwarded).length,2);assert.equal((await call(b,'/api/messages?contact='+s)).messages.filter(m=>m.body===forwarded).length,0);
 if(out)await page.screenshot({path:join(out,'multi-result-390x844.png')});await page.getByRole('button',{name:'Готово',exact:true}).click();assert.equal(await page.locator('#message').inputValue(),'Черновик источника не изменять');
 console.log('PASS actual 4 independent Worker nodes: selected C and D only, one confirmation; D ACK lost after commit, explicit retry uses exact same ID/wire and one recipient row, no repeated C send; source/draft unchanged');
 assert.deepEqual(errors,[]);console.log('PASS actual target draft preserved, no extra send; 390×844, 844×390 and 1440×900 picker/preview with 35 contacts, avatars, visible header X and last row scroll; all network outside synthetic nodes blocked');
 await context.close();
}catch(e){console.log('FAIL',phase,e.name,String(e.message).split('\n').slice(0,7).join(' ').slice(0,600));if(out&&page)await page.screenshot({path:join(out,'forward-debug.png')}).catch(()=>{});process.exitCode=1}
finally{await browser?.close();globalThis.fetch=originalFetch;for(const n of nodes)n.local.close()}
