import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const source=app.slice(app.indexOf('function showScreenShare(){'),app.indexOf('function showSettings(){'));
function fixture(supported=true){
 let modalView=null,root,resolve,capCode=1,calls=[],start=[],notices=[];
 const contact={id:'a'.repeat(32),name:'Same',peer:'https://one.fixture.workers.dev'},other={id:'b'.repeat(32),name:'Same',peer:'https://two.fixture.workers.dev'},archived={id:'c'.repeat(32),name:'Archive',peer:'https://archive.fixture.workers.dev',archived:true},pending={id:'d'.repeat(32),name:'Pending'};
 function element(tag,text='',cls=''){return{tag,text,cls,children:[],parent:null,append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}},remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.parent=null;},contains(e){return this===e||this.children.some(x=>x.contains(e));}};}
 const flatten=n=>[n,...n.children.flatMap(flatten)];
 const node=element,btn=(text,onclick,cls)=>Object.assign(element('button',text,cls),{onclick}),modal=(title,...children)=>{root=element('body');root.append(...children);modalView={title,open:true};};
 const get=id=>id==='modal'?modalView:id==='modal-body'?root:null;
 const callRequest=(op,body,session)=>{calls.push({op,body,session});if(capCode===null)return new Promise(r=>resolve=r);return capCode===1?Promise.resolve({screenShare:1}):Promise.reject(Error('no'));};
 const startScreenCall=(c,cap,event)=>{start.push({c,cap,trusted:event.isTrusted});};
 const code="let key='synthetic',callEpoch=1,syncSession=2,currentCall=null,syncTransition=false;const contacts=fixtures;"+source+"\nreturn {showScreenShare,stale:()=>syncSession++,replace:()=>contacts[0].peer='https://changed.fixture.workers.dev'};";
 const api=new Function('fixtures','node','btn','modal','$','callRequest','startScreenCall','screenShareSupported','callCaptureBusy','uiText','toast',code)([contact,other,archived,pending],node,btn,modal,get,callRequest,startScreenCall,()=>supported,()=>false,s=>s,v=>notices.push(v));
 return {api,contact,other,close:()=>modalView.open=false,cap:v=>capCode=v,resolve:v=>resolve(v),calls,start,notices,nodes:()=>flatten(root),button:text=>flatten(root).find(n=>n.tag==='button'&&n.text===text)};
}
test('screen entry actual picker does not capture or signal on open, and differentiates equal names; unsupported leaves no controls',()=>{
 const h=fixture();h.api.showScreenShare();assert.deepEqual(h.calls,[]);assert.deepEqual(h.start,[]);
 assert.ok(h.button('Same · aaaaaaaa'));assert.ok(h.button('Same · bbbbbbbb'));assert.ok(!h.button('Archive'));assert.ok(!h.button('Pending'));assert.ok(!h.button('Выбрать экран'));
 const unsupported=fixture(false);unsupported.api.showScreenShare();assert.ok(unsupported.nodes().every(n=>n.tag!=='button'));assert.deepEqual(unsupported.calls,[]);assert.deepEqual(unsupported.start,[]);
});
test('screen entry explicit contact capability before second button, unauthorized unsupported never offers capture, stale modal/session abort',async()=>{
 const h=fixture();h.api.showScreenShare();h.cap(false);await h.button('Same · aaaaaaaa').onclick();assert.equal(h.calls[0].op,'screen-share-capability');assert.ok(!h.button('Выбрать экран'));assert.equal(h.start.length,0);
 h.cap(1);await h.button('Same · bbbbbbbb').onclick();assert.ok(h.button('Выбрать экран'));assert.equal(h.start.length,0);
 h.button('Выбрать экран').onclick({isTrusted:true});assert.equal(h.start[0].cap.contact,h.other.id);assert.equal(h.start[0].trusted,true);
 const stale=fixture();stale.api.showScreenShare();stale.cap(null);let pending=stale.button('Same · aaaaaaaa').onclick();stale.close();stale.resolve({screenShare:1});await pending;assert.ok(!stale.button('Выбрать экран'));assert.equal(stale.start.length,0);
 const changed=fixture();changed.api.showScreenShare();changed.cap(null);pending=changed.button('Same · aaaaaaaa').onclick();changed.api.stale();changed.resolve({screenShare:1});await pending;assert.ok(!changed.button('Выбрать экран'));assert.equal(changed.start.length,0);
});
test('screen picker holds selection through asynchronous capability and keeps one clear recipient',async()=>{
 const h=fixture();h.api.showScreenShare();h.cap(null);const pending=h.button('Same · aaaaaaaa').onclick();await h.button('Same · bbbbbbbb').onclick();assert.equal(h.calls.length,1);h.resolve({screenShare:1});await pending;assert.equal(h.nodes().filter(n=>n.tag==='button'&&n.text==='Выбрать экран').length,1);h.button('Выбрать экран').onclick({isTrusted:true});assert.equal(h.start[0].cap.contact,h.contact.id);assert.equal(h.calls.length,1);
});
