// Actual Chromium app entry point + three isolated SQLite/Worker nodes.
// Capture is deliberately synthetic canvas video, not a real display.
// PeerConnection transport below is a deterministic fixture, not native media.
// Native local SDP/transceiver compatibility is checked separately without ICE.
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,dirname,extname} from 'node:path';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
const root=dirname(fileURLToPath(new URL('../package.json',import.meta.url))),tools=process.env.SVYAZ_BROWSER_TOOLS,require=createRequire(tools?join(tools,'package.json'):import.meta.url),{chromium}=require('playwright');
const chromiumBin=process.env.CHROMIUM||(tools?await (await import(pathToFileURL(require.resolve('@sparticuz/chromium')).href)).default.executablePath():'/usr/bin/chromium');
const files=readdirSync(join(root,'migrations')).filter(x=>x.endsWith('.sql')).sort();
function makeNode(i){
 const local=new DatabaseSync(':memory:');local.exec('PRAGMA foreign_keys=ON');local.exec(files.filter(f=>i!==2||!f.startsWith('0048_')).map(x=>readFileSync(join(root,'migrations',x),'utf8')).join('\n'));
 const db={prepare(q){const stmt=local.prepare(q);return{bind(...args){return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args),execute:()=>/^\s*SELECT\b/i.test(q)?{results:stmt.all(...args)}:stmt.run(...args)}}}},batch:async statements=>{local.exec('BEGIN IMMEDIATE');try{const r=statements.map(s=>s.execute());local.exec('COMMIT');return r;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const origin='https://'+['sender','viewer','legacy'][i]+'.screenlab.workers.dev',key=String(i+1).repeat(32);
 return {origin,key,local,env:{OWNER_KEY:key,DB:db,ASSETS:{fetch:async()=>Response.json({version:'1.9.214'})}}};
}
const nodes=[0,1,2].map(makeNode),map=new Map(nodes.map(n=>[n.origin,n])),[a,b,c]=nodes,oldFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{const u=new URL(typeof url==='string'?url:url.url||String(url)),n=map.get(u.origin);if(!n)throw Error('external network disabled');return worker.fetch(new Request(url,opts),n.env);};
const call=async(n,path,body)=>{const r=await worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);assert.equal(r.status,200);return r.json();};
let browser,ctx,p1,p2,phase='setup';const errors=[],signals=[];
try{
 for(const [n,name] of [[a,'Sender'],[b,'Recipient'],[c,'Legacy']])await call(n,'/api/profile',{name});
 const contact=(await call(b,'/api/connect',{link:(await call(a,'/api/invite',{})).link})).id;
 await call(c,'/api/connect',{link:(await call(a,'/api/invite',{})).link});
 browser=await chromium.launch({executablePath:chromiumBin,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'ru-RU',serviceWorkers:'block'});
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),n=map.get(u.origin);if(!n){await route.abort();return;}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/federation/')){
   if(u.pathname==='/api/screen-share-send')signals.push({origin:u.origin,...req.postDataJSON()});
   const response=await worker.fetch(new Request(u.href,{method:req.method(),headers:req.headers(),body:req.method()==='GET'||req.method()==='HEAD'?undefined:req.postDataBuffer()}),n.env);
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:Buffer.from(await response.arrayBuffer())});return;
  }
  const path=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[A-Za-z0-9._-]+$/.test(path)||!existsSync(join(root,'public',path))){await route.fulfill({status:404,body:'not found'});return;}
  await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:readFileSync(join(root,'public',path))});
 });
 await ctx.addInitScript(()=>{
  window.NativeRTC=window.RTCPeerConnection;window.__captures=[];window.__mic=0;window.__pc=[];window.__tracks=[];
  // Private real screen capture is NEVER invoked. A generated, colored
  // canvas supplies the track for this explicit synthetic regression only.
  function synthetic(){
   const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const dc=canvas.getContext('2d');
   const stream=canvas.captureStream(10);let n=0;const paint=()=>{dc.fillStyle=n++%2?'#2255aa':'#ffee44';dc.fillRect(0,0,320,180);dc.fillStyle='#111';dc.fillRect(10,10,100,40);};paint();
   const tm=setInterval(paint,100),track=stream.getVideoTracks()[0],stop=track.stop.bind(track);track.stop=()=>{clearInterval(tm);stop();};window.__tracks.push(track);return stream;
  }
  window.__synthetic=synthetic;
  Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async constraints=>{window.__captures.push({constraints,gesture:navigator.userActivation.isActive});if(window.__deny)throw new DOMException('fixture denied','NotAllowedError');const s=synthetic();window.__display=s.getVideoTracks()[0];return s;}});
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.__mic++;throw Error('camera or microphone not permitted in synthetic screen fixture');}});
  const wire=kind=>'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na='+(kind==='offer'?'sendonly':'recvonly')+'\r\na=candidate:synthetic\r\n';
  window.RTCPeerConnection=class {
   constructor(){this.connectionState='new';this.iceGatheringState='complete';this.signalingState='stable';this.ts=[];window.__pc.push(this);}
   addTransceiver(track,o){const t={sender:{track},receiver:{track:null},direction:o.direction};this.ts.push(t);return t;}
   getTransceivers(){return this.ts;}
   async createOffer(){return {type:'offer',sdp:wire('offer')};}
   async createAnswer(){return {type:'answer',sdp:wire('answer')};}
   async setLocalDescription(d){this.localDescription=d;this.signalingState=d.type==='offer'?'have-local-offer':'stable';}
   async setRemoteDescription(d){this.remoteDescription=d;this.signalingState=d.type==='offer'?'have-remote-offer':'stable';if(d.type==='offer'){this.fixtureStream=synthetic();this.ts=[{sender:{track:null},receiver:{track:this.fixtureStream.getVideoTracks()[0]},direction:'recvonly'}];}}
   connect(){this.connectionState='connected';this.onconnectionstatechange?.();if(this.fixtureStream)this.ontrack?.({track:this.fixtureStream.getVideoTracks()[0]});}
   close(){this.connectionState='closed';this.fixtureStream?.getTracks().forEach(t=>t.stop());}
  }
 });
 const login=async(n,viewport)=>{const page=await ctx.newPage();if(viewport)await page.setViewportSize(viewport);page.on('pageerror',e=>errors.push(e.message));await page.goto(n.origin+'/');await page.locator('#key').fill(n.key);await page.locator('#login-form button').click();await page.locator('#app').waitFor({state:'visible',timeout:30000});await page.bringToFront();return page;};
 p1=await login(a);p2=await login(b,{width:390,height:844});await p1.bringToFront();
 const open=async()=>{await p1.locator('#settings').click();await p1.locator('.settings-row').filter({has:p1.locator('.settings-label',{hasText:'Поделиться экраном'})}).click();await p1.getByRole('heading',{name:'Поделиться экраном',exact:true}).waitFor();};
 const dialog=page=>page.locator('dialog.screen-share-call');
 const counts=page=>page.evaluate(()=>({capture:window.__captures.length,mic:window.__mic,pc:window.__pc.length}));
 phase='legacy capability and no gesture';
 await open();assert.deepEqual(await counts(p1),{capture:0,mic:0,pc:0});
 await p1.getByRole('button',{name:'Legacy',exact:true}).click();await p1.getByText('Показ экрана у собеседника недоступен. Обновите приложение и сервер.',{exact:true}).waitFor();assert.equal(await p1.getByRole('button',{name:'Выбрать экран',exact:true}).count(),0);assert.deepEqual(await counts(p1),{capture:0,mic:0,pc:0});
 await p1.getByRole('button',{name:'Recipient',exact:true}).click();const choose=p1.getByRole('button',{name:'Выбрать экран',exact:true});await choose.waitFor();assert.deepEqual(await counts(p1),{capture:0,mic:0,pc:0});await choose.evaluate(e=>e.click());assert.deepEqual(await counts(p1),{capture:0,mic:0,pc:0});
 phase='explicit outgoing picker and incoming decline';
 await choose.click();await dialog(p1).getByText('Ожидаем согласия собеседника. Экран ещё не передаётся.',{exact:true}).waitFor();assert.deepEqual(await p1.evaluate(()=>window.__captures),[{constraints:{video:true,audio:false},gesture:true}]);
 await p2.bringToFront();await dialog(p2).getByText('Собеседник предлагает показать свой экран',{exact:true}).waitFor({timeout:12000});assert.deepEqual(await counts(p2),{capture:0,mic:0,pc:0});
 await dialog(p2).getByRole('button',{name:'Отклонить',exact:true}).click();await dialog(p2).waitFor({state:'detached'});await p1.bringToFront();await dialog(p1).waitFor({state:'detached',timeout:12000});assert.equal(await p1.evaluate(()=>window.__display.readyState),'ended');assert.deepEqual(await counts(p2),{capture:0,mic:0,pc:0});
 phase='new session with explicit acceptance';
 await open();await p1.getByRole('button',{name:'Recipient',exact:true}).click();await choose.waitFor();await choose.click();await dialog(p1).getByText('Ожидаем согласия собеседника. Экран ещё не передаётся.',{exact:true}).waitFor();
 await p2.bringToFront();await dialog(p2).getByRole('button',{name:'Смотреть экран',exact:true}).waitFor({timeout:12000});assert.deepEqual(await counts(p2),{capture:0,mic:0,pc:0});await dialog(p2).getByRole('button',{name:'Смотреть экран',exact:true}).evaluate(e=>e.click());assert.deepEqual(await counts(p2),{capture:0,mic:0,pc:0});await dialog(p2).getByRole('button',{name:'Смотреть экран',exact:true}).click();await dialog(p2).getByText('Устанавливаем прямое соединение…',{exact:true}).waitFor();
 assert.deepEqual(await counts(p2),{capture:0,mic:0,pc:1});
 await p1.bringToFront();await dialog(p1).getByText('Устанавливаем прямое соединение…',{exact:true}).waitFor({timeout:12000});
 assert.equal(await p1.evaluate(()=>window.__pc.at(-1).ts[0].direction),'sendonly');assert.equal(await p2.evaluate(()=>window.__pc.at(-1).ts[0].direction),'recvonly');
 await p1.evaluate(()=>window.__pc.at(-1).connect());await dialog(p1).getByText('Соединение установлено. Показ включён; просмотр не подтверждён.',{exact:true}).waitFor();
 await p2.bringToFront();await p2.evaluate(()=>window.__pc.at(-1).connect());
 await dialog(p2).getByText('Экран собеседника · изображение получено',{exact:true}).waitFor({timeout:12000});assert.equal(await dialog(p2).locator('video.call-remote').evaluate(v=>v.videoWidth),320);
 phase='native ended event fixture';
 await p1.bringToFront();await p1.evaluate(()=>window.__display.dispatchEvent(new Event('ended')));
 await dialog(p1).waitFor({state:'detached',timeout:2000});assert.equal(await p1.evaluate(()=>window.__display.readyState),'ended');
 await p2.bringToFront();await dialog(p2).waitFor({state:'detached',timeout:12000});assert.equal(await p2.evaluate(()=>window.__tracks.every(t=>t.readyState==='ended')),true);
 assert.ok(signals.every(x=>x.mode==='screen'&&(!x.sdp||!x.sdp.includes('m=audio'))));assert.equal(a.local.prepare('SELECT count(*) n FROM call_history').get().n,0);assert.equal(b.local.prepare('SELECT count(*) n FROM call_history').get().n,0);
 phase='native SDP only, no ICE or screen capture';
 const native=await p1.evaluate(async()=>{
  const a=new NativeRTC({iceServers:[]}),b=new NativeRTC({iceServers:[]}),stream=window.__synthetic();
  try{a.addTransceiver(stream.getVideoTracks()[0],{direction:'sendonly',streams:[stream]});const offer=await a.createOffer();await b.setRemoteDescription(offer);const ts=b.getTransceivers();ts[0].direction='recvonly';const answer=await b.createAnswer();return{offer:offer.sdp,answer:answer.sdp,one:ts.length===1&&ts[0].sender.track===null&&ts[0].receiver.track.kind==='video'};}
  finally{a.close();b.close();stream.getTracks().forEach(t=>t.stop());}
 });
 for(const [file,end] of [['public/app.js','function screenShareSupported'],['src/worker.js','const validScreenCall']]){
  const source=readFileSync(join(root,file),'utf8'),start=source.indexOf('function screenShareSdp('),stop=source.indexOf(end,start),validate=new Function(source.slice(start,stop)+';return screenShareSdp;')();
  assert.equal(validate('offer',native.offer),true);assert.equal(validate('answer',native.answer),true);
 }
 assert.equal(native.one,true);
 assert.deepEqual(errors,[]);console.log('PASS actual Chromium 1440×900 sender / 390×844 viewer: legacy gate; programmatic click refused; native picker mocked by generated video only; decline; explicit viewer consent; sendonly/recvonly fake transport; frame receipt; ended cleanup; native SDP compatibility without ICE or actual capture.');
} catch(e){console.error('FAIL phase',phase);throw e;}
finally{await browser?.close();globalThis.fetch=oldFetch;for(const n of nodes)n.local.close();}
