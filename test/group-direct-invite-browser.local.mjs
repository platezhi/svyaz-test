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
 for(const [n,name] of [[a,'Хозяин группы'],[b,'Получатель А'],[c,'Получатель Б'],[d,'Не выбран']])await call(n,'/api/profile',{name});
 const connect=async n=>(await call(n,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id,ab=await connect(b),ac=await connect(c),ad=await connect(d);
 // A large locally stored contact list exercises true viewport scrolling; these
 // additional synthetic records are never selected or sent any invitation.
 for(let i=0;i<30;i++)a.local.prepare('INSERT INTO contacts(id,secret,peer,name,created) VALUES(?,?,?,?,?)').run((10000+i).toString(16).padStart(32,'0'),'e'.repeat(64),'https://fixture-'+i+'.hostlab.workers.dev','Контакт '+String(i).padStart(2,'0'),Date.now());
 const group=(await call(a,'/api/groups/create',{title:'Тестовая группа',consent:true,avatar:null})).group.id;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||await chromiumPackage.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   // Keep only route, synthetic contact ID and status in the test memory.
   // Never log authorization, nonce, receipt bodies or raw messages.
   const body=req.method()==='POST'?req.postDataJSON():null;
   requests.push({origin:u.origin,path:u.pathname,contact:body?.contact??null});
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
  }
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
 });
 const login=async n=>{const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(n.origin+'/');await p.locator('#key').fill(n.key);await p.locator('#login-form button').click();await p.locator('#app').waitFor({state:'visible',timeout:30000});return p;};
 const getCount=(origin,path)=>requests.filter(x=>x.origin===origin&&x.path===path).length;
 const writePin=(tab,contact,enabled)=>tab.evaluate(({contact,enabled})=>new Promise((resolve,reject)=>{const r=indexedDB.open('svyaz-e2ee-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('keys',{keyPath:'contact'});r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys');tx.oncomplete=()=>{db.close();resolve(true);};tx.onerror=()=>reject(tx.error);if(enabled)store.put({contact,verified:['synthetic-pin-no-key-material']});else store.delete(contact);};}),{contact,enabled});

 page=await login(a);
 phase='host group picker';
 await page.getByText('Группы',{exact:true}).first().click();await page.locator('#contacts').getByText('Тестовая группа',{exact:true}).click();
 await page.getByRole('button',{name:'Настройки группы'}).click();await page.getByRole('button',{name:'Пригласить участника',exact:true}).click();
 const search=page.getByRole('searchbox',{name:'Поиск контактов'}),header=page.locator('#group-picker-next'),list=page.locator('.group-invite-list');
 await search.waitFor();assert.ok(await header.isVisible());assert.equal(await header.textContent(),'Пригласить');
 for(const [width,height] of [[390,844],[844,390],[1440,900]]){
  await page.setViewportSize({width,height});const box=await header.boundingBox();assert.ok(box&&box.height>=44&&box.y>=0&&box.y+box.height<=height);const title=await page.locator('#modal-title').boundingBox();assert.ok(title&&title.x+title.width<=box.x+1,'title and invite button do not overlap');
  assert.ok(await list.locator('.avatar').count()>=33);
  const body=page.locator('#modal-body');await body.evaluate(e=>e.scrollTop=e.scrollHeight);
  const last=await list.locator('.new-compose-choice').last().boundingBox(),viewport=await body.boundingBox();assert.ok(last&&last.y<viewport.y+viewport.height&&last.y+last.height>viewport.y);
  if(out)await page.screenshot({path:join(out,'invite-picker-last-'+width+'x'+height+'.png')});
  await body.evaluate(e=>e.scrollTop=0);if(out)await page.screenshot({path:join(out,'invite-picker-'+width+'x'+height+'.png')});
 }
 await page.setViewportSize({width:390,height:844});await search.fill('Получатель А');await list.getByRole('checkbox',{name:'Получатель А',exact:true}).check();await search.fill('Получатель Б');await list.getByRole('checkbox',{name:'Получатель Б',exact:true}).check();assert.equal(getCount(a.origin,'/api/groups/invite-direct'),0);assert.equal(await page.locator('#group-picker-count').textContent(),'Приглашения: 2');
 await search.fill('Получатель');if(out)await page.screenshot({path:join(out,'invite-selected-390x844.png')});
 // Protect one exact selected contact after selection in another same-origin
 // tab; no direct request for it, only explicit re-click after clearing pin.
 const hostPinTab=await ctx.newPage();await hostPinTab.goto(a.origin+'/release.json');await page.bringToFront();await writePin(hostPinTab,ab,true);
 await header.click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('.group-invite-detail')).filter(e=>e.textContent==='Отправлено в личный чат').length===1);
 assert.equal(getCount(a.origin,'/api/groups/invite-direct'),1);assert.equal(requests.filter(x=>x.origin===a.origin&&x.path==='/api/groups/invite-direct')[0].contact,ac);
 await writePin(hostPinTab,ab,false);await header.click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('.group-invite-detail')).filter(e=>e.textContent==='Отправлено в личный чат').length===2);await hostPinTab.close();await page.bringToFront();
 assert.equal(getCount(a.origin,'/api/groups/invite-direct'),2);assert.equal(getCount(a.origin,'/api/groups/invite'),0);
 assert.equal(await page.locator('#modal-title').textContent(),'Группы · пригласить');assert.equal(await page.locator('#modal-body').locator('input[value*="#groupJoin"]').count(),0);assert.equal(await page.getByRole('button',{name:'Показать ссылку',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Ссылка для старой версии',exact:true}).count(),0);
 if(out)await page.screenshot({path:join(out,'invite-delivered-390x844.png')});
 const mb=(await call(b,'/api/messages?contact='+ab)).messages,mc=(await call(c,'/api/messages?contact='+ac)).messages;
 assert.equal(mb.length,1);assert.equal(mc.length,1);assert.notEqual(mb[0].id,mc[0].id);assert.ok(mb[0].body.includes(marker)&&mc[0].body.includes(marker));assert.ok(!mb[0].body.includes('#groupJoin')&&!mc[0].body.includes('#groupJoin'));
 assert.deepEqual((await call(d,'/api/messages?contact='+ad)).messages,[]);assert.deepEqual((await call(b,'/api/groups/list',{})).memberships,[]);
 console.log('PASS actual host selection across 390×844,844×390,1440×900 with 33 avatar rows, one explicit confirm, exact two private DM markers and no unchosen or manual link');
 phase='recipient card';
 page=await login(b);await page.locator('#contacts .contact-main').filter({hasText:'Хозяин группы'}).first().click();
 const card=page.locator('.direct-group-invite'),joinButton=card.getByRole('button',{name:'Вступить в группу',exact:true});await joinButton.waitFor({timeout:30000});
 for(const [width,height] of [[390,844],[844,390],[1440,900]]){await page.setViewportSize({width,height});assert.ok(await joinButton.isVisible());assert.ok(!await card.textContent().then(x=>x.includes(marker)||x.includes('#groupJoin')));if(out)await page.screenshot({path:join(out,'invite-recipient-'+width+'x'+height+'.png')});}
 await page.setViewportSize({width:390,height:844});
 // Recipient card is not ordinary text: common context menu has no copy/share/forward.
 await card.click({button:'right',position:{x:15,y:15}});const menu=page.locator('.direct-message-actions');await menu.waitFor();assert.equal(await menu.getByRole('menuitem',{name:/Копировать|Переслать|Поделиться/}).count(),0);await page.keyboard.press('Escape');
 await joinButton.click();await page.getByText('Тестовая группа',{exact:true}).last().waitFor();assert.equal(getCount(b.origin,'/api/groups/open-direct-invite'),1);assert.equal(getCount(b.origin,'/api/groups/accept'),0);
 const joinSheet=page.locator('#modal-body');assert.ok(!await joinSheet.textContent().then(x=>x.includes(marker)||x.includes('#groupJoin')));assert.equal(await page.evaluate(()=>location.hash),'');
 if(out)await page.screenshot({path:join(out,'invite-consent-390x844.png')});
 const consent=joinSheet.getByRole('checkbox',{name:'Согласен вступить в группу без сквозного шифрования.'});await consent.check();
 const memberPinTab=await ctx.newPage();await memberPinTab.goto(b.origin+'/release.json');await page.bringToFront();await writePin(memberPinTab,ab,true);await joinSheet.getByRole('button',{name:'Вступить',exact:true}).click();
 await page.getByText('Личное приглашение недоступно для защищённого чата или агента',{exact:true}).waitFor();assert.equal(getCount(b.origin,'/api/groups/accept'),0);
 await writePin(memberPinTab,ab,false);await joinSheet.getByRole('button',{name:'Вступить',exact:true}).click();await memberPinTab.close();await page.bringToFront();
 await page.locator('.group-chat-screen').waitFor();assert.equal(getCount(b.origin,'/api/groups/accept'),1);assert.equal((await call(b,'/api/groups/list',{})).memberships[0].id,group);
 console.log('PASS actual recipient card on 3 viewports, no raw marker/URL in DOM/common share, explicit authenticated open then explicit join consent; no automatic membership; second-tab source/recipient pin changes block before send/consent');
 phase='recipient refusal';
 page=await login(c);await page.locator('#contacts .contact-main').filter({hasText:'Хозяин группы'}).first().click();await page.locator('.direct-group-invite').getByRole('button',{name:'Вступить в группу'}).click();await page.locator('#modal-body').getByRole('button',{name:'Отказаться',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#modal-title').textContent==='Группы');
 assert.equal(getCount(c.origin,'/api/groups/refuse'),1);assert.equal(getCount(c.origin,'/api/groups/accept'),0);assert.deepEqual((await call(c,'/api/groups/list',{})).memberships,[]);
 assert.equal((await call(a,'/api/groups/state',{group,after:0})).members.length,2);
 assert.ok(!requests.some(x=>x.path.startsWith('/api/gpt')||x.path.startsWith('/api/agent')||x.path.startsWith('/api/ai-dialogs/')&&x.path.endsWith('/send')));
 assert.deepEqual(errors,[]);console.log('PASS actual explicit refusal, no C membership, no provider send, all external network blocked');
 await ctx.close();
}catch(error){console.log('FAIL',phase,error.name,String(error.message).split('\n').slice(0,6).join(' ').slice(0,550));if(out&&page)await page.screenshot({path:join(out,'invite-debug.png')}).catch(()=>{});process.exitCode=1;}
finally{await browser?.close();globalThis.fetch=oldFetch;for(const n of nodes)n.local.close();}
