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
const syntheticOrigin=i=>['https://one.alpha.workers.dev','https://two.beta.workers.dev','https://three.gamma.workers.dev'][i];
function makeNode(i){
 const local=new DatabaseSync(':memory:');local.exec(schema);
 const db={prepare(q){const stmt=local.prepare(q);return{bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args),execute:()=>/^\s*SELECT\b/i.test(q)?{results:stmt.all(...args)}:stmt.run(...args)}}}},batch:async statements=>{local.exec('BEGIN IMMEDIATE');try{const r=statements.map(s=>s.execute());local.exec('COMMIT');return r;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const key=String(i+1).repeat(32);
 return{origin:syntheticOrigin(i),key,local,env:{OWNER_KEY:key,DB:db,SVYAZ_GROUPS_MVP:'1',SVYAZ_AI_GROUPS:'1',ASSETS:{fetch:async()=>Response.json({version:'1.9.202'})}}}
}
const nodes=[0,1,2].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n]));
const [a,b,c]=nodes;
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),node=map.get(u.origin);if(!node)throw Error('external network disabled in synthetic fixture');return worker.fetch(new Request(url,opts),node.env)};
const call=async(n,path,data)=>{const res=await worker.fetch(new Request(n.origin+path,{method:data===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),n.env);assert.equal(res.status,200);return res.json()};
const text='Уникальное синтетическое сообщение для пересылки', forwarded='Пересланное сообщение:\n'+text;
let browser,phase='setup',page;
const sendRequests=[];let external=0;
try{
 for(const [n,name] of [[a,'Алиса'],[b,'Источник'],[c,'Получатель']])await call(n,'/api/profile',{name});
 const s=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 const t=(await call(c,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 await call(b,'/api/send',{contact:s,id:'a'.repeat(32),text});
 await call(b,'/api/send',{contact:s,id:'d'.repeat(32),text:'Второе синтетическое сообщение'});
 const group=(await call(a,'/api/groups/create',{title:'Группа для проверки',avatar:null,consent:true})).group.id;
 const human='Обычное групповое сообщение.\nВторая строка.\nТретья строка.',ai='Ответ ИИ в группе.\nВторая строка.\nТретья строка.';
 await call(a,'/api/groups/event',{group,clientId:'e'.repeat(32),kind:'message',body:{text:human},target:null});
 const aiId='f'.repeat(32);
 // Synthetic persisted ANSWER only; no API key or provider request. Actual Worker transcript verifies exact pair.
 await call(a,'/api/groups/event',{group,clientId:aiId,kind:'message',body:{text:'[ИИ GPT от владельца] '+ai},target:null});
 a.local.prepare("INSERT INTO gm_ai_turns(group_id,provider,id,receipt,model,revision,status,answer,created) VALUES(?,?,?,?,?,?,?, ?,?)").run(group,'gpt',aiId,'synthetic','gpt-5',1,'answered',ai,Date.now());

 await call(c,'/api/send',{contact:t,id:'b'.repeat(32),text:'Ранее в чате получателя'});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});page=await context.newPage();
 await page.addInitScript(()=>{window.__shareCalls=[];window.__clipboardCalls=[];window.__fileShares=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>{window.__clipboardCalls.push(text);return Promise.resolve();}},configurable:true});Object.defineProperty(navigator,'canShare',{value:data=>typeof data.text==='string'||Array.isArray(data.files),configurable:true});Object.defineProperty(navigator,'share',{value:data=>{if(data.files)window.__fileShares.push(data.files.map(file=>({name:file.name,type:file.type,size:file.size})));else window.__shareCalls.push(data);return Promise.resolve();},configurable:true});});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);
  if(!n){external++;await route.abort();return}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   if(u.pathname==='/api/send'&&req.method()==='POST')sendRequests.push(req.postDataJSON());
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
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
 async function choose(){await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('three.gamma');await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).click();await page.locator('.message-action-preview').filter({hasText:text}).waitFor();}
 await picker();await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('no such recipient');assert.equal(await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).count(),0);await choose();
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
 phase='back to picker and cancel, then return to saved draft';await page.locator('#close').click();await page.locator('#modal-body').getByRole('button',{name:'Отмена',exact:true}).click();await page.locator('#modal').waitFor({state:'hidden'});await openChat('Получатель');assert.equal(await page.locator('#message').inputValue(),'Сохранить мой черновик');await page.locator('#message').fill('');
 // Both landscape and desktop can open real picker, no send before confirmation.
 for(const [width,height] of [[844,390],[1440,900]]){phase='viewport '+width;
  await page.setViewportSize({width,height});await openChat('Источник');await source.waitFor();await picker();await page.getByRole('searchbox',{name:'Поиск получателя'}).fill('Получатель');
  const rect=await page.getByRole('button',{name:'Получатель · '+c.origin,exact:true}).boundingBox();assert(rect&&rect.width>0&&rect.height>=44&&rect.x>=-1&&rect.x+rect.width<=width+1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);if(out)await page.screenshot({path:join(out,'forward-'+width+'x'+height+'-picker.png')});
  await page.locator('#close').click();assert.equal(sendRequests.length,1);
 }
 phase='actual direct selection and native share stub';
 await page.setViewportSize({width:390,height:844});await openChat('Источник');await source.waitFor();
 const checkMenu=async(bubble,selector,w,h,label)=>{
  const avatar=bubble.locator('..').locator(':scope > .avatar, :scope > .ai-avatar, :scope > .message-avatar').first();
  if(await avatar.count()){const b=await bubble.boundingBox(),a=await avatar.boundingBox();assert.ok(Math.abs(b.y+b.height-a.y-a.height)<=3,'avatar bottom '+label);if(out)await page.screenshot({path:join(out,'avatar-'+label+'-'+w+'x'+h+'.png')});}
  for(const at of [.18,.5,.82]){const rect=await bubble.boundingBox();assert(rect);await bubble.click({button:'right',position:{x:Math.max(3,rect.width/2),y:Math.max(3,rect.height*at)}});
   const menu=page.locator(selector);await menu.waitFor();assert.equal(await menu.locator('button[role=menuitem]').first().evaluate(e=>getComputedStyle(e).fontWeight),'400');assert.equal(await menu.locator('button[role=menuitem]>svg').count(),await menu.locator('button[role=menuitem]').count());
   if(out&&at===.5)await page.screenshot({path:join(out,'share-'+label+'-'+w+'x'+h+'.png')});await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
  }
 };
 for(const [w,h] of [[390,844],[844,390],[1440,900]]){await page.setViewportSize({width:w,height:h});await checkMenu(source,'.direct-message-actions',w,h,'direct');}
 await page.setViewportSize({width:390,height:844});
 const cdp=await context.newCDPSession(page);
 const touchHold=async(bubble,selector)=>{await bubble.scrollIntoViewIfNeeded();const r=await bubble.boundingBox();const x=r.x+r.width/2,y=r.y+r.height/2;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await page.waitForTimeout(650);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.locator(selector).waitFor();await page.keyboard.press('Escape');await page.locator(selector).waitFor({state:'hidden'});};
 await touchHold(source,'.direct-message-actions');
 await source.click({button:'right'});await page.getByRole('menuitem',{name:'Выбрать',exact:true}).click();await page.getByRole('heading',{name:'Выбрать сообщения'}).waitFor();
 await page.locator('.message-selection-row').filter({hasText:'Второе синтетическое сообщение'}).locator('input').check();assert.equal(await page.evaluate(()=>window.__shareCalls.length),0);
 if(out)await page.screenshot({path:join(out,'share-selection-390x844.png')});
 // Same-origin second browser tab writes the synthetic local IndexedDB pin while
 // the first tab still displays the original unchanged contact + selected text.
 const pinTab=await context.newPage();await pinTab.goto(a.origin+'/release.json');await page.bringToFront();
 const pin=async enabled=>pinTab.evaluate(({contact,enabled})=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('svyaz-e2ee-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('keys',{keyPath:'contact'});
  request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys');tx.oncomplete=()=>{db.close();resolve(true);};tx.onerror=()=>reject(tx.error);if(enabled)store.put({contact,verified:['synthetic-pin-no-key-material']});else store.delete(contact);};
 }),{contact:s,enabled});
 await pin(true);
 const shareControl=page.locator('#modal-body').getByRole('button',{name:'Поделиться…',exact:true}),copyControl=page.locator('#modal-body').getByRole('button',{name:'Скопировать выбранное',exact:true});
 await shareControl.click();await page.getByText('Передача остановлена: чат защищён или проверка ключей недоступна.',{exact:true}).waitFor();
 await copyControl.click();await copyControl.waitFor();await page.waitForFunction(()=>!document.querySelector('#modal-body button:disabled'));
 assert.deepEqual(await page.evaluate(()=>[window.__shareCalls,window.__clipboardCalls]),[[],[]]);
 await pin(false);await shareControl.click();await page.waitForFunction(()=>window.__shareCalls.length===1);assert.deepEqual(await page.evaluate(()=>window.__shareCalls),[{text:text+'\n\nВторое синтетическое сообщение'}]);assert.equal(sendRequests.length,1);
 await page.locator('#modal-body').getByRole('button',{name:'Отмена',exact:true}).click();
 // Actual authenticated received PNG viewer, not mock file fetch. Pin changes
 // only in second tab, and neither native share nor save fallback may release it.
 const imageId='c'.repeat(32),imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X+QAAAABJRU5ErkJggg==','base64'),digest=Buffer.from(await crypto.subtle.digest('SHA-256',imageBytes)).toString('hex');
 await call(b,'/api/media-start',{contact:s,id:imageId,name:'synthetic-test.png',mime:'image/png',size:imageBytes.length,digest});
 const part=await worker.fetch(new Request(b.origin+'/api/media-part?contact='+s+'&id='+imageId+'&part=0',{method:'POST',headers:{authorization:'Bearer '+b.key,'content-type':'application/octet-stream'},body:imageBytes}),b.env);assert.equal(part.status,200);
 await call(b,'/api/media-finish',{contact:s,id:imageId});
 // Reopen the original conversation so its new media descriptor has arrived,
 // then wait for the actual inline photo button/verified viewer.
 await openChat('Получатель');await openChat('Источник');
 const photo=page.locator('[data-message-id="'+imageId+'"]').getByRole('button',{name:'Открыть фото'});
 await photo.click({timeout:30000});await page.locator('.photo-gallery-action').waitFor();
 const photoShare=page.locator('.photo-gallery-action');assert.equal(await photoShare.getAttribute('aria-label'),'Поделиться фото');
 await pin(true);await photoShare.click();await page.waitForFunction(()=>!document.querySelector('.photo-gallery-action').disabled);assert.deepEqual(await page.evaluate(()=>window.__fileShares),[]);
 await pin(false);await photoShare.click();await page.waitForFunction(()=>window.__fileShares.length===1);assert.deepEqual(await page.evaluate(()=>window.__fileShares),[[{name:'svyaz-media.png',type:'image/png',size:imageBytes.length}]]);
 await page.locator('#close').click();await pinTab.close();await page.bringToFront();
 console.log('PASS actual same-origin second-tab IndexedDB pin change while preview open: text Share/clipboard and authenticated PNG Share call zero native exports; removal permits explicit re-click');
 console.log('PASS actual direct right-click whole bubble / 390x844, selection, no dispatch until explicit share; native share STUB captures text only');
 phase='group UI';
 if(await page.locator('#back').isVisible())await page.locator('#back').click();
 await page.getByText('Группы',{exact:true}).first().click();
 await page.locator('#contacts').getByText('Группа для проверки',{exact:true}).click();
 const groupHuman=page.locator('.group-message-bubble').filter({hasText:human}),groupAi=page.locator('.group-message-bubble').filter({hasText:ai});
 await groupHuman.waitFor();await groupAi.waitFor();assert.ok(await groupAi.locator('.group-message-author').textContent().then(x=>x.includes('GPT')));
 for(const [width,height] of [[390,844],[844,390],[1440,900]]){await page.setViewportSize({width,height});await checkMenu(groupHuman,'.group-message-actions',width,height,'group');await checkMenu(groupAi,'.group-message-actions',width,height,'group-ai');}
 await page.setViewportSize({width:390,height:844});await touchHold(groupAi,'.group-message-actions');
 await groupAi.click({button:'right'});await page.getByRole('menuitem',{name:'Выбрать',exact:true}).click();await page.locator('.message-selection-list').waitFor();
 await page.locator('.message-selection-row').filter({hasText:human}).locator('input').check();assert.equal(await page.evaluate(()=>window.__shareCalls.length),1);
 await page.locator('#modal-body').getByRole('button',{name:'Поделиться…',exact:true}).click();await page.waitForFunction(()=>window.__shareCalls.length===2);const shares=await page.evaluate(()=>window.__shareCalls);assert.equal(shares.length,2);assert.match(shares[1].text,/Обычное групповое сообщение/);assert.match(shares[1].text,/Ответ ИИ в группе/);assert.equal(sendRequests.length,1);
 await page.locator('#modal-body').getByRole('button',{name:'Отмена',exact:true}).click();await groupAi.waitFor();
 console.log('PASS actual group selection with verified owner GPT text and cancellation; native share STUB only; touch hold via Chromium CDP direct/group');
 console.log('PASS actual group and transcript-verified owner GPT bubble, full hit zones and shared catalog icons / 390×844, 844×390, 1440×900');
 assert.deepEqual(errors,[]);console.log('PASS actual target draft preserved, no extra send; 390×844, 844×390 and 1440×900 picker/preview layout; all network outside synthetic nodes blocked');
 await context.close();
}catch(e){console.log('FAIL',phase,e.name,String(e.message).split('\n').slice(0,7).join(' ').slice(0,600));if(out&&page)await page.screenshot({path:join(out,'forward-debug.png')}).catch(()=>{});process.exitCode=1}
finally{await browser?.close();globalThis.fetch=originalFetch;for(const n of nodes)n.local.close()}
