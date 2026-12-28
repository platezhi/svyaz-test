import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const source=app.slice(app.indexOf('// Ordinary direct message actions.'),app.indexOf('function renderMessages(force=false,prepend=false)'));
class E{
 constructor(tag,text='',cl=''){this.tag=tag;this.textContent=text??'';this.className=cl;this.children=[];this.attrs={};this.events={};this.value='';this.scrollTop=0;this.isConnected=true;this.style={};this.classList={contains:x=>this.className.split(' ').includes(x)};}
 append(...n){for(const x of n){x.parent=this;x.isConnected=true;}this.children.push(...n);}
 prepend(...n){for(const x of n){x.parent=this;x.isConnected=true;}this.children.unshift(...n);}
 replaceChildren(...n){for(const x of this.children)x.isConnected=false;this.children=[];this.append(...n);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.isConnected=false;}
 contains(x){return this===x||this.children.some(y=>y.contains(x));}
 getBoundingClientRect(){return this.className.includes('direct-message-actions')?{width:200,height:this.children.length*44+10,top:0,bottom:0,left:0,right:0}:{left:120,right:300,top:400,bottom:460,width:180,height:60};}
 setAttribute(k,v){this.attrs[k]=v;}
 removeAttribute(k){delete this.attrs[k];}
 addEventListener(k,fn){this.events[k]=fn;} removeEventListener(k,fn){if(this.events[k]===fn)delete this.events[k];}
 focus(){this.focused=true;}
}
const node=(...x)=>new E(...x),find=(e,p)=>p(e)?e:e.children.map(c=>find(c,p)).find(Boolean);
function fixture(options={}){
 const c={id:'a',peer:'https://a.fixture',name:'A',archived:!!options.archived,...(options.protected?{e2ee_secure:1}:{}),...(options.pending?{e2ee_local:'pending'}:{})},target={id:'b',peer:'https://b.fixture',name:'B'},m={id:'m',body:'ordinary message',direction:'out',delivered:1,local_edited_at:null,...options.message};
 if(options.old)delete m.local_edited_at;
 const elements={modal:node('dialog'),'modal-title':node('h2'),'modal-body':node('div'),message:node('textarea'),composer:node('form'),messages:node('div'),body:node('body')};elements.modal.open=false;elements.message.value=options.draft||'';
 const events=[],timers=new Map(),requests=[],toasts=[];let messageId=0,seq=0,selection=false,holdProtection=null,pinned=!!options.pinned;const targetPins=new Set();
 const drafts=new Map(options.targetDraft?[['b',{text:options.targetDraft}]]:[]),setConnected=(e,v)=>{e.isConnected=v;e.children.forEach(x=>setConnected(x,v));};
 const ctx=vm.createContext({URL,groupsComposeAvatar:c=>node('span',c.name?.slice(0,1),'avatar'),createUiGlyph:(id,size)=>{const svg=node('svg');svg.setAttribute('data-glyph',id);svg.setAttribute('width',size);return svg;},key:'synthetic-session-not-real',syncSession:1,syncTransition:false,active:'a',contacts:[c,target],messages:[m],document:{body:elements.body,hidden:false,events:{},addEventListener(k,f){this.events[k]=f;},removeEventListener(k){delete this.events[k];},getSelection:()=>({isCollapsed:!selection,toString:()=>selection?'selected':''})},window:{innerWidth:390,innerHeight:844,addEventListener(){},removeEventListener(){}},$:x=>elements[x],uiText:x=>x,uiLocale:()=>'ru-RU',node,btn:(t,f,cl)=>Object.assign(node('button',t,cl),{onclick:f}),
  modal(title,...children){elements['modal-body'].children.forEach(x=>setConnected(x,false));elements['modal-body'].children=children;children.forEach(x=>setConnected(x,true));elements['modal-title'].textContent=title;elements.modal.open=true;},closeModal(){elements['modal-body'].children.forEach(x=>setConnected(x,false));elements.modal.open=false;events.push('close');},modalBack(){elements.modal.open=false;},
  ordinaryHistoryVisible:()=>true,ordinaryRemember(){drafts.set(ctx.active,{text:elements.message.value,...(drafts.get(ctx.active)?.retry?{retry:drafts.get(ctx.active).retry}:{})});},ordinaryDrafts:drafts,mediaUploadDrafts:new Map(),recordDrafts:new Map(),busy:false,inlineRecord:null,recordUpload:null,
  securePrefix:'SVYAZ_E2EE1:',parseAgentLabel:x=>/^GPT \(/.test(x),gptMention:/(^|\s)@(gpt|grok|claude|gemini|deepseek)(?=\s|$|[,.:!?])/i,hideGptSecrets:x=>x.includes('#key=')?'hidden':x,e2eeRequiresProtection:async id=>holdProtection?await holdProtection:!!((options.protected||pinned)&&id==='a'||targetPins.has(id)),
  id:()=>String(++messageId).padStart(32,'0'),currentChatTag:id=>JSON.stringify([ctx.contacts.find(c=>c.id===id)?.peer,ctx.contacts.find(c=>c.id===id)?.e2ee_secure]),prepareE2eeText:async(id,mid,text)=>options.prepare?options.prepare(id,mid,text):text,
  setComposerText:text=>{elements.message.value=text;events.push(['draft',text]);},select(contact){ctx.active=contact.id;elements.message.value=drafts.get(contact.id)?.text||'';events.push(['select',contact.id]);},
  setTimeout:(fn)=>{timers.set(++seq,fn);return seq;},clearTimeout:id=>timers.delete(id),toast:text=>toasts.push(text),
  navigator:{clipboard:{writeText:async text=>events.push(['copy',text])},...options.navigator},api:async(path,body)=>{requests.push({path,body});if(path==='send')return options.send?options.send(body):{delivered:true};if(path==='media-forward')return options.mediaForward?options.mediaForward(body):{complete:true,delivered:true};return {ok:true,scope:'local',editedAt:123};},validMediaDescriptor:m=>Number.isSafeInteger(m.media?.size)&&m.media.size>0&&m.media.size<=4194304&&/^[a-f0-9]{64}$/.test(m.media.digest),mediaTitle:()=> 'Фото',safeMediaName:n=>n,mediaSize:n=>n+' bytes',chatCache:new Map(),chatFetches:new Map(),renderMessages(){events.push('render');},refresh:async()=>events.push('refresh')
 });
 vm.runInContext(source+'\nglobalThis.actions={install:installDirectMessageActions,context:messageActionContext,open:openDirectMessageActions,close:closeDirectMessageActions,forward:openMessageForwardText};',ctx);
 elements.composer.onsubmit=async e=>{if(e.forwardGuard.current()&&await e.forwardGuard.protection()&&e.forwardGuard.current()){requests.push({path:'send',body:{contact:ctx.active,text:elements.message.value},ordinary:true,mediaCaption:e.mediaCaption});elements.message.value='';}};
 const bubble=node('div');ctx.actions.install(bubble,c,m);
 const menu=()=>elements.body.children[0];const button=label=>{const root=menu()||elements['modal-body'];const b=find(root,e=>e.tag==='button'&&(e.textContent===label||e.attrs['aria-label']?.startsWith(label+' · ')));assert.ok(b,label);return b;};
 const open=()=>ctx.actions.open(ctx.actions.context(c,m),bubble);
 const labels=()=>menu()?.children.filter(y=>y.tag==='button').map(y=>y.textContent)||[];
 let ev={pointerId:1,isPrimary:true,button:0,pointerType:'touch',clientX:20,clientY:20,target:{closest:()=>null},preventDefault(){this.prevented=true;}};
 return {ctx,elements,c,target,m,bubble,button,open,labels,menu,events,requests,toasts,timers,drafts,press(extra={}){bubble.events.pointerdown({...ev,...extra});},move(extra={}){bubble.events.pointermove({...ev,...extra});},fire(){for(const fn of [...timers.values()])fn();},selected:v=>selection=v,hold:p=>holdProtection=p,pin:v=>pinned=v,pinTarget:(id,v)=>v?targetPins.add(id):targetPins.delete(id),ev};
}
test('long hold, context menu and keyboard use compact actions; pointer movement, scroll, selected text and media controls do not intercept',()=>{
 let f=fixture();f.press();assert.equal(f.bubble.attrs['data-message-action-press'],'1');f.move({clientX:40});assert.equal(f.bubble.attrs['data-message-action-press'],undefined);f.fire();assert.equal(f.elements.modal.open,false);
 f.press();f.elements.messages.scrollTop=20;f.fire();assert.equal(f.elements.modal.open,false);f.elements.messages.scrollTop=0;
 f.selected(true);f.press();f.fire();assert.equal(f.elements.modal.open,false);f.selected(false);
 f.press({target:{closest:()=>({})}});f.fire();assert.equal(f.elements.modal.open,false);
 f.press();f.fire();assert.equal(f.elements.modal.open,false);assert.ok(f.menu());assert.deepEqual(f.labels(),['Ответить','Переслать','Копировать','Изменить у себя','Удалить у себя','Выбрать']);assert.equal(f.menu().attrs.role,'menu');assert.equal(f.menu().style.left,'120px');assert.equal(f.menu().style.top,'466px');
 f=fixture();const ev={...f.ev,pointerType:'mouse'};f.bubble.events.contextmenu(ev);assert.equal(ev.prevented,true);assert.ok(f.menu());assert.equal(f.elements.modal.open,false);
 f=fixture();const key={target:f.bubble,key:'F10',shiftKey:true,preventDefault(){this.prevented=true;}};f.bubble.events.keydown(key);assert.equal(key.prevented,true);assert.ok(f.menu());assert.equal(f.elements.modal.open,false);
});
test('copy and visible reply preserve draft; no paid mention, key or protected/archived quote transfer',async()=>{
 let f=fixture();f.open();await f.button('Копировать').onclick();assert.deepEqual(f.events,[['copy','ordinary message']]);assert.equal(f.menu(),undefined);assert.deepEqual(f.requests,[]);
 f=fixture({draft:'existing draft'});f.open();await f.button('Ответить').onclick();assert.equal(f.elements.message.value,'> ordinary message\n\nexisting draft');assert.deepEqual(f.requests,[]);
 f=fixture({message:{body:'@GPT do something'}});f.open();assert.ok(!f.labels().includes('Переслать'));assert.ok(!f.labels().includes('Ответить'));assert.equal(f.elements.message.value,'');
 f=fixture({protected:true});f.open();assert.deepEqual(f.labels(),['Копировать','Удалить у себя']);
 f=fixture({protected:true,message:{body:'SVYAZ_E2EE1:opaque',e2eeDisplay:'verified'}});f.open();assert.deepEqual(f.labels(),['Удалить у себя']);
 f=fixture({archived:true});f.open();assert.deepEqual(f.labels(),['Копировать']);
 f=fixture({message:{media:{digest:'d',mime:'audio/mp4'},body:'voice label'}});f.open();assert.deepEqual(f.labels(),['Ответить','Открыть / сохранить','Удалить у себя']);await f.button('Ответить').onclick();assert.equal(f.elements.message.value,'> [Голосовое сообщение]\n\n');
});
test('forward searches name and peer, shows explicit recipient and preview, sends native pipeline only after confirmation',async()=>{
 let f=fixture();f.open();await f.button('Переслать').onclick();const input=find(f.elements['modal-body'],e=>e.tag==='input');assert.equal(input.attrs['aria-label'],'Поиск получателя');
 input.value='not a contact';input.oninput();assert.equal(find(f.elements['modal-body'],e=>e.tag==='button'&&e.textContent==='B'),undefined);
 input.value='b.fixture';input.oninput();const row=f.button('B');assert.equal(row.className,'new-compose-contact forward-recipient-row');assert.ok(row.children.some(x=>x.className==='avatar'));assert.equal(find(row,x=>x.textContent==='https://b.fixture'),undefined);await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();assert.equal(f.elements['modal-title'].textContent,'Переслать сообщение');assert.equal(f.ctx.active,'a');assert.deepEqual(f.requests,[]);assert.ok(find(f.elements['modal-body'],e=>e.textContent==='https://b.fixture'));
 const confirm=f.button('Отправить');await confirm.onclick();await confirm.onclick();assert.equal(f.ctx.active,'b');assert.equal(f.elements.message.value,'');assert.deepEqual(f.requests.map(r=>[r.body.contact,r.body.text,r.mediaCaption]),[['b','Пересланное сообщение:\nordinary message',true]]);
 for(const draft of ['do not overwrite',' ']){f=fixture({targetDraft:draft});f.open();await f.button('Переслать').onclick();await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();await f.button('Отправить').onclick();assert.equal(f.ctx.active,'a');assert.equal(f.drafts.get('b').text,draft);assert.deepEqual(f.requests,[]);}
 f=fixture();f.open();await f.button('Переслать').onclick();await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();let release;f.hold(new Promise(r=>release=r));const sending=f.button('Отправить').onclick();f.ctx.closeModal();release(false);await sending;assert.equal(f.ctx.active,'a');assert.deepEqual(f.requests,[]);
 f=fixture();f.open();await f.button('Переслать').onclick();await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();f.target.peer='https://replacement.fixture';await f.button('Отправить').onclick();assert.deepEqual(f.requests,[]);
 f=fixture();f.open();await f.button('Переслать').onclick();await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();f.c.e2ee_secure=1;await f.button('Отправить').onclick();assert.deepEqual(f.requests,[]);
 f=fixture();f.open();await f.button('Переслать').onclick();await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();f.drafts.set('b',{text:'',retry:{id:'old'}});await f.button('Отправить').onclick();assert.deepEqual(f.requests,[]);
});
test('local-only edit/delete require explicit final click, current source, preserve older DB behavior and show exact scope',async()=>{
 let f=fixture();f.open();await f.button('Удалить у себя').onclick();assert.deepEqual(f.requests,[]);assert.equal(f.elements['modal-title'].textContent,'Удалить у себя?');await f.button('Удалить у себя').onclick();assert.deepEqual(f.requests.map(x=>[x.path,x.body.scope,x.body.action]),[['message-local','local','delete']]);assert.equal(f.ctx.messages.length,0);
 f=fixture();f.open();await f.button('Изменить у себя').onclick();find(f.elements['modal-body'],x=>x.tag==='textarea').value='replacement';await f.button('Сохранить у себя').onclick();assert.equal(f.requests[0].body.expected,'ordinary message');assert.equal(f.ctx.messages[0].local_edited_at,123);assert.equal(f.ctx.messages[0].body,'replacement');
 f=fixture({old:true});f.open();assert.ok(!f.labels().includes('Изменить у себя'));assert.ok(f.labels().includes('Удалить у себя'));
 f=fixture();f.open();await f.button('Удалить у себя').onclick();const stale=f.button('Удалить у себя');f.ctx.active='b';await stale.onclick();assert.deepEqual(f.requests,[]);
});


test('pending key exchange is not actual plaintext encryption: local copy immediate, draft actions after verified local state; pinned state stays conservative',async()=>{
 let f=fixture({pending:true});f.open();assert.deepEqual(f.labels(),['Копировать','Удалить у себя']);await new Promise(r=>setImmediate(r));assert.deepEqual(f.labels(),['Ответить','Переслать','Копировать','Изменить у себя','Удалить у себя']);
 f=fixture({pending:true,pinned:true});f.open();await new Promise(r=>setImmediate(r));assert.deepEqual(f.labels(),['Копировать','Удалить у себя']);
 f=fixture({pending:true});let release;f.hold(new Promise(r=>release=r));f.open();f.ctx.actions.close();release(false);await new Promise(r=>setImmediate(r));assert.equal(f.menu(),undefined);
});
test('compact menu stays inside narrow viewport, Escape/outside/scroll dismiss without mutation; real encrypted and stale contact remain protected',async()=>{
 let f=fixture();f.ctx.window.innerWidth=320;f.ctx.window.innerHeight=500;f.open();assert.ok(parseInt(f.menu().style.left)>=8);assert.ok(parseInt(f.menu().style.top)>=8);assert.ok(parseInt(f.menu().style.left)+200<=312);assert.equal(f.elements.modal.open,false);
 const e={key:'Escape',preventDefault(){this.prevented=true;}};f.menu().events.keydown(e);assert.equal(e.prevented,true);assert.equal(f.menu(),undefined);assert.equal(f.bubble.focused,true);
 f.open();f.ctx.document.events.pointerdown({target:f.elements.messages});assert.equal(f.menu(),undefined);
 f.open();f.elements.messages.events.scroll();assert.equal(f.menu(),undefined);
 f.open();const copyButton=f.button('Копировать');f.c.e2ee_secure=1;await copyButton.onclick();assert.deepEqual(f.events,[]);assert.deepEqual(f.requests,[]);
});

test('five message actions use shared outline glyphs, existing names and matching line weight',()=>{
 const f=fixture();f.open();assert.deepEqual(f.menu().children.map(b=>b.children[0].attrs['data-glyph']),['action.reply','action.forward','action.copy','action.pencil','record.trash','action.select']);for(const b of f.menu().children){assert.equal(b.children[0].attrs['stroke-width'],'1.5');assert.equal(b.children[0].attrs.width,19);}
});

test('selection exposes only snapshots, explicit native share sends text only and blocks stale/protected/local-link data',async()=>{
 const shared=[],f=fixture({navigator:{canShare:data=>typeof data.text==='string',share:data=>{shared.push(JSON.parse(JSON.stringify(data)));}}});
 f.ctx.messages.push({...f.m,id:'m2',body:'second ordinary'},{...f.m,id:'private',body:'https://private.workers.dev/#key=hidden'});
 f.open();await f.button('Выбрать').onclick();
 const list=find(f.elements['modal-body'],e=>e.className==='message-selection-list');assert.equal(list.children.length,2);
 list.children[1].children[0].checked=true;list.children[1].children[0].onchange();
 assert.deepEqual(shared,[]);assert.deepEqual(f.requests,[]);
 await f.button('Поделиться…').onclick();assert.deepEqual(shared,[{text:'ordinary message\n\nsecond ordinary'}]);
 f.ctx.active='b';await f.button('Поделиться…').onclick();assert.equal(shared.length,1);
 const protectedFixture=fixture({pinned:true,navigator:{share(){assert.fail('no protected share');}}});protectedFixture.open();await protectedFixture.button('Выбрать').onclick();assert.equal(protectedFixture.elements.modal.open,false);
 const linkFixture=fixture({message:{body:'https://private.workers.dev'},navigator:{share(){assert.fail('no private URL');}}});linkFixture.open();assert.ok(!linkFixture.labels().includes('Поделиться…'));
});
test('right-click text selection does not suppress menu, while native controls remain native',()=>{
 const f=fixture();f.selected(true);const e={...f.ev,pointerType:'mouse'};f.bubble.events.contextmenu(e);assert.ok(f.menu());
 f.ctx.actions.close();f.bubble.events.contextmenu({...e,target:{closest:()=>({})}});assert.equal(f.menu(),undefined);
});

test('multi-selection forwards only selected current messages via existing recipient confirmation; never silently overwrite',async()=>{
 const f=fixture();f.ctx.messages.push({...f.m,id:'second',body:'second text'});
 f.open();await f.button('Выбрать').onclick();const list=find(f.elements['modal-body'],e=>e.className==='message-selection-list');
 list.children[1].children[0].checked=true;list.children[1].children[0].onchange();
 await f.button('Переслать').onclick();await f.button('B').onclick();assert.deepEqual(f.requests,[]);await f.button('Выбрать').onclick();assert.deepEqual(f.requests,[]);
 await f.button('Отправить').onclick();assert.deepEqual(f.requests.map(r=>r.body.text),['Пересланное сообщение:\nordinary message\n\nsecond text']);
});

test('final external text share/copy and direct copy re-read protection, block pin change after preview and in-flight session switch',async()=>{
 for(const name of ['Поделиться…','Скопировать выбранное']){
  const shares=[],f=fixture({navigator:{share:data=>shares.push(data),canShare:()=>true}});
  f.open();await f.button('Выбрать').onclick();const clicked=f.button(name);
  f.pin(true);await clicked.onclick();assert.deepEqual(shares,[]);assert.deepEqual(f.events,[]);assert.ok(f.toasts.some(x=>x.includes('Передача остановлена')));
  f.pin(false);let resume;f.hold(new Promise(r=>resume=r));const pending=clicked.onclick();f.ctx.syncSession++;resume(false);await pending;assert.deepEqual(shares,[]);assert.deepEqual(f.events,[]);
 }
 const f=fixture();f.open();f.pin(true);await f.button('Копировать').onclick();assert.deepEqual(f.events,[]);
});
test('final share blocks when browser activation expires and when selected IDs change during fresh pin read',async()=>{
 let shares=[],f=fixture({navigator:{share:data=>shares.push(data),canShare:()=>true,userActivation:{isActive:false}}});f.open();await f.button('Выбрать').onclick();await f.button('Поделиться…').onclick();assert.deepEqual(shares,[]);assert.ok(f.toasts.some(x=>x.includes('Браузер не разрешил')));
 f=fixture({navigator:{share:data=>shares.push(data),canShare:()=>true}});f.ctx.messages.push({...f.m,id:'second',body:'second text'});f.open();await f.button('Выбрать').onclick();const list=find(f.elements['modal-body'],e=>e.className==='message-selection-list');let resume;f.hold(new Promise(r=>resume=r));const pending=f.button('Поделиться…').onclick();list.children[1].children[0].checked=true;list.children[1].children[0].onchange();resume(false);await pending;assert.deepEqual(shares,[]);
});

test('recipient picker keeps distinct exact peers and shows short address exclusively for duplicate names',async()=>{
 const f=fixture();f.ctx.contacts.push({id:'b2',peer:'https://other.fixture',name:'B'});f.open();await f.button('Переслать').onclick();
 const list=find(f.elements['modal-body'],x=>x.className==='new-compose-list forward-recipient-list');
 const rows=list.children.filter(x=>x.tag==='button'&&x.attrs['aria-label']?.startsWith('B · '));assert.equal(rows.length,2);
 assert.ok(find(rows[0],x=>x.textContent==='b.fixture'));assert.ok(find(rows[1],x=>x.textContent==='other.fixture'));
 await rows[0].onclick();const second=find(list,x=>x.attrs?.['aria-label']==='B · https://other.fixture');await second.onclick();
 const selected=list.children.filter(x=>x.attrs['aria-pressed']==='true');assert.equal(selected.length,2);assert.ok(selected.some(x=>x.attrs['aria-label']==='B · https://other.fixture'));assert.equal(f.requests.length,0);
 await f.button('Выбрать').onclick();assert.equal(f.elements['modal-title'].textContent,'Переслать сообщения');assert.ok(find(f.elements['modal-body'],x=>x.textContent==='other.fixture'));assert.deepEqual(f.requests,[]);
});

async function multiPreview(f,ids=['B','C']){
 f.open();await f.button('Переслать').onclick();for(const name of ids)await f.button(name).onclick();await f.button('Выбрать').onclick();assert.equal(f.elements['modal-title'].textContent,'Переслать сообщения');
}
test('multi-forward explicit confirmation sends each selected recipient exact text, retains source and drafts, never repeats acknowledged sends',async()=>{
 const f=fixture({draft:'source unsent draft',send:async b=>({delivered:b.contact==='b'})});
 f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'},{id:'d',peer:'https://d.fixture',name:'Unchosen'});
 await multiPreview(f);assert.deepEqual(f.requests,[]);
 const send=f.button('Отправить');await send.onclick();await send.onclick();
 assert.deepEqual(f.requests.map(r=>[r.path,r.body.contact,r.body.text]),[['send','b','Пересланное сообщение:\nordinary message'],['send','c','Пересланное сообщение:\nordinary message']]);assert.notEqual(f.requests[0].body.id,f.requests[1].body.id);
 assert.equal(f.ctx.active,'a');assert.equal(f.elements.message.value,'source unsent draft');assert.ok(find(f.elements['modal-body'],x=>x.textContent==='Отправлено'));assert.ok(find(f.elements['modal-body'],x=>x.textContent==='Сохранено, отправим повторно'));
});
test('multi-forward keeps stable ID/wire after ambiguous ACK, blocks protected or drafted recipient and retries only explicit unresolved targets',async()=>{
 let first=true;const f=fixture({targetDraft:'existing draft',send:async b=>{if(first&&b.contact==='c'){first=false;throw Error('lost ACK');}return {delivered:true};}});
 f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});await multiPreview(f);await f.button('Отправить').onclick();
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].body.contact,'c');const lost=f.requests[0].body;assert.equal(f.drafts.get('b').text,'existing draft');
 f.pin(true);await f.button('Повторить незавершённое').onclick();assert.equal(f.requests.length,1);f.pin(false);await f.button('Повторить незавершённое').onclick();
 assert.equal(f.requests.length,2);assert.deepEqual(f.requests[1].body,lost);assert.equal(f.drafts.get('b').text,'existing draft');
});
test('multi-forward checks exact target/source after deferred key preparation and cancellation prevents all unstarted sends',async()=>{
 let resolve,started;const entered=new Promise(r=>started=r),f=fixture({prepare:async(id,mid,text)=>{if(id==='b'){started();await new Promise(r=>resolve=r);}return text;}});
 f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});await multiPreview(f);const sending=f.button('Отправить').onclick();await entered;f.ctx.closeModal();resolve();await sending;assert.deepEqual(f.requests,[]);assert.equal(f.ctx.active,'a');
 const f2=fixture({prepare:async(id,mid,text)=>{if(id==='b')f2.target.peer='https://replacement.fixture';return text;}});f2.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});await multiPreview(f2);await f2.button('Отправить').onclick();assert.deepEqual(f2.requests.map(x=>x.body.contact),['c']);
});
test('multi-forward ambiguity survives close and same-content retry reuses ID, no automatic sending',async()=>{
 const f=fixture({send:async()=>{throw Error('lost ACK');}});f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});await multiPreview(f);await f.button('Отправить').onclick();const first=f.requests[0].body;
 f.ctx.closeModal();f.open();await f.button('Переслать').onclick();await f.button('B').onclick();await f.button('Выбрать').onclick();assert.equal(f.elements['modal-title'].textContent,'Переслать сообщения');assert.equal(f.requests.length,2);await f.button('Повторить незавершённое').onclick();assert.deepEqual(f.requests.at(-1).body,first);
});

test('multi confirmation and retry refuse changed source or target pin, never allocate new uncertain ID',async()=>{
 let sent=0;const f=fixture({send:async b=>{if(b.contact==='c'&&sent++===0)throw Error('lost acknowledgement');return {delivered:true};}});f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});
 await multiPreview(f);f.pin(true);await f.button('Отправить').onclick();assert.deepEqual(f.requests,[]);
 f.pin(false);f.pinTarget('b',true);await f.button('Повторить незавершённое').onclick();assert.deepEqual(f.requests.map(r=>r.body.contact),['c']);const stable=f.requests[0].body;
 f.pin(true);f.pinTarget('b',false);await f.button('Повторить незавершённое').onclick();assert.equal(f.requests.length,1);
 f.pin(false);f.pinTarget('c',true);await f.button('Повторить незавершённое').onclick();assert.deepEqual(f.requests.map(r=>r.body.contact),['c','b']);
 f.pinTarget('c',false);await f.button('Повторить незавершённое').onclick();assert.deepEqual(f.requests.at(-1).body,stable);assert.equal(f.ctx.active,'a');
});

const fixtureMedia={name:'synthetic.png',mime:'image/png',size:700000,digest:'a'.repeat(64)};
test('actual attachment bubble menu and existing recipient picker require explicit confirmation; no composer or AI send, preserve drafts',async()=>{
 const f=fixture({draft:'source draft',targetDraft:'target draft',message:{body:'[Фото: synthetic.png]',media:fixtureMedia}});
 f.open();assert.ok(f.labels().includes('Переслать'));await f.button('Переслать').onclick();
 f.button('B').onclick();f.button('Выбрать').onclick();assert.equal(f.elements['modal-title'].textContent,'Переслать вложение');assert.equal(f.requests.length,0);
 await f.button('Отправить').onclick();assert.equal(f.requests.length,1);assert.equal(f.requests[0].path,'media-forward');assert.deepEqual(JSON.parse(JSON.stringify(f.requests[0].body)),{source:'a',sourcePeer:'https://a.fixture',sourceId:'m',contact:'b',peer:'https://b.fixture',id:'00000000000000000000000000000001',...fixtureMedia,confirm:true});
 assert.equal(f.ctx.active,'a');assert.equal(f.elements.message.value,'source draft');assert.equal(f.drafts.get('b').text,'target draft');
});
test('attachment confirmation and ambiguous retry freshly block source or recipient pin; same stable ID after lost ACK, no auto-send',async()=>{
 let count=0;const f=fixture({message:{media:fixtureMedia},mediaForward:async()=>{if(++count===1)throw Error('lost ACK');return {complete:true,delivered:true};}});
 f.open();await f.button('Переслать').onclick();f.button('B').onclick();f.button('Выбрать').onclick();
 f.pinTarget('b',true);await f.button('Отправить').onclick();assert.equal(f.requests.length,0);f.pinTarget('b',false);
 await f.button('Повторить незавершённое').onclick();assert.equal(f.requests.length,1);
 f.pin(true);await f.button('Повторить незавершённое').onclick();assert.equal(f.requests.length,1);f.pin(false);
 await f.button('Повторить незавершённое').onclick();assert.equal(f.requests.length,2);assert.equal(f.requests[0].body.id,f.requests[1].body.id);
});

test('existing conversation is first and empty parallel pair cannot start an accidental duplicate through forwarding',async()=>{
 const f=fixture();f.target.last_message_at=1000;
 f.ctx.contacts.push({id:'aa',peer:f.target.peer,name:'B'});
 f.open();await f.button('Переслать').onclick();
 const list=find(f.elements['modal-body'],x=>x.className==='new-compose-list forward-recipient-list');
 const rows=list.children.filter(x=>x.tag==='button'&&x.attrs['aria-label']?.startsWith('B · '));
 assert.equal(rows.length,2);assert.match(rows[0].attrs['aria-label'],/ · b$/);assert.ok(!rows[0].disabled);assert.equal(rows[1].disabled,true);
 await rows[1].onclick();assert.equal(f.requests.length,0);assert.equal(f.button('Выбрать').disabled,true);
 await rows[0].onclick();await f.button('Выбрать').onclick();await f.button('Отправить').onclick();
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].body.contact,'b');
});

test('parallel empty alias cannot bypass protected existing chat; stale selection never retargets after history appears',async()=>{
 const f=fixture();f.target.last_message_at=1000;f.target.e2ee_secure=1;
 f.ctx.contacts.push({id:'aa',peer:f.target.peer,name:'B'});
 f.open();await f.button('Переслать').onclick();
 const list=find(f.elements['modal-body'],x=>x.className==='new-compose-list forward-recipient-list');
 const rows=list.children.filter(x=>x.tag==='button'&&x.attrs['aria-label']?.startsWith('B · '));assert.equal(rows.length,1);assert.equal(rows[0].disabled,true);
 await rows[0].onclick();assert.equal(f.button('Выбрать').disabled,true);assert.deepEqual(f.requests,[]);
 const stale=fixture();const other={id:'aa',peer:stale.target.peer,name:'B'};stale.ctx.contacts.push(other);
 stale.open();await stale.button('Переслать').onclick();const initial=find(stale.elements['modal-body'],x=>x.attrs?.['aria-label']==='B · https://b.fixture · b');
 await initial.onclick();await stale.button('Выбрать').onclick();other.last_message_at=1000;
 await stale.button('Отправить').onclick();assert.equal(stale.ctx.active,'a');assert.deepEqual(stale.requests,[]);
});

test('two actual existing histories remain separately labelled; select explicit ID only',async()=>{
 const f=fixture();f.target.last_message_at=1000;f.ctx.contacts.push({id:'aa',peer:f.target.peer,name:'B',last_message_at:2000});
 f.open();await f.button('Переслать').onclick();const list=find(f.elements['modal-body'],x=>x.className==='new-compose-list forward-recipient-list');
 const rows=list.children.filter(x=>x.tag==='button'&&x.attrs['aria-label']?.startsWith('B · '));assert.equal(rows.length,2);assert.ok(rows.every(x=>!x.disabled));assert.notEqual(rows[0].attrs['aria-label'],rows[1].attrs['aria-label']);
 await rows.find(x=>x.attrs['aria-label'].endsWith(' · b')).onclick();await f.button('Выбрать').onclick();await f.button('Отправить').onclick();assert.deepEqual(f.requests.map(x=>x.body.contact),['b']);
});

test('uncertain exact text and media retries do not retarget when a competing history arrives after dispatch',async()=>{
 const f=fixture({send:async b=>{if(b.contact==='b'&&!f.requests.some((r,i)=>i<f.requests.length-1&&r.body.contact==='b'))throw Error('lost ACK');return {delivered:true};}});
 f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});await multiPreview(f);await f.button('Отправить').onclick();
 const prior=f.requests.find(x=>x.body.contact==='b').body;f.ctx.contacts.push({id:'aa',peer:f.target.peer,name:'B',last_message_at:1000});
 await f.button('Повторить незавершённое').onclick();assert.deepEqual(f.requests.at(-1).body,prior);assert.equal(f.requests.filter(x=>x.body.contact==='aa').length,0);
 let n=0;const m=fixture({message:{media:fixtureMedia},mediaForward:async()=>{if(n++===0)throw Error('lost ACK');return {complete:true,delivered:true};}});
 m.open();await m.button('Переслать').onclick();m.button('B').onclick();m.button('Выбрать').onclick();await m.button('Отправить').onclick();const old=m.requests[0].body;
 m.ctx.contacts.push({id:'aa',peer:m.target.peer,name:'B',last_message_at:1000});await m.button('Повторить незавершённое').onclick();assert.deepEqual(m.requests.at(-1).body,old);assert.equal(m.requests.length,2);
});

test('empty protected or pending sibling blocks visible plain forwarding, archived sibling not counted; local sibling pin checked fresh',async()=>{
 for(const mode of [{e2ee_secure:1},{e2ee_local:'pending'},{e2ee_remote:'pending'}]){
  const f=fixture();const sibling={id:'aa',peer:f.target.peer,name:'B',...mode};f.ctx.contacts.push(sibling);
  f.open();await f.button('Переслать').onclick();const list=find(f.elements['modal-body'],x=>x.className==='new-compose-list forward-recipient-list');
  const row=find(list,x=>x.attrs?.['aria-label']==='B · https://b.fixture · b');assert.equal(row.disabled,true);assert.ok(find(row,x=>x.textContent.includes('защищённое подключение')));
  await row.onclick();assert.equal(f.button('Выбрать').disabled,true);
  sibling.archived=true;const input=find(f.elements['modal-body'],x=>x.tag==='input');input.oninput();
  assert.equal(find(list,x=>x.attrs?.['aria-label']==='B · https://b.fixture').disabled,false);
 }
 const f=fixture();f.target.last_message_at=1000;f.ctx.contacts.push({id:'aa',peer:f.target.peer,name:'B'});
 f.open();await f.button('Переслать').onclick();f.button('B').onclick();f.button('Выбрать').onclick();
 f.pinTarget('aa',true);await f.button('Отправить').onclick();assert.deepEqual(f.requests,[]);assert.equal(f.ctx.active,'a');
});
test('active sibling added or protected while source/target checks are pending fails closed, no dispatch',async()=>{
 const f=fixture();f.open();await f.button('Переслать').onclick();f.button('B').onclick();f.button('Выбрать').onclick();
 let release;f.hold(new Promise(r=>release=r));const sending=f.button('Отправить').onclick();
 f.ctx.contacts.push({id:'aa',peer:f.c.peer,name:'A',e2ee_local:'pending'});release(false);await sending;assert.deepEqual(f.requests,[]);
});

test('forwardPaused server response never becomes automatic queued success; exact explicit multi retry remains available',async()=>{
 let count=0;const f=fixture({send:async b=>{if(b.contact==='b'&&count++===0)return {delivered:false,forwardPaused:true};return {delivered:true};}});
 f.ctx.contacts.push({id:'c',peer:'https://c.fixture',name:'C'});await multiPreview(f);await f.button('Отправить').onclick();
 const prior=f.requests.find(x=>x.body.contact==='b').body;assert.ok(f.button('Повторить незавершённое'));assert.match(f.elements['modal-body'].children.map(x=>x.textContent).join(' '),/перед повтором|Отправка не подтверждена|Закроешь|закроешь/);
 await f.button('Повторить незавершённое').onclick();assert.deepEqual(f.requests.at(-1).body,prior);
});

test('forward picker exposes explicit external share and centered shared check glyph without touching chosen recipients',async()=>{
 const calls=[],f=fixture({navigator:{canShare:data=>typeof data.text==='string',share:async data=>calls.push(JSON.parse(JSON.stringify(data)))}});
 f.open();await f.button('Переслать').onclick();assert.deepEqual(calls,[]);
 await f.button('B').onclick();const row=f.button('B'),circle=find(row,e=>e.className==='forward-recipient-circle');
 assert.equal(row.attrs['aria-pressed'],'true');assert.equal(circle.children[0].attrs.viewBox,'0 -1 24 24');assert.equal(circle.children[0].attrs['data-glyph'],'action.check');
 await f.button('Поделиться…').onclick();assert.deepEqual(calls,[{text:'ordinary message'}]);assert.deepEqual(f.requests,[]);assert.equal(row.attrs['aria-pressed'],'true');assert.equal(f.elements['modal-title'].textContent,'Переслать');
 f.pin(true);await f.button('Поделиться…').onclick();await f.button('Копировать').onclick();assert.equal(calls.length,1);assert.deepEqual(f.requests,[]);
});
test('picker external controls reject unsafe source, cancellation, revoked activation, and native failure without auto-copy',async()=>{
 const calls=[],nav={userActivation:{isActive:true},canShare:d=>typeof d.text==='string',share:async d=>calls.push(d.text)};
 let f=fixture({navigator:nav});f.open();await f.button('Переслать').onclick();
 let release;f.hold(new Promise(r=>release=r));const sharing=f.button('Поделиться…').onclick();nav.userActivation.isActive=false;release(false);await sharing;assert.deepEqual(calls,[]);assert.match(find(f.elements['modal-body'],e=>e.className==='forward-external-hint').textContent,/ещё раз/);
 f.hold(null);nav.userActivation.isActive=true;await f.button('Поделиться…').onclick();assert.deepEqual(calls,['ordinary message']);
 f=fixture({navigator:{canShare:()=>true,share:async()=>{throw Object.assign(new Error('cancel'),{name:'AbortError'})}}});f.open();await f.button('Переслать').onclick();await f.button('Поделиться…').onclick();assert.deepEqual(f.requests,[]);assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='copy'));
 f=fixture({navigator:{clipboard:undefined}});f.open();await f.button('Переслать').onclick();assert.match(find(f.elements['modal-body'],e=>e.className==='forward-external-hint').textContent,/скопируй вручную/);
 f=fixture();f.open();await f.button('Переслать').onclick();await f.button('Копировать').onclick();assert.deepEqual(f.events.filter(e=>Array.isArray(e)&&e[0]==='copy'),[['copy','ordinary message']]);assert.deepEqual(f.requests,[]);
 f=fixture({message:{body:'https://private.workers.dev'},navigator:nav});f.open();await f.button('Переслать').onclick();assert.equal(find(f.elements['modal-body'],e=>e.className==='forward-external-actions'),undefined);
 f=fixture({navigator:nav});f.open();await f.button('Переслать').onclick();f.hold(new Promise(r=>release=r));const stale=f.button('Поделиться…').onclick();f.ctx.closeModal();release(false);await stale;assert.deepEqual(calls,['ordinary message']);
});

test('final external action repeats fresh related active connection check after opening picker',async()=>{
 const calls=[],f=fixture({navigator:{canShare:d=>typeof d.text==='string',share:async d=>calls.push(d.text)}});
 f.ctx.contacts.push({id:'source-parallel',peer:f.c.peer,name:'Same server'});
 f.open();await f.button('Переслать').onclick();f.pinTarget('source-parallel',true);await f.button('Поделиться…').onclick();assert.deepEqual(calls,[]);assert.deepEqual(f.requests,[]);
 f.pinTarget('source-parallel',false);await f.button('Поделиться…').onclick();assert.deepEqual(calls,['ordinary message']);
});
