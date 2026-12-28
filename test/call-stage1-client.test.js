import './ui-locale-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const vars=app.match(/^let currentCall=.*$/m)[0]+'\nconst seenCallEvents=new Set();\n';
const unlock=app.match(/^function unlockSound\(\).*$/m)[0];
const block=app.slice(app.indexOf('const CALL_DIAGNOSTICS='),app.indexOf('async function login(value)'));
const headerBlock=app.slice(app.indexOf('function updateChatCallActions('),app.indexOf('function contactProfileAvatar('));
const contact={id:'a'.repeat(32),peer:'https://synthetic.test.workers.dev',name:'Fixture'};
const SDP='v=0\r\na=candidate:local-fixture\r\n';
const screenSDP=kind=>'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na='+(kind==='offer'?'sendonly':'recvonly')+'\r\na=candidate:local-fixture\r\n';
const ev=(callId,kind,mode='audio')=>({contact:contact.id,callId,kind,mode,sdp:kind==='hangup'?'':SDP,created:Date.now()});
const tick=()=>new Promise(r=>setImmediate(r));
class Track{
 constructor(kind){this.kind=kind;this.id=kind+'-track';this.stopped=false;this.readyState='live';this.enabled=true;this.muted=false;this.listeners={};}
 stop(){this.stopped=true;this.readyState='ended';} addEventListener(n,fn){this.listeners[n]=fn;}
}
class Stream{
 constructor(tracks=[]){this.tracks=tracks;}getTracks(){return this.tracks;}getAudioTracks(){return this.tracks.filter(t=>t.kind==='audio');}getVideoTracks(){return this.tracks.filter(t=>t.kind==='video');}addTrack(t){this.tracks.push(t);}
}
function harness(){
 const timers=new Map(),requests=[],toasts=[],pcs=[],captures=[],screenCaptures=[],localStreams=[],elements=[];
 const headerElements=Object.fromEntries(['chat-call-actions','chat-call-audio','chat-call-video'].map(i=>[i,{}]));
 const oscillators=[],gains=[];let sound=false,holdResume=false,resumeAudio=null;
 const audio={state:'running',currentTime:10,destination:{localAudioDestination:true},createOscillator(){const osc={frequency:{},connect(g){this.gain=g;},disconnect(){this.disconnected=true;},start(at){this.started=at;},stop(at){this.stops=(this.stops||[]).concat(at);}};oscillators.push(osc);return osc;},createGain(){const g={gain:{setValueAtTime(){},linearRampToValueAtTime(){}},connect(target){this.target=target;},disconnect(){this.disconnected=true;}};gains.push(g);return g;},resume(){if(holdResume)return new Promise(r=>resumeAudio=()=>{audio.state='running';r();});audio.state='running';return Promise.resolve();}};
 let historyClock=1000,refreshes=0,nextTimer=1,playBlocked=false,captureOverride=null,screenCaptureOverride=null,signalCode=null,signalOverride=null,gathering='complete',localSDP=SDP,pollEvents=[];
 const schedule=(fn,ms)=>{const id=nextTimer++;timers.set(id,{fn,ms});return id;},clear=id=>timers.delete(id);
 function element(tag,text,cl){
  const el={tag,textContent:text??'',cl,hidden:false,children:[],attributes:{},classList:{toggle(){}},playCalls:0,append(...x){this.children.push(...x);},prepend(x){this.children.unshift(x);},setAttribute(k,v){this.attributes[k]=v;},remove(){this.removed=true;},replaceWith(x){this.replacement=x;},listeners:{},addEventListener(n,fn){this.listeners[n]=fn;},getBoundingClientRect(){return {left:0,right:80,top:0,bottom:44};},showModal(){this.open=true;this.shownControls=this.children.find(x=>x.cl==='call-controls')?.children.map(x=>x.textContent);},close(){this.open=false;},pause(){this.paused=true;},play(){this.playCalls++;if(playBlocked&&this.cl==='call-remote')return Promise.reject(Object.assign(Error('synthetic 192.0.2.55 secret SDP'),{name:'NotAllowedError'}));return Promise.resolve();}};
  elements.push(el);return el;
 }
 const node=(...a)=>element(...a),btn=(text,fn,cl)=>{const e=element('button',text,cl);e.onclick=fn;return e;};
 const docListeners={},document={hidden:false,body:element('body'),addEventListener(name,fn){docListeners[name]=fn;}},window={RTCPeerConnection:true,isSecureContext:true,AudioContext:function(){return audio;},performance:{now:()=>historyClock},addEventListener(){}};
 class PC{
  constructor(config){this.config=config;this.iceGatheringState=gathering;this.connectionState='new';this.signalingState='stable';this.listeners=new Map();this.transceivers=[{receiver:{track:new Track('video')},direction:'recvonly'}];this.tracks=[];pcs.push(this);}
  addTrack(t){this.tracks.push(t);}addTransceiver(t,o){this.tracks.push(t);this.transceivers=[{sender:{track:t},receiver:{track:new Track('video')},direction:o.direction}];return this.transceivers[0];}getTransceivers(){return this.transceivers;}
  async createOffer(){return {type:'offer',sdp:localSDP};}async createAnswer(){return {type:'answer',sdp:localSDP};}
  async setLocalDescription(d){this.localDescription=d;this.signalingState=d.type==='offer'?'have-local-offer':'stable';}
  async setRemoteDescription(d){this.remoteDescription=d;this.signalingState=d.type==='answer'?'stable':'have-remote-offer';}
  addEventListener(n,fn){this.listeners.set(n,fn);}removeEventListener(n){this.listeners.delete(n);}
  async getStats(){return new Map();}close(){this.closed=true;this.connectionState='closed';}
 }
 const navigator={userActivation:{isActive:true},mediaDevices:{getDisplayMedia:async constraints=>{screenCaptures.push(constraints);if(screenCaptureOverride)return screenCaptureOverride(constraints);const stream=new Stream([new Track('video')]);localStreams.push(stream);return stream;},getUserMedia:async constraints=>{captures.push(constraints);if(captureOverride)return captureOverride(constraints);const stream=new Stream([new Track('audio'),...(constraints.video?[new Track('video')]:[])]);localStreams.push(stream);return stream;}}};
 const fetch=async(path,init)=>{const data=init.body?JSON.parse(init.body):undefined;requests.push({path,data});if(path==='/api/call-send'&&signalOverride){const overridden=await signalOverride(data);if(overridden)return overridden;}if(path==='/api/call-send'&&signalCode)return Response.json({error:'raw SDP 192.0.2.55',call_code:signalCode},{status:502});if(path==='/api/call-events?screen=1')return Response.json({events:pollEvents});return Response.json({ok:true});};
 const run=new Function('key','me','contacts','id','node','btn','document','window','navigator','RTCPeerConnection','MediaStream','fetch','setTimeout','clearTimeout','setInterval','clearInterval','toast','closeModal','contactProfileAvatar','refreshCallUsage','inlineRecord','syncTransition','syncSession','refresh','$','active','pref','audioContext',vars+unlock+'\n'+headerBlock+block+'\nreturn {startCall,startScreenCall,screenShareSdp,incomingCall,processCallEvents,pollCalls,endCall,resetCalls,current:()=>currentCall,diagnostic:()=>lastCallDiagnostic,epoch:()=>callEpoch,limits:CALL_LIMITS,seen:seenCallEvents,setRecorder:v=>inlineRecord=v,setSyncTransition:v=>syncTransition=v,changeSyncSession:()=>++syncSession,addContact:c=>contacts.push(c),replaceContact:c=>contacts.splice(0,1,c),setActive:v=>active=v,updateChatCallActions,unlockSound,syncCallCue,stopCallCue,cue:()=>callCue};');
 const api=run('synthetic','Fixture',[{...contact}],()=> 'f'.repeat(32),node,btn,document,window,navigator,PC,Stream,fetch,schedule,clear,schedule,clear,x=>toasts.push(x),()=>{},()=>element('avatar'),async()=>{},null,false,0,async()=>{refreshes++;},id=>headerElements[id],contact.id,k=>k==='sound'&&sound,audio);
 return {api,headerElements,timers,requests,toasts,pcs,captures,screenCaptures,localStreams,document,elements,oscillators,gains,audio,setSound:v=>{sound=v;api.syncCallCue();},holdResume:v=>holdResume=v,resumeAudio:()=>resumeAudio?.(),advanceHistoryTime:ms=>historyClock+=ms,visibility:v=>{document.hidden=v;docListeners.visibilitychange?.();},refreshes:()=>refreshes,playBlocked:v=>playBlocked=v,captureOverride:v=>captureOverride=v,screenCaptureOverride:v=>screenCaptureOverride=v,signalCode:v=>signalCode=v,signalOverride:v=>signalOverride=v,replaceContact:v=>api.replaceContact(v),gathering:v=>gathering=v,localSDP:v=>localSDP=v,pollEvents:v=>pollEvents=v,trigger(ms){const match=[...timers].find(([,v])=>v.ms===ms);assert.ok(match,'Timer missing: '+ms);timers.delete(match[0]);match[1].fn();},screenSignals:()=>requests.filter(x=>x.path==='/api/screen-share-send').map(x=>x.data),signals:()=>requests.filter(x=>x.path==='/api/call-send').map(x=>x.data)};
}
const process=(h,events)=>h.api.processCallEvents(events,'synthetic',h.api.epoch());

test('stage 1 client: audio signaling, connected playback gesture, safe diagnostics and immediate cleanup',async()=>{
 const h=harness();await h.api.startCall(contact,'audio');const c=h.api.current(),pc=c.pc;
 assert.equal(c.phase,'ringing');assert.equal(h.captures[0].video,false);assert.equal(h.signals()[0].kind,'offer');
 await process(h,[ev(c.callId,'answer')]);assert.equal(c.phase,'connecting');
 pc.connectionState='connected';pc.onconnectionstatechange();assert.equal(c.phase,'connected');
 h.playBlocked(true);const remoteTrack=new Track('audio');pc.ontrack({track:remoteTrack});await tick();
 assert.equal(c.remote.hidden,false);assert.equal(c.sound.hidden,false);assert.match(c.detail.textContent,/PLAY-GESTURE/);assert.doesNotMatch(c.detail.textContent,/192\.0\.2\.55|secret SDP/);
 h.playBlocked(false);const old=c.remote.playCalls,pending=c.sound.onclick();assert.equal(c.remote.playCalls,old+1);await pending;assert.equal(h.api.diagnostic(),null);
 await h.api.endCall(c,true);assert.equal(h.api.current(),null);assert.equal(pc.closed,true);assert.equal(c.remote.srcObject,null);assert.equal(c.local.srcObject,null);assert.ok(h.localStreams[0].getTracks().every(t=>t.stopped));assert.equal(remoteTrack.stopped,true);assert.equal(h.signals().at(-1).kind,'hangup');
});

test('stage 1 client: bounded video capture; explicit outgoing/incoming audio fallback keeps compatible wire modes',async()=>{
 const h=harness();h.captureOverride(async constraints=>{if(constraints.video)throw Object.assign(Error('private detail'),{name:'NotAllowedError'});return new Stream([new Track('audio')]);});
 await h.api.startCall(contact,'video');let c=h.api.current();assert.equal(c.phase,'fallback');assert.equal(h.captures.length,1);assert.equal(h.captures[0].video.frameRate.max,20);assert.equal(h.captures[0].video.width.max,960);assert.equal(h.signals().length,0);assert.match(c.detail.textContent,/PERMISSION-DENIED/);
 await c.fallbackButton.onclick();assert.equal(h.captures.length,2);assert.equal(h.captures[1].video,false);assert.equal(h.signals()[0].mode,'audio');assert.equal(c.remote.tag,'audio');
 await h.api.endCall(c,true);
 await process(h,[ev('1'.repeat(32),'offer','video')]);c=h.api.current();
 const accept=c.controls.children.find(x=>x.textContent==='Принять');await accept.onclick();assert.equal(c.phase,'fallback');
 await c.fallbackButton.onclick();assert.equal(c.mode,'video');assert.equal(c.audioOnly,true);assert.equal(c.pc.getTransceivers()[0].direction,'inactive');assert.equal(h.signals().at(-1).mode,'video');assert.equal(h.signals().at(-1).kind,'answer');assert.equal(c.remote.tag,'audio');
});

test('stage 1 client: expired permissions and canceled gather dispose late streams/listeners; no stale signal',async()=>{
 const h=harness();let resolveCapture;const late=new Stream([new Track('audio')]);h.captureOverride(()=>new Promise(r=>resolveCapture=r));
 const pending=h.api.startCall(contact,'audio');await tick();h.trigger(h.api.limits.permission);await tick();assert.equal(h.api.current(),null);resolveCapture(late);await pending;assert.equal(late.getAudioTracks()[0].stopped,true);assert.equal(h.signals().length,0);assert.match(h.toasts[0],/PERMISSION-TIMEOUT/);
 const g=harness();g.gathering('gathering');const work=g.api.startCall(contact,'audio');await tick();const c=g.api.current(),pc=c.pc;assert.equal(pc.listeners.size,1);await g.api.endCall(c,true);await work;assert.equal(pc.listeners.size,0);assert.equal(pc.closed,true);assert.equal(g.signals().length,0);
});

test('stage 1 client: no ICE candidates distinct from partial, signaling and established media errors',async()=>{
 const h=harness();h.gathering('gathering');h.localSDP('v=0\r\n');const work=h.api.startCall(contact,'audio');await tick();h.trigger(h.api.limits.gather);await work;assert.equal(h.api.current(),null);assert.match(h.toasts[0],/ICE-NO-CANDIDATES/);assert.equal(h.signals().length,0);
 const p=harness();p.gathering('gathering');const pending=p.api.startCall(contact,'audio');await tick();p.trigger(p.api.limits.gather);await pending;assert.equal(p.api.current().phase,'ringing');assert.match(p.api.current().detail.textContent,/ICE-PARTIAL/);
 p.trigger(p.api.limits.answer);await tick();assert.match(p.toasts.at(-1),/SIGNAL-NO-ANSWER/);
 const s=harness();s.signalCode('SIGNAL-AUTH');await s.api.startCall(contact,'audio');assert.match(s.toasts[0],/SIGNAL-AUTH/);assert.doesNotMatch(s.toasts[0],/192\.0\.2\.55|raw SDP/);
 const m=harness();await m.api.startCall(contact,'audio');const c=m.api.current(),pc=c.pc;await process(m,[ev(c.callId,'answer')]);pc.connectionState='connected';pc.onconnectionstatechange();m.trigger(m.api.limits.media);assert.match(c.detail.textContent,/MEDIA-MISSING/);
 pc.connectionState='disconnected';pc.onconnectionstatechange();assert.match(c.detail.textContent,/ICE-DISCONNECTED/);pc.connectionState='connected';pc.onconnectionstatechange();assert.equal(c.phase,'connected');pc.connectionState='failed';pc.onconnectionstatechange();await tick();assert.match(m.toasts.at(-1),/ICE-FAILED/);
});

test('stage 1 client: terminal before or same-batch offer never rings; offer collision requires fresh accept and deterministic loser hangup',async()=>{
 const h=harness(),old='2'.repeat(32);
 await process(h,[ev(old,'hangup')]);await process(h,[ev(old,'offer')]);assert.equal(h.api.current(),null);
 const another='3'.repeat(32);await process(h,[ev(another,'offer'),ev(another,'hangup')]);assert.equal(h.api.current(),null);
 await h.api.startCall(contact,'video');const outgoing=h.api.current(),win='1'.repeat(32),captureCount=h.captures.length;
 await process(h,[ev(win,'offer','video')]);const incoming=h.api.current();assert.equal(incoming.direction,'in');assert.equal(incoming.callId,win);assert.equal(incoming.phase,'incoming');assert.equal(h.captures.length,captureCount);assert.equal(outgoing.closed,true);assert.ok(h.signals().some(e=>e.kind==='hangup'&&e.callId===outgoing.callId));
 await process(h,[ev(win,'offer','video')]);assert.equal(h.api.current(),incoming);assert.equal(h.captures.length,captureCount);
 await process(h,[ev(win,'hangup','video')]);assert.equal(h.api.current(),null);
 await process(h,[ev(win,'offer','video')]);assert.equal(h.api.current(),null);
});

test('stage 1 client: adaptive idle/active/hidden poll, stale session events ignored',async()=>{
 const h=harness();assert.ok([...h.timers.values()].some(x=>x.ms===4000));
 h.document.hidden=true;await h.api.pollCalls();assert.equal(h.requests.filter(x=>x.path==='/api/call-events?screen=1').length,0);assert.ok([...h.timers.values()].some(x=>x.ms===10000));
 h.document.hidden=false;await h.api.startCall(contact,'audio');await h.api.pollCalls();assert.ok([...h.timers.values()].some(x=>x.ms===1000));
 const oldEpoch=h.api.epoch();h.api.resetCalls();await h.api.processCallEvents([ev('4'.repeat(32),'offer')],'synthetic',oldEpoch);assert.equal(h.api.current(),null);
});

test('stage 1 current recording lifecycle: call capture refuses concurrent microphone and incoming offer never cancels recording',async()=>{
 const h=harness();h.api.setRecorder({contact:contact.id});
 await h.api.startCall(contact,'audio');assert.equal(h.api.current(),null);assert.equal(h.captures.length,0);
 assert.match(h.toasts.at(-1),/запись/);
 await process(h,[ev('a'.repeat(32),'offer')]);assert.equal(h.api.current(),null);
 assert.equal(h.signals().at(-1).kind,'hangup');assert.equal(h.captures.length,0);
 h.api.setRecorder(null);await h.api.startCall(contact,'audio');assert.equal(h.captures.length,1);
});
test('stage 1 active poll processes answer before bounded ACK batch and drains without serial timeout backlog',async()=>{
 const h=harness();await h.api.startCall(contact,'audio');const c=h.api.current();
 const events=Array.from({length:39},(_,i)=>ev((i+1).toString(16).padStart(32,'0'),'hangup'));
 events.push(ev(c.callId,'answer'));await process(h,events);
 assert.equal(c.phase,'connecting');
 const ack=h.requests.filter(x=>x.path==='/api/call-ack');
 assert.equal(ack.length,8);assert.equal(ack[0].data.callId,c.callId);
});
test('1.9.8 production lifecycle preserves recording/gallery cleanup when calls end on contact or session changes',()=>{
 const removal=app.slice(app.indexOf('function confirmRemoveContact'),app.indexOf('const CALL_DIAGNOSTICS='));
 assert.match(removal,/if\(currentCall\?\.contact===c.id\)void endCall\(currentCall,true\);await api\('remove'/);
 assert.match(removal,/removeRecordContact\(c.id\);discardMediaUploadDraft\(c.id\)/);
 const login=app.slice(app.indexOf('async function login(value)'),app.indexOf("$('login-form')"));
 assert.match(login,/catch\(e\)\{if\(loginSession!==syncSession\|\|key!==value\)return;resetSyncSession\(\);resetCalls\(\);resetRecordingOwnerSession\(\);closeMediaViewIfOpen\(\);clearMediaUploadDrafts\(\)/);
 const refresh=app.slice(app.indexOf('async function refresh(force=true){'),app.indexOf('async function pasteInvitation'));
 assert.match(refresh,/contacts=d.contacts;ordinaryPruneDrafts\(\);\s*if\(currentCall&&!contacts.some.*endCall\(currentCall,false\);\s*for\(const cid of recordDrafts.keys/);
 assert.match(app,/resetCalls\(\);resetRecordingOwnerSession\(\);cleanupMediaModal\(\)/);
});

test('1.9.8 unknown fresh offer waits for contact refresh without seen/ACK; after refresh accepted once, terminal still dominates',async()=>{
 const h=harness(),unknown={id:'b'.repeat(32),peer:'https://new.synthetic.workers.dev',name:'New'},callId='c'.repeat(32);
 const offer={...ev(callId,'offer'),contact:unknown.id};
 await process(h,[offer]);assert.equal(h.api.current(),null);assert.equal(h.refreshes(),1);
 assert.equal(h.requests.filter(x=>x.path==='/api/call-ack').length,0);assert.equal(h.api.seen.size,0);
 h.api.addContact(unknown);await process(h,[offer]);assert.equal(h.api.current().callId,callId);
 assert.equal(h.requests.filter(x=>x.path==='/api/call-ack').length,1);
 await process(h,[{...offer,kind:'hangup',sdp:''}]);assert.equal(h.api.current(),null);
 const hidden={...offer,contact:'d'.repeat(32),callId:'e'.repeat(32)};
 await process(h,[hidden,{...hidden,kind:'hangup',sdp:''}]);assert.equal(h.api.current(),null);assert.equal(h.refreshes(),1);
});
test('1.9.8 hidden active call retains 4-second interval; sync transition blocks polling and stale sync epoch events',async()=>{
 const h=harness();await h.api.startCall(contact,'audio');
 h.document.hidden=true;await h.api.pollCalls();assert.ok([...h.timers.values()].some(x=>x.ms===4000));
 h.api.setSyncTransition(true);const requests=h.requests.length;await h.api.pollCalls();assert.equal(h.requests.length,requests);
 const epoch=h.api.epoch();await h.api.endCall(h.api.current(),false);h.api.changeSyncSession();h.api.setSyncTransition(false);
 await h.api.processCallEvents([ev('b'.repeat(32),'offer')],'synthetic',epoch,0);
 assert.equal(h.api.current(),null);
});

test('1.9.9 actual header actions retain direct permission gesture, archived guard and one-call guard',async()=>{
 const h=harness(),controls=h.headerElements;
 h.api.updateChatCallActions(contact);assert.equal(controls['chat-call-actions'].hidden,false);
 const pending=controls['chat-call-video'].onclick();
 assert.equal(h.captures.length,1,'getUserMedia starts before awaiting permission from header click');
 assert.ok(h.captures[0].video);await pending;assert.equal(h.api.current().mode,'video');
 await controls['chat-call-audio'].onclick();assert.equal(h.captures.length,1);assert.match(h.toasts.at(-1),/Звонок уже идёт/);
 await h.api.endCall(h.api.current(),false);
 const archived={id:'9'.repeat(32),peer:contact.peer,archived:true};h.api.addContact(archived);h.api.setActive(archived.id);h.api.updateChatCallActions(archived);
 assert.equal(controls['chat-call-actions'].hidden,false);assert.equal(controls['chat-call-audio'].hidden,true);assert.equal(controls['chat-call-video'].hidden,true);await controls['chat-call-audio'].onclick();assert.equal(h.captures.length,1);
 h.api.setActive(contact.id);h.api.updateChatCallActions(contact);const next=controls['chat-call-audio'].onclick();assert.equal(h.captures.length,2);assert.equal(h.captures[1].video,false);await next;
});

test('history reports only connected intervals, excludes disconnections, no SDP/keys/media and sends explicit outcome',async()=>{
 const h=harness();await h.api.startCall(contact,'audio');const c=h.api.current(),pc=c.pc;await process(h,[ev(c.callId,'answer')]);
 h.advanceHistoryTime(1000);pc.connectionState='connected';pc.onconnectionstatechange();h.advanceHistoryTime(2000);pc.connectionState='disconnected';pc.onconnectionstatechange();h.advanceHistoryTime(5000);pc.connectionState='connected';pc.onconnectionstatechange();h.advanceHistoryTime(3000);
 await h.api.endCall(c,true);await tick();const history=h.requests.filter(x=>x.path==='/api/call-history-report').map(x=>x.data);
 assert.deepEqual(history,[{contact:contact.id,callId:c.callId,event:'connected'},{contact:contact.id,callId:c.callId,event:'finished',outcome:null,connectedMs:5000}]);
 const incoming=harness();await process(incoming,[ev('7'.repeat(32),'offer')]);const call=incoming.api.current();assert.equal(call.phase,'incoming');incoming.timers.get(call.timeout).fn();await tick();
 const finished=incoming.requests.find(x=>x.path==='/api/call-history-report'&&x.data.event==='finished').data;assert.equal(finished.outcome,'missed');assert.equal(finished.connectedMs,null);
 const declined=harness();await process(declined,[ev('8'.repeat(32),'offer')]);await declined.api.current().hang.onclick();await tick();assert.equal(declined.requests.find(x=>x.path==='/api/call-history-report').data.outcome,'declined');
 const unknown=harness();await process(unknown,[ev('9'.repeat(32),'offer')]);await process(unknown,[ev('9'.repeat(32),'hangup')]);await tick();assert.equal(unknown.requests.find(x=>x.path==='/api/call-history-report').data.outcome,null);
});

test('history duration conservatively excludes background intervals in case disconnect events were suspended',async()=>{
 const h=harness();await h.api.startCall(contact,'audio');const c=h.api.current(),pc=c.pc;await process(h,[ev(c.callId,'answer')]);pc.connectionState='connected';pc.onconnectionstatechange();
 h.advanceHistoryTime(2000);h.visibility(true);h.advanceHistoryTime(10000);h.visibility(false);h.advanceHistoryTime(3000);await h.api.endCall(c,true);await tick();
 const finished=h.requests.find(x=>x.path==='/api/call-history-report'&&x.data.event==='finished').data;assert.equal(finished.connectedMs,5000);
});

test('incoming dialog initial controls, touch without synthetic click, duplicate click and separate hangup',async()=>{
 const h=harness();await process(h,[ev('1'.repeat(32),'offer','video')]);const c=h.api.current(),accept=c.controls.children.find(x=>x.textContent==='Принять');
 assert.deepEqual(c.dialog.shownControls,['Принять','Отклонить']);assert.equal(h.captures.length,0);
 let resolveCapture;h.captureOverride(()=>new Promise(r=>resolveCapture=r));
 const event={isTrusted:true,pointerType:'touch',isPrimary:true,button:0,pointerId:11,clientX:40,clientY:22};
 accept.listeners.pointerdown(event);accept.listeners.pointerup(event);
 assert.equal(h.captures.length,1,'permission starts within the real pointer handler');assert.equal(c.historyAccepted,true);
 await accept.onclick();assert.equal(h.captures.length,1,'synthetic click cannot repeat permission');
 c.hang.listeners.pointerdown(event);c.hang.listeners.pointerup(event);assert.equal(h.api.current(),null);assert.equal(c.dialog.open,false);
 await c.hang.onclick();assert.equal(h.signals().filter(s=>s.kind==='hangup').length,1);
 const late=new Stream([new Track('audio'),new Track('video')]);resolveCapture(late);await tick();assert.ok(late.getTracks().every(t=>t.stopped));assert.equal(h.signals().filter(s=>s.kind==='answer').length,0);
});
test('decline tap and keyboard activation, canceled/dragged/stale touch never accepts',async()=>{
 const h=harness();await process(h,[ev('2'.repeat(32),'offer')]);const c=h.api.current(),accept=c.controls.children[0],event={isTrusted:true,pointerType:'touch',isPrimary:true,button:0,pointerId:12,clientX:40,clientY:22};
 accept.listeners.pointerdown(event);accept.listeners.pointermove({...event,clientX:55});accept.listeners.pointerup(event);await accept.onclick({detail:1});assert.equal(h.captures.length,0);
 accept.listeners.pointerdown(event);accept.listeners.pointercancel(event);accept.listeners.pointerup(event);assert.equal(h.captures.length,0);
 accept.listeners.pointerdown({...event,isTrusted:false});accept.listeners.pointerup(event);assert.equal(h.captures.length,0);
 c.hang.listeners.pointerdown(event);c.hang.listeners.pointerup(event);await tick();
 assert.equal(h.api.current(),null);assert.equal(h.captures.length,0);assert.equal(h.signals().length,1);assert.equal(h.requests.find(x=>x.path==='/api/call-history-report').data.outcome,'declined');
 await accept.onclick();assert.equal(h.captures.length,0);
 const k=harness();await process(k,[ev('3'.repeat(32),'offer')]);await k.api.current().controls.children[0].onclick();assert.equal(k.signals()[0].kind,'answer');
});
test('delayed sheet or rotation cannot put another native modal above current call',()=>{
 const source=app.slice(app.indexOf('function syncChatPresentation('),app.indexOf('function desktopChatNavigation('));
 let shown=0;const dialog={open:false,classList:{contains:()=>false,toggle(){}},showModal(){shown++;this.open=true;}};
 const elements={modal:dialog,app:{hidden:false},'modal-body':{children:[]}};
 const call={closed:false,dialog:{open:true}};
 const render=new Function('$','currentCall','desktopChatWidth','syncHomeChatSelection',source+';return syncChatPresentation;')(x=>elements[x],call,()=>false,()=>{});
 render([]);assert.equal(shown,0);call.closed=true;render([]);assert.equal(shown,1);
});

test('audible incoming repeats local bounded tones and stops on accept/decline',async()=>{
 const h=harness();h.setSound(true);await process(h,[ev('4'.repeat(32),'offer')]);let c=h.api.current();
 assert.equal(h.api.cue().kind,'incoming');assert.deepEqual(h.oscillators.map(o=>o.frequency.value),[660,880]);assert.ok(h.gains.every(g=>g.target===h.audio.destination));assert.equal(h.captures.length,0);
 const cue=h.api.cue(),timer=h.timers.get(cue.timer);h.trigger(2000);assert.equal(h.oscillators.length,4);
 let resolve;h.captureOverride(()=>new Promise(r=>resolve=r));const pending=c.controls.children[0].onclick();
 assert.equal(h.api.cue(),null);assert.ok(h.gains.every(g=>g.disconnected));assert.equal(h.captures.length,1);const count=h.oscillators.length;timer.fn();assert.equal(h.oscillators.length,count);
 resolve(new Stream([new Track('audio')]));await pending;assert.equal(h.api.cue(),null);await h.api.endCall(c,true);
 await process(h,[ev('5'.repeat(32),'offer')]);c=h.api.current();assert.equal(h.api.cue().kind,'incoming');await c.hang.onclick();assert.equal(h.api.cue(),null);assert.ok(h.gains.every(g=>g.disconnected));
});
test('ringback waits for successful offer and stops immediately on answer before remote SDP settles',async()=>{
 const h=harness();h.setSound(true);let release;h.captureOverride(()=>new Promise(r=>release=r));
 const outgoing=h.api.startCall(contact,'audio');assert.equal(h.api.cue(),null);release(new Stream([new Track('audio')]));await outgoing;const c=h.api.current();
 assert.equal(h.api.cue().kind,'ringback');assert.deepEqual(h.oscillators.map(o=>o.frequency.value),[425]);h.trigger(3000);assert.equal(h.oscillators.length,2);
 let finish;const orig=c.pc.setRemoteDescription.bind(c.pc);c.pc.setRemoteDescription=d=>new Promise(r=>finish=()=>orig(d).then(r));
 const answer=process(h,[ev(c.callId,'answer')]);assert.equal(h.api.cue(),null);assert.ok(h.gains.every(g=>g.disconnected));finish();await answer;assert.equal(c.phase,'connecting');assert.equal(h.api.cue(),null);
 await h.api.endCall(c,true);
 const fail=harness();fail.setSound(true);fail.signalCode('SIGNAL-NETWORK');await fail.api.startCall(contact,'audio');assert.equal(fail.oscillators.length,0);
});
test('sound off, hidden, suspended autoplay, timeout, session reset and delayed resume fail closed',async()=>{
 const h=harness();h.audio.state='suspended';h.setSound(true);await process(h,[ev('6'.repeat(32),'offer')]);assert.equal(h.oscillators.length,0);h.holdResume(true);h.api.unlockSound();assert.equal(h.oscillators.length,0);h.resumeAudio();await tick();assert.equal(h.api.cue().kind,'incoming');
 h.visibility(true);assert.equal(h.api.cue(),null);h.visibility(false);assert.equal(h.api.cue().kind,'incoming');h.setSound(false);assert.equal(h.api.cue(),null);h.setSound(true);assert.equal(h.api.cue().kind,'incoming');h.api.resetCalls();assert.equal(h.api.cue(),null);assert.ok(h.gains.every(g=>g.disconnected));
 await process(h,[ev('7'.repeat(32),'offer')]);const c=h.api.current();h.timers.get(c.timeout).fn();await tick();assert.equal(h.api.cue(),null);
 h.audio.state='suspended';await process(h,[ev('8'.repeat(32),'offer')]);h.api.unlockSound();await h.api.current().hang.onclick();const count=h.oscillators.length;h.resumeAudio();await tick();assert.equal(h.oscillators.length,count);assert.equal(h.api.cue(),null);
});

test('terminal signal retries bounded same call after transient failure, never reopens capture',async()=>{
 const h=harness();let failures=2;
 h.signalOverride(data=>data.kind==='hangup'&&failures-->0?Response.json({call_code:'SIGNAL-NETWORK'},{status:502}):null);
 await h.api.startCall(contact,'audio');const c=h.api.current(),pc=c.pc;
 await h.api.endCall(c,true);assert.equal(h.api.current(),null);assert.equal(pc.closed,true);assert.ok(h.localStreams[0].getTracks().every(t=>t.stopped));
 await tick();assert.equal(h.signals().filter(s=>s.kind==='hangup').length,1);h.trigger(1500);await tick();
 assert.equal(h.signals().filter(s=>s.kind==='hangup').length,2);h.trigger(4500);await tick();
 const hangs=h.signals().filter(s=>s.kind==='hangup');assert.equal(hangs.length,3);assert.deepEqual(hangs,[hangs[0],hangs[0],hangs[0]]);
 assert.equal(h.captures.length,1);assert.equal(h.signals().filter(s=>s.kind==='offer').length,1);assert.equal(h.api.current(),null);
});

const networkHangup=data=>data.kind==='hangup'?Response.json({call_code:'SIGNAL-NETWORK'},{status:502}):null;

test('terminal retries stop after three failures and never retry auth/legacy errors',async()=>{
 const h=harness();h.signalOverride(networkHangup);await h.api.startCall(contact,'audio');await h.api.endCall(h.api.current(),true);await tick();
 h.trigger(1500);await tick();h.trigger(4500);await tick();
 assert.equal(h.signals().filter(s=>s.kind==='hangup').length,3);assert.equal([...h.timers.values()].some(t=>[1500,4500].includes(t.ms)),false);
 for(const code of ['SIGNAL-AUTH','SIGNAL-OLD','SIGNAL-CLOSED','SIGNAL-CONTACT','SIGNAL-PAYLOAD']){
  const x=harness();x.signalOverride(data=>data.kind==='hangup'?Response.json({call_code:code},{status:502}):null);
  await x.api.startCall(contact,'audio');await x.api.endCall(x.api.current(),true);await tick();
  assert.equal(x.signals().filter(s=>s.kind==='hangup').length,1);assert.equal([...x.timers.values()].some(t=>[1500,4500].includes(t.ms)),false);
 }
});

test('decline transient failure retries once without capturing, same call id and exact payload',async()=>{
 const h=harness();let fails=1;h.signalOverride(data=>data.kind==='hangup'&&fails-->0?networkHangup(data):null);
 await process(h,[ev('a'.repeat(32),'offer','video')]);const c=h.api.current();await c.hang.onclick();await tick();
 assert.equal(h.api.current(),null);assert.equal(c.dialog.open,false);assert.equal(h.captures.length,0);
 h.trigger(1500);await tick();const hangs=h.signals().filter(s=>s.kind==='hangup');
 assert.equal(hangs.length,2);assert.deepEqual(hangs[0],hangs[1]);assert.equal(hangs[0].callId,c.callId);assert.equal(hangs[0].mode,'video');assert.equal(h.captures.length,0);
 await process(h,[ev(c.callId,'offer','video')]);assert.equal(h.api.current(),null);
});

test('queued terminal retry never crosses session, archived/replaced contact or new call generation',async()=>{
 for(const scenario of ['reset','sync','archive','peer','remove','new-call']){
  const h=harness();h.signalOverride(networkHangup);await h.api.startCall(contact,'audio');await h.api.endCall(h.api.current(),true);await tick();
  const timer=[...h.timers.values()].find(t=>t.ms===1500);assert.ok(timer,scenario);
  if(scenario==='reset')h.api.resetCalls();
  if(scenario==='sync')h.api.changeSyncSession();
  if(scenario==='archive')h.replaceContact({...contact,archived:true});
  if(scenario==='peer')h.replaceContact({...contact,peer:'https://replacement.synthetic.workers.dev'});
  if(scenario==='remove')h.replaceContact({id:'0'.repeat(32),peer:contact.peer});
  if(scenario==='new-call')await h.api.startCall(contact,'audio');
  timer.fn();await tick();assert.equal(h.signals().filter(s=>s.kind==='hangup').length,1,scenario);
 }
});

test('late offer response reasserts at most one terminal signal, no new offer or capture',async()=>{
 const h=harness();let finishOffer,finishHangup;
 h.signalOverride(data=>data.kind==='offer'?new Promise(r=>finishOffer=r):data.kind==='hangup'&&!finishHangup?new Promise(r=>finishHangup=r):null);
 const outgoing=h.api.startCall(contact,'audio');await tick();const c=h.api.current();assert.ok(finishOffer);
 await h.api.endCall(c,true);await tick();assert.ok(finishHangup);finishOffer(null);await outgoing;
 assert.equal(h.signals().filter(s=>s.kind==='hangup').length,1,'coalesce pending hangup');
 finishHangup(null);await tick();assert.equal(h.signals().filter(s=>s.kind==='hangup').length,2,'legacy reassert after late offer');
 assert.equal(h.signals().filter(s=>s.kind==='offer').length,1);assert.equal(h.captures.length,1);assert.equal(h.api.current(),null);
});

test('generic HTTP denial including non-JSON is definitive for terminal retry, never replay stale auth',async()=>{
 for(const status of [400,401,403,404,408,409,422,429,501,505,511]){
  for(const body of ['json','html']){
   const h=harness();h.signalOverride(data=>data.kind==='hangup'?(body==='json'?Response.json({error:'generic worker error'},{status}):new Response('<html>denial</html>',{status})):null);
   await h.api.startCall(contact,'audio');await h.api.endCall(h.api.current(),true);await tick();
   assert.equal(h.signals().filter(s=>s.kind==='hangup').length,1,status+' '+body);
   assert.equal([...h.timers.values()].some(t=>[1500,4500].includes(t.ms)),false,status+' '+body);
  }
 }
 // Even a misleading call_code must not defeat the definitive HTTP status.
 const h=harness();h.signalOverride(data=>data.kind==='hangup'?Response.json({call_code:'SIGNAL-NETWORK'},{status:401}):null);
 await h.api.startCall(contact,'audio');await h.api.endCall(h.api.current(),true);await tick();
 assert.equal([...h.timers.values()].some(t=>[1500,4500].includes(t.ms)),false);
});

test('network rejection and transient gateway HTTP failures still retry identical terminal signal',async()=>{
 for(const kind of ['network',502,503,504]){
  const h=harness();let first=true;h.signalOverride(data=>{
   if(data.kind!=='hangup'||!first)return null;first=false;
   if(kind==='network')throw new TypeError('synthetic fetch rejection');
   return new Response('<html>temporary gateway failure</html>',{status:kind});
  });
  await h.api.startCall(contact,'audio');await h.api.endCall(h.api.current(),true);await tick();h.trigger(1500);await tick();
  const hangs=h.signals().filter(s=>s.kind==='hangup');assert.equal(hangs.length,2);assert.deepEqual(hangs[0],hangs[1]);assert.equal([...h.timers.values()].some(t=>[1500,4500].includes(t.ms)),false);
 }
});

const screenEvent=(callId,kind='offer')=>({contact:contact.id,callId,kind,mode:'screen',sdp:kind==='hangup'?'':screenSDP(kind),created:Date.now()});
const screenCap=(h,at=Date.now())=>({contact:contact.id,peer:contact.peer,session:'synthetic',epoch:h.api.epoch(),sync:0,at});
test('screen sender: stale or synthetic click cannot capture; exact explicit grant gives send-only video and native end stops',async()=>{
 const h=harness();h.localSDP(screenSDP('offer'));
 assert.equal(await h.api.startScreenCall(contact,screenCap(h),{isTrusted:false}),false);
 assert.equal(await h.api.startScreenCall(contact,screenCap(h,Date.now()-30001),{isTrusted:true}),false);
 assert.equal(await h.api.startScreenCall(contact,{...screenCap(h),peer:'https://other.fixture.workers.dev'},{isTrusted:true}),false);
 assert.equal(h.screenCaptures.length,0);assert.equal(h.captures.length,0);
 await h.api.startScreenCall(contact,screenCap(h),{isTrusted:true});const c=h.api.current(),track=h.localStreams[0].getTracks()[0];
 assert.equal(c.mode,'screen');assert.deepEqual(h.screenCaptures,[{video:true,audio:false}]);assert.equal(h.captures.length,0);
 assert.equal(c.pc.getTransceivers()[0].direction,'sendonly');assert.equal(c.phase,'ringing');
 assert.match(c.status.textContent,/Экран ещё не передаётся/);assert.equal(h.screenSignals()[0].kind,'offer');
 await process(h,[screenEvent(c.callId,'answer')]);assert.equal(c.phase,'connecting');
 c.pc.connectionState='connected';c.pc.onconnectionstatechange();assert.equal(c.phase,'connected');assert.match(c.status.textContent,/просмотр не подтверждён/);
 track.listeners.ended();await tick();assert.equal(h.api.current(),null);assert.equal(track.stopped,true);
 assert.deepEqual(h.screenSignals().map(x=>x.kind),['offer','hangup']);assert.equal(h.signals().length,0);
 assert.equal(h.requests.filter(x=>x.path==='/api/call-history-report').length,0);
});
test('screen capture rejects audio tracks, picker rejection or late timeout: no SDP ever sent',async()=>{
 const h=harness(),bad=new Stream([new Track('video'),new Track('audio')]);h.screenCaptureOverride(async()=>bad);
 await h.api.startScreenCall(contact,screenCap(h),{isTrusted:true});assert.equal(h.api.current(),null);assert.ok(bad.getTracks().every(t=>t.stopped));assert.equal(h.screenSignals().length,0);assert.equal(h.captures.length,0);
 const denied=harness();denied.screenCaptureOverride(async()=>{throw Object.assign(Error('denied'),{name:'NotAllowedError'});});
 await denied.api.startScreenCall(contact,screenCap(denied),{isTrusted:true});assert.equal(denied.api.current(),null);assert.match(denied.toasts[0],/SCREEN-DENIED/);assert.equal(denied.screenSignals().length,0);
 const late=harness(),stream=new Stream([new Track('video')]);let resolve;late.screenCaptureOverride(()=>new Promise(r=>resolve=r));
 const pending=late.api.startScreenCall(contact,screenCap(late),{isTrusted:true});await tick();late.trigger(late.api.limits.permission);await tick();resolve(stream);await pending;assert.equal(late.api.current(),null);assert.equal(stream.getTracks()[0].stopped,true);assert.equal(late.screenSignals().length,0);
});
test('screen recipient: explicit viewing consent, never captures, recvonly answer, frame receipt distinct from signaling; native remote end stops',async()=>{
 const h=harness();h.localSDP(screenSDP('answer'));const call='1'.repeat(32);
 await process(h,[screenEvent(call)]);const c=h.api.current();
 assert.equal(c.phase,'incoming');assert.equal(h.pcs.length,0);assert.equal(h.captures.length,0);assert.equal(h.screenCaptures.length,0);assert.equal(c.remote.tag,'video');assert.equal(c.remote.muted,true);
 assert.match(c.status.textContent,/предлагает показать свой экран/);const accept=c.controls.children.find(x=>x.textContent==='Смотреть экран');assert.ok(accept);
 await accept.onclick({isTrusted:false});assert.equal(h.pcs.length,0);assert.equal(c.screenAccepted,undefined);await accept.onclick({isTrusted:true});assert.equal(c.pc.getTransceivers()[0].direction,'recvonly');assert.equal(h.captures.length,0);assert.equal(h.screenCaptures.length,0);assert.equal(h.screenSignals()[0].kind,'answer');
 c.pc.connectionState='connected';c.pc.onconnectionstatechange();assert.match(c.status.textContent,/Ждём изображение/);assert.equal(c.screenFrame,undefined);
 const track=new Track('video');c.pc.ontrack({track});c.remote.videoWidth=640;c.remote.readyState=2;c.remote.listeners.loadeddata();assert.equal(c.screenFrame,true);assert.match(c.status.textContent,/изображение получено/);
 track.listeners.ended();await tick();assert.equal(h.api.current(),null);assert.equal(track.stopped,true);assert.ok(c.remote.srcObject===null);
});
test('screen declined before capture/answer; unexpected remote audio, no frame, disconnect and cross-mode terminal fail safely',async()=>{
 const declined=harness();await process(declined,[screenEvent('2'.repeat(32))]);await declined.api.current().hang.onclick({isTrusted:true});assert.equal(declined.pcs.length,0);assert.deepEqual(declined.screenSignals().map(x=>x.kind),['hangup']);assert.equal(declined.screenCaptures.length+declined.captures.length,0);
 const audio=harness();audio.localSDP(screenSDP('answer'));await process(audio,[screenEvent('3'.repeat(32))]);let c=audio.api.current();await c.controls.children.find(x=>x.textContent==='Смотреть экран').onclick({isTrusted:true});const bad=new Track('audio');c.pc.ontrack({track:bad});await tick();assert.equal(audio.api.current(),null);assert.equal(bad.stopped,true);
 const noframe=harness();noframe.localSDP(screenSDP('answer'));await process(noframe,[screenEvent('4'.repeat(32))]);c=noframe.api.current();await c.controls.children.find(x=>x.textContent==='Смотреть экран').onclick({isTrusted:true});c.pc.connectionState='connected';c.pc.onconnectionstatechange();noframe.trigger(noframe.api.limits.media);await tick();assert.equal(noframe.api.current(),null);assert.match(noframe.toasts[0],/SCREEN-NO-FRAME/);
 const disconnected=harness();disconnected.localSDP(screenSDP('offer'));await disconnected.api.startScreenCall(contact,screenCap(disconnected),{isTrusted:true});c=disconnected.api.current();const ordinaryEnd=ev(c.callId,'hangup','audio');await process(disconnected,[ordinaryEnd]);assert.equal(disconnected.api.current(),c);c.pc.connectionState='disconnected';c.pc.onconnectionstatechange();await tick();assert.equal(disconnected.api.current(),null);assert.equal(disconnected.localStreams[0].getTracks()[0].stopped,true);
});
test('screen strictly validates direction, no malicious media sections or app-data, and ignores wrong mode from ordinary queue',()=>{
 const h=harness(),offer=screenSDP('offer');assert.equal(h.api.screenShareSdp('offer',offer),true);assert.equal(h.api.screenShareSdp('answer',screenSDP('answer')),true);assert.equal(h.api.screenShareSdp('answer',offer),false);
 for(const bad of [offer+'m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',offer+'m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',offer.replace('sendonly','sendrecv'),offer.replace('sendonly','inactive'),offer.replace('video 9','video 0')])assert.equal(h.api.screenShareSdp('offer',bad),false);
});

test('screen offers never displace an already active ordinary call, and ordinary offers cannot replace a screen call',async()=>{
 const a=harness();await a.api.startCall(contact,'video');const original=a.api.current();await process(a,[screenEvent('1'.repeat(32))]);assert.equal(a.api.current(),original);assert.equal(original.closed,false);assert.equal(a.screenSignals().at(-1).kind,'hangup');assert.equal(a.screenCaptures.length,0);
 const b=harness();b.localSDP(screenSDP('offer'));await b.api.startScreenCall(contact,screenCap(b),{isTrusted:true});const screen=b.api.current();await process(b,[ev('1'.repeat(32),'offer','audio')]);assert.equal(b.api.current(),screen);assert.equal(screen.closed,false);assert.equal(b.signals().at(-1).kind,'hangup');assert.equal(b.captures.length,0);await b.api.endCall(screen,true);
});
