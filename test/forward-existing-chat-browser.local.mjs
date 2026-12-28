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
const originalFetch=globalThis.fetch;let failTextOrigin=null;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),node=map.get(u.origin);if(u.origin===failTextOrigin&&u.pathname==='/federation/message')throw Error('synthetic unavailable recipient');if(!node)throw Error('external network disabled in synthetic fixture');return worker.fetch(new Request(url,opts),node.env)};
const call=async(n,path,data)=>{const res=await worker.fetch(new Request(n.origin+path,{method:data===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),n.env);assert.equal(res.status,200);return res.json()};

const raw=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU5kAAAAASUVORK5CYII=','base64'),digest=Buffer.from(await crypto.subtle.digest('SHA-256',raw)).toString('hex');
const sourceText='Мда — синтетическое сообщение',oldText='Старая переписка, которую нельзя раздваивать',photo='fixture.png';
const alias='0'.repeat(31)+'1',mediaId='a'.repeat(32),sourceId='b'.repeat(32),historyId='c'.repeat(32);
let browser,page,phase='setup';const sendRequests=[],errors=[];
try{
 for(const [n,name] of [[a,'Владелец'],[b,'Источник'],[c,'ink5054'],[d,'ink5054']])await call(n,'/api/profile',{name});
 const s=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const t=(await call(c,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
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
 phase='legacy picker and text forwarding';
 await openPicker(sourceId);assert.ok(await selected().isEnabled());assert.ok(await blocked().isDisabled());assert.ok(await distinct().isEnabled());
 const rows=page.locator('.forward-recipient-list .forward-recipient-row');assert.match(await rows.first().getAttribute('aria-label'),new RegExp(t.slice(-8)+'$'));
 assert.match(await blocked().textContent(),/Есть другая переписка/);
 if(out)await page.screenshot({path:join(out,'legacy-existing-picker-390x844.png')});
 await selected().click();await page.locator('#group-picker-next').click();await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.locator('.bubble').filter({hasText:oldText}).waitFor();await page.locator('.bubble').filter({hasText:sourceText}).waitFor();
 assert.equal(sendRequests.length,1);assert.equal(sendRequests[0].body.contact,t);assert.equal(sendRequests[0].body.forwardPeer,c.origin);
 assert.equal((await call(c,'/api/messages?contact='+t)).messages.length,2);assert.equal((await call(c,'/api/messages?contact='+alias)).messages.length,0);
 if(out)await page.screenshot({path:join(out,'legacy-existing-chat-390x844.png')});
 if(!await page.locator('#contacts').isVisible())await page.locator('#back').click();assert.equal(await chat(t).count(),1);assert.equal(await chat(alias).count(),0);
 if(out)await page.screenshot({path:join(out,'legacy-chat-list-390x844.png')});
 console.log('PASS actual Chromium: old existing chat first, blocked visible empty same-origin legacy pair, differently authenticated origin with same name still selectable; forward text opens old history and one row remains');
 phase='legacy media forwarding';
 await openPicker(mediaId,true);
 for(const [width,height] of [[844,390],[1440,900],[390,844]]){await page.setViewportSize({width,height});await page.waitForTimeout(250);assert.ok(await selected().isEnabled());assert.ok(await blocked().isDisabled());assert.ok(await distinct().isEnabled());if(out)await page.screenshot({path:join(out,'legacy-picker-'+width+'x'+height+'.png')});}
 await selected().click();await page.locator('#group-picker-next').click();await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();await page.getByRole('button',{name:'Готово',exact:true}).waitFor();
 assert.equal(sendRequests.length,2);assert.equal(sendRequests[1].path,'/api/media-forward');assert.equal(sendRequests[1].body.contact,t);
 const received=(await call(c,'/api/messages?contact='+t)).messages;const attachment=received.find(x=>x.media);assert.equal(attachment.media.digest,digest);assert.equal(received.length,3);
 const read=await worker.fetch(new Request(c.origin+'/api/media?'+new URLSearchParams({contact:t,id:attachment.id}),{headers:{authorization:'Bearer '+c.key}}),c.env);assert.deepEqual(Buffer.from(await read.arrayBuffer()),raw);
 assert.equal((await call(a,'/api/messages?contact='+alias)).messages.length,0);assert.equal((await call(c,'/api/messages?contact='+alias)).messages.length,0);assert.equal((await call(d,'/api/messages?contact='+u)).messages.length,0);
 await page.getByRole('button',{name:'Готово',exact:true}).click();if(!await page.locator('#contacts').isVisible())await page.locator('#back').click();assert.equal(await chat(t).count(),1);assert.equal(await chat(alias).count(),0);
 assert.deepEqual(errors,[]);console.log('PASS actual Chromium attachment forwards exact bytes to existing pair only; 390×844, 844×390,1440×900; old history intact, no duplicate chat, no distinct peer dispatch');
 phase='protected zero-history active sibling';
 const aliasD='0'.repeat(31)+'2';
 for(const [n,peer,name] of [[a,d,'ink5054'],[d,a,'Владелец']])n.local.prepare('INSERT INTO contacts(id,secret,peer,name,created) VALUES(?,?,?,?,?)').run(aliasD,'d'.repeat(64),peer.origin,name,Date.now());
 const aliasDRow=()=>page.getByRole('button',{name:'ink5054 · '+d.origin+' · '+aliasD.slice(-8),exact:true});
 const freshApp=async()=>{await page.reload();await page.locator('#app').waitFor({state:'visible',timeout:30000});};
 for(const [secure,local,remote] of [[1,null,null],[0,'pending-local',null],[0,null,'pending-remote']]){
  a.local.prepare('INSERT INTO e2ee_keys(contact,secure,local_public,remote_public) VALUES(?,?,?,?)').run(u,secure,local,remote);
  await freshApp();await openPicker(sourceId);assert.ok(await aliasDRow().isDisabled());assert.match(await aliasDRow().textContent(),/защищённое подключение/);
  assert.equal(sendRequests.length,2);await page.locator('#close').click();a.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(u);
 }
 await freshApp();await openPicker(sourceId);assert.ok(await aliasDRow().isEnabled());await aliasDRow().click();await page.locator('#group-picker-next').click();
 const pinTab=await context.newPage();await pinTab.goto(a.origin+'/release.json');await page.bringToFront();
 await pinTab.evaluate(contact=>new Promise((resolve,reject)=>{const request=indexedDB.open('svyaz-e2ee-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('keys',{keyPath:'contact'});request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys');tx.oncomplete=()=>{db.close();resolve(true);};tx.onerror=()=>reject(tx.error);store.put({contact,verified:['synthetic-pin-no-key-material']});};}),u);
 await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.getByText('У получателя есть черновик, незавершённая отправка или защищённый чат.',{exact:true}).waitFor();
 assert.equal(sendRequests.length,2);assert.equal((await call(a,'/api/messages?contact='+aliasD)).messages.length,0);
 await pinTab.close();assert.deepEqual(errors,[]);
 console.log('PASS actual Chromium protected and both pending zero-history sibling modes blocked; second-tab local sibling pin flip after confirmation prevents dispatch');
 phase='durable transient pause and in-session manual retry';
 await page.locator('#close').click();await page.locator('#close').click();await page.locator('#modal').waitFor({state:'hidden'});
 await openPicker(sourceId);await selected().click();await page.locator('#group-picker-next').click();failTextOrigin=c.origin;
 await page.locator('#modal-body').getByRole('button',{name:'Отправить',exact:true}).click();
 await page.getByText('Отправка не подтверждена. Проверь переписку перед повтором.',{exact:true}).waitFor();
 const held=sendRequests.at(-1).body;assert.equal(held.contact,t);assert.equal(held.forwardPeer,c.origin);assert.equal(sendRequests.length,3);
 const paused=(await call(a,'/api/messages?contact='+t)).messages.find(x=>x.id===held.id);assert.equal(paused.forwardPaused,true);assert.equal(paused.delivered,0);
 failTextOrigin=null;await call(a,'/api/retry',{});assert.ok(!(await call(c,'/api/messages?contact='+t)).messages.some(x=>x.id===held.id));
 // A separate reload can see the persisted pause, but cannot reissue the
 // original forward automatically or manufacture source provenance.
 const reloaded=await context.newPage();await reloaded.goto(a.origin+'/');await reloaded.locator('#app').waitFor({state:'visible',timeout:30000});
 await reloaded.locator('#contacts [data-home-chat-selection="direct:'+t+'"] button').click();
 await reloaded.locator('.message-row[data-message-id="'+held.id+'"]').getByText(/пересылка приостановлена/).waitFor();
 await reloaded.close();await page.bringToFront();assert.equal(sendRequests.length,3);
 assert.equal(await page.locator('#message').inputValue(),held.text);await page.locator('#composer .send').click();
 await page.waitForFunction(()=>document.querySelector('#message')?.value==='');
 const stopAt=Date.now()+10000;while(!(await call(c,'/api/messages?contact='+t)).messages.some(x=>x.id===held.id)&&Date.now()<stopAt)await page.waitForTimeout(100);
 assert.deepEqual(sendRequests.at(-1).body,held);assert.equal(sendRequests.length,4);assert.equal((await call(c,'/api/messages?contact='+t)).messages.filter(x=>x.id===held.id).length,1);
 console.log('PASS actual Chromium transient explicit forward persists paused across reload, generic retry sends nothing, original in-session manual retry same ID/wire delivers once');
 await context.close();
}catch(e){console.log('FAIL',phase,e.name,String(e.message).split('\n').slice(0,6).join(' ').slice(0,400));if(out&&page)await page.screenshot({path:join(out,'legacy-debug.png')}).catch(()=>{});process.exitCode=1;}
finally{await browser?.close();globalThis.fetch=originalFetch;for(const n of nodes)n.local.close();}
