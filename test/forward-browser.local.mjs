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
 const db={prepare(q){const stmt=local.prepare(q);return{bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args)}}}},batch:async statements=>Promise.all(statements.map(s=>s.run()))};
 const key=String(i+1).repeat(32);
 return{origin:syntheticOrigin(i),key,local,env:{OWNER_KEY:key,DB:db,ASSETS:{fetch:async()=>Response.json({version:'1.9.202'})}}}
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
 await call(c,'/api/send',{contact:t,id:'b'.repeat(32),text:'Ранее в чате получателя'});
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
 assert.deepEqual(errors,[]);console.log('PASS actual target draft preserved, no extra send; 390×844, 844×390 and 1440×900 picker/preview layout; all network outside synthetic nodes blocked');
 await context.close();
}catch(e){console.log('FAIL',phase,e.name,String(e.message).split('\n').slice(0,7).join(' ').slice(0,600));if(out&&page)await page.screenshot({path:join(out,'forward-debug.png')}).catch(()=>{});process.exitCode=1}
finally{await browser?.close();globalThis.fetch=originalFetch;for(const n of nodes)n.local.close()}
