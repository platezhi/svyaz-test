import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const app=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const pick=x=>app.split('\n').find(l=>l.startsWith(x));
const focusHelper=app.slice(app.indexOf('function installComposerSendFocus('),app.indexOf('// Measure the real textarea'));
const helper=app.slice(app.indexOf('// Ordinary text drafts'),app.indexOf('// End ordinary draft helpers.'));
function fixture(){
 const elements=new Map(),calls=[],toasts=[],focus=[],noop=()=>{},classList={add:noop,remove:noop,toggle:noop,contains:()=>false},contacts=[{id:'A',peer:'https://a.invalid'},{id:'B',peer:'https://b.invalid'}];
 const $=id=>{if(!elements.has(id))elements.set(id,{value:'',classList,focus:()=>focus.push(ctx.active)});return elements.get(id);};
 let request=null,prepare=null,sequence=0,tag=0,mobile=false,visible=true;
 const ctx=vm.createContext({$,document:{hidden:false},window:{matchMedia:()=>({matches:mobile})},active:null,key:'owner',busy:false,messages:[],more:false,lastSignature:'',mediaChosenContact:null,chatCache:new Map(),contacts,clearInlineGptDraft:noop,cancelInlineRecording:noop,closeMediaViewIfOpen:noop,clearInlineRecordedPlayers:noop,clearChatSearch:noop,saveChatCache:noop,renderInlineGptTools:noop,renderRecordDraft:noop,renderMediaUploadDraft:noop,drawLock:noop,uiText:x=>x,chatTag:()=>String(tag),currentChatTag:()=>String(tag),setPeerProfile:noop,updateChatCallActions:noop,updateE2eeHeader:noop,resizeComposerInput:noop,renderContacts:noop,renderMessages:noop,scheduleVisibleRead:noop,loadMessages:async()=>{},status:noop,inlineRecord:null,recordUpload:null,composerHasObject:()=>false,e2eeRequiresProtection:async()=>false,forwardRecipientProtection:async id=>ctx.e2eeRequiresProtection(id),forwardRecipientSiblingProtected:()=>false,gptMention:/^@GPT/,sendInlineGpt:async()=>{throw Error('unexpected GPT');},id:()=>String(++sequence),prepareE2eeText:async(c,id,text)=>prepare?await prepare(c,id,text):'wire:'+id+':'+text,api:async(path,body)=>{calls.push({...body});return request?await request(path,body):{delivered:true};},refresh:async()=>{},scrollLatest:noop,toast:t=>toasts.push(t)});
 const sendButton={events:{},disabled:false,addEventListener(k,fn){this.events[k]=fn;}};$('composer').querySelector=()=>sendButton;ctx.composerComposing=false;
 vm.runInContext(focusHelper+'\n'+helper+'\n'+pick('function setComposerText(')+'\n'+pick('function select(c,open=true)')+'\n'+pick("$('composer').onsubmit=")+'\n'+pick("installComposerSendFocus($('composer')"),ctx);
 $('app').classList={...classList,contains:()=>visible};
 const select=id=>ctx.select(contacts.find(c=>c.id===id)),write=x=>{$('message').value=x;ctx.ordinaryRemember();};
 return {ctx,contacts,calls,toasts,focus,select,write,sendButton,field:$('message'),read:()=>$('message').value,send:()=>$('composer').onsubmit({preventDefault:noop}),sendForward:guard=>$('composer').onsubmit({preventDefault:noop,mediaCaption:true,forwardGuard:guard}),request:f=>request=f,prepare:f=>prepare=f,tag:()=>tag++,mobileBack:()=>{mobile=true;visible=false;},modal:()=>{$('modal').open=true;},hidden:()=>{ctx.document.hidden=true;}};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('actual select and composer isolate contact text; switching restores only its own draft',async()=>{
 const f=fixture();f.select('A');f.write('A-only');f.select('B');assert.equal(f.read(),'');f.write('B-only');f.select('A');assert.equal(f.read(),'A-only');f.select('B');await f.send();assert.deepEqual(f.calls,[{contact:'B',id:'1',text:'wire:1:B-only'}]);assert.equal(f.read(),'');f.select('A');assert.equal(f.read(),'A-only');await f.send();assert.equal(f.calls.at(-1).contact,'A');
});
test('A ambiguous failure while B typed preserves both; same ID and wire only on explicit retry',async()=>{
 const f=fixture();f.select('A');f.write('A message');let reject;f.request(()=>new Promise((_,r)=>reject=r));const sent=f.send();await tick();f.select('B');f.write('B new');reject(Error('synthetic network'));await sent;assert.equal(f.read(),'B new');assert.deepEqual(f.focus,[]);assert.equal(f.calls.length,1);assert.match(f.toasts.at(-1),/не подтверждена/);f.select('A');assert.equal(f.read(),'A message');f.request(null);await f.send();assert.deepEqual(f.calls[0],f.calls[1]);assert.deepEqual(f.focus,['A']);
});
test('new draft in same contact wins after failure even if erased',async()=>{
 for(const latest of ['A newer','']){
  const f=fixture();f.select('A');f.write('A old');let reject;f.request(()=>new Promise((_,r)=>reject=r));const sent=f.send();await tick();f.write('started editing');f.write(latest);reject(Error('synthetic failure'));await sent;assert.equal(f.read(),latest);assert.equal(f.calls.length,1);
 }
});
test('session reset, peer change, archive and delete discard drafts and block stale async encryption/send',async()=>{
 const f=fixture();f.select('A');f.write('A confidential');let resume;f.prepare(()=>new Promise(r=>resume=r));const sent=f.send();await tick();f.ctx.ordinaryResetDrafts();f.ctx.key='other';f.select('B');f.write('other owner');resume('old wire');await sent;assert.equal(f.calls.length,0);assert.equal(f.read(),'other owner');assert.equal(f.focus.length,0);
 f.select('A');assert.equal(f.read(),'');f.write('old peer');f.contacts[0].peer='https://replaced.invalid';f.ctx.ordinaryPruneDrafts();f.select('A');assert.equal(f.read(),'');f.write('archive text');f.contacts[0].archived=true;f.ctx.ordinaryPruneDrafts();assert.equal(f.read(),'');f.contacts[0].archived=false;f.select('A');f.write('delete me');f.ctx.ordinaryDropDraft('A');f.select('B');f.select('A');assert.equal(f.read(),'');
});
test('confirmed rejection retries fresh ID; ambiguous retry refuses changed crypto tag',async()=>{
 const f=fixture();f.select('A');f.write('reject');f.request(async()=>{throw Object.assign(Error('reject'),{status:400});});await f.send();assert.equal(f.read(),'reject');f.request(null);await f.send();assert.notEqual(f.calls[0].id,f.calls[1].id);
 f.write('uncertain');f.request(async()=>{throw Error('lost response');});await f.send();const count=f.calls.length;f.tag();await f.send();assert.equal(f.calls.length,count);assert.match(f.toasts.at(-1),/не подтверждена/);
});
test('reset and deletion hooks in real entry points',()=>{
 assert.match(app,/async function login\(value\)\{ordinaryResetDrafts\(\)/);assert.match(app,/'logout','gray',async\(\)=>\{ordinaryResetDrafts\(\)/);
 assert.match(app,/await api\('remove',\{id:c.id\}\);ordinaryDropDraft\(c.id\)/);assert.match(app,/contacts=d.contacts;ordinaryPruneDrafts\(\);/);
});

test('uncertain prior send keeps same id/wire through later 409/429/401; changed tag blocks rather than creating new id',async()=>{for(const status of [409,429,401]){
 const f=fixture();f.select('A');f.write('unknown');f.request(async()=>{throw Error('network');});await f.send();f.request(async()=>{throw Object.assign(Error('later rejected'),{status});});await f.send();assert.equal(f.read(),'unknown');assert.deepEqual(f.calls[0],f.calls[1]);assert.match(f.toasts.at(-1),/не подтверждена/);f.request(null);await f.send();assert.deepEqual(f.calls[0],f.calls[2]);
 }});
test('hidden mobile list, open modal or background document never focuses composer on send completion',async()=>{for(const leave of ['mobileBack','modal','hidden']){
 const f=fixture();f.select('A');f.write('question');let resolve;f.request(()=>new Promise(r=>resolve=r));const sent=f.send();await tick();f[leave]();resolve({delivered:true});await sent;assert.equal(f.focus.length,0);
 }});

test('first focused touch keeps viewport stable; one native submit invokes ordinary send exactly once and failure retains draft',async()=>{
 const f=fixture();f.select('A');f.write('first tap');f.ctx.document.activeElement=f.field;
 const down={pointerType:'touch',button:0,isPrimary:true,cancelable:true,preventDefault(){this.defaultPrevented=true;}};
 f.sendButton.events.pointerdown(down);assert.equal(down.defaultPrevented,true);assert.equal(f.calls.length,0);assert.equal(f.read(),'first tap');
 // Browser's native click/form-submit follows independently, once.
 await f.send();assert.equal(f.calls.length,1);assert.equal(f.read(),'');
 f.write('retry this');f.ctx.document.activeElement=f.field;f.request(async()=>{throw Error('synthetic send failed');});
 const next={...down,defaultPrevented:false};f.sendButton.events.pointerdown(next);assert.equal(next.defaultPrevented,true);await f.send();assert.equal(f.calls.length,2);assert.equal(f.read(),'retry this');
});


test('confirmed forward uses ordinary composer, never media/AI, and rechecks recipient/source protection after async preparation',async()=>{
 const f=fixture();f.select('A');f.write('forwarded text');f.prepare(async(c,id,text)=>text);
 f.ctx.submitInlineMediaDraft=()=>{throw Error('unexpected media send');};
 let checked=0;await f.sendForward({current:()=>true,protection:async()=>{checked++;return true;}});
 assert.equal(checked,1);assert.deepEqual(f.calls,[{contact:'A',id:'1',text:'forwarded text'}]);
 for(const change of ['identity','protected','encrypted-wire']){
  const g=fixture();g.select('A');g.write('forward blocked');let release,valid=true,protectedNow=false;
  g.prepare(()=>new Promise(r=>release=r));const sending=g.sendForward({current:()=>valid,protection:async()=>!protectedNow});
  await tick();if(change==='identity')valid=false;if(change==='protected')protectedNow=true;
  release(change==='encrypted-wire'?'SVYAZ_E2EE1:opaque':'forward blocked');await sending;
  assert.equal(g.calls.length,0);assert.equal(g.read(),'');assert.match(g.toasts.at(-1),/Пересылка остановлена/);
 }
});
test('forward ambiguous network failure preserves ordinary stable retry, no automatic second send',async()=>{
 const f=fixture();f.select('A');f.write('forwarded retry');f.prepare(async(c,id,text)=>text);
 f.request(async()=>{throw Error('network');});await f.sendForward({current:()=>true,protection:async()=>true});
 assert.equal(f.read(),'forwarded retry');assert.equal(f.calls.length,1);assert.match(f.toasts.at(-1),/не подтверждена/);
 f.request(null);await f.send();assert.deepEqual(f.calls[0],f.calls[1]);
});

test('explicit forward origin and source protection persist on manual composer retry, even after definite rejection',async()=>{
 const f=fixture();f.select('A');f.write('forwarded retry');f.prepare(async(c,id,text)=>text);
 f.request(async()=>{throw Object.assign(Error('competing history'),{status:409});});
 const guard={peer:'https://a.invalid',source:{contact:'B',peer:'https://b.invalid',local:null,remote:null},current:()=>true,protection:async()=>true};
 await f.sendForward(guard);assert.equal(f.calls.length,1);assert.equal(f.calls[0].forwardPeer,guard.peer);
 f.ctx.e2eeRequiresProtection=async id=>id==='B';await f.send();assert.equal(f.calls.length,1);assert.equal(f.read(),'forwarded retry');
 f.ctx.e2eeRequiresProtection=async()=>false;f.request(null);await f.send();assert.deepEqual(f.calls[0],f.calls[1]);
});

test('forwardPaused explicit result retains same-ID manual composer retry instead of queued success',async()=>{
 const f=fixture();f.select('A');f.write('paused text');f.prepare(async(c,id,text)=>text);
 f.request(async()=>({delivered:false,forwardPaused:true}));await f.sendForward({peer:'https://a.invalid',current:()=>true,protection:async()=>true});
 assert.equal(f.read(),'paused text');assert.match(f.toasts.at(-1),/не подтверждена/);assert.equal(f.calls.length,1);
 f.request(null);await f.send();assert.deepEqual(f.calls[0],f.calls[1]);assert.equal(f.read(),'');
});
