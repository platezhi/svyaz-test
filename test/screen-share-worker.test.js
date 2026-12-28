import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../src/worker.js';
const dir=new URL('../migrations/',import.meta.url),files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
const schema=old=>files.filter(f=>!old||!f.startsWith('0048_')).map(f=>readFileSync(new URL(f,dir),'utf8')).join('\n');
const id=n=>n.toString(16).padStart(32,'0');
const sdp=kind=>'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na='+(kind==='offer'?'sendonly':'recvonly')+'\r\na=candidate:synthetic\r\n';
function makeNode(label,old=false){
 const local=new DatabaseSync(':memory:');local.exec(schema(old));
 const db={prepare(q){const stmt=local.prepare(q);let args=[];const w={bind(...a){args=a;return w;},first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args),sync:()=>stmt.run(...args)};return w;},batch:async sts=>{local.exec('BEGIN');try{const r=sts.map(s=>s.sync());local.exec('COMMIT');return r;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const origin='https://'+label+'.screenshare-fixture.workers.dev',key=label.repeat(32);
 return {local,origin,key,env:{DB:db,OWNER_KEY:key}};
}
const request=(n,path,data,key=n.key)=>worker.fetch(new Request(n.origin+path,{method:data===undefined?'GET':'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),n.env);
const ok=async r=>{assert.equal(r.status,200,await r.clone().text());return r.json();};
async function pair(t,old=false){
 const a=makeNode('a'),b=makeNode('b',old),map=new Map([[a.origin,a],[b.origin,b]]),original=globalThis.fetch,requests=[];
 globalThis.fetch=async(url,init)=>{const n=map.get(new URL(url).origin);if(!n)throw Error('isolated network');requests.push(new URL(url).pathname);return worker.fetch(new Request(url,init),n.env);};
 t.after(()=>{globalThis.fetch=original;a.local.close();b.local.close();});
 await ok(await request(a,'/api/profile',{name:'Alice'}));await ok(await request(b,'/api/profile',{name:'Bob'}));
 const invite=await ok(await request(a,'/api/invite',{})),contact=(await ok(await request(b,'/api/connect',{link:invite.link}))).id;
 return {a,b,contact,requests};
}
const send=(n,contact,callId,kind,wire=kind==='hangup'?'':sdp(kind))=>request(n,'/api/screen-share-send',{contact,callId,kind,mode:'screen',sdp:wire});
const cap=(n,contact)=>request(n,'/api/screen-share-capability',{contact});
const events=async n=>(await ok(await request(n,'/api/call-events?screen=1'))).screenEvents;
const ack=(n,contact,callId,kind)=>request(n,'/api/screen-share-ack',{contact,callId,kind});
test('screen capability is authenticated and legacy/new server offer is refused before any screen signaling write',async t=>{
 const {a,b,contact,requests}=await pair(t,true);
 assert.equal((await request(a,'/api/screen-share-capability',{contact},'other-key')).status,401);
 assert.equal((await cap(a,contact)).status,409);
 assert.equal((await send(a,contact,id(1),'offer')).status,409);
 assert.ok(requests.includes('/federation/screen-share-capability'));assert.ok(!requests.includes('/federation/screen-share-signal'));
 assert.equal(a.local.prepare('SELECT count(*) n FROM screen_share_events').get().n,0);
 assert.equal((await cap(b,contact)).status,409);
});
test('screen and ordinary queues are disjoint; explicit offer/answer, ack purges SDP, terminal defeats late replay',async t=>{
 const {a,b,contact}=await pair(t);assert.deepEqual(await ok(await cap(a,contact)),{screenShare:1});
 const call=id(2);await ok(await send(a,contact,call,'offer'));await ok(await send(a,contact,call,'offer'));
 assert.deepEqual((await events(b)).map(e=>[e.kind,e.mode]),[['offer','screen']]);
 assert.deepEqual((await ok(await request(b,'/api/call-events'))).events,[]);
 assert.equal(b.local.prepare('SELECT count(*) n FROM call_history').get().n,0);
 assert.equal(b.local.prepare('SELECT count(*) n FROM call_events').get().n,0);
 await ok(await ack(b,contact,call,'offer'));assert.equal((await events(b)).length,0);
 assert.equal(b.local.prepare('SELECT * FROM screen_share_markers').get().sdp,undefined);
 await ok(await send(b,contact,call,'answer'));assert.equal((await events(a))[0].sdp,sdp('answer'));
 await ok(await ack(a,contact,call,'answer'));await ok(await send(a,contact,call,'hangup'));
 assert.deepEqual((await events(b)).map(x=>x.kind),['hangup']);
 assert.equal((await send(a,contact,call,'offer')).status,502);
 await ok(await ack(b,contact,call,'hangup'));assert.equal((await events(b)).length,0);
 assert.equal(b.local.prepare('SELECT count(*) n FROM screen_share_events').get().n,0);
 assert.equal(b.local.prepare('SELECT count(*) n FROM call_history').get().n,0);
 // Process expiration on another authenticated offer; no stale event body survives.
 b.local.prepare('UPDATE screen_share_markers SET created=?').run(Date.now()-91000);
 await ok(await send(a,contact,id(3),'offer'));assert.equal(b.local.prepare('SELECT count(*) n FROM screen_share_markers').get().n,0);
});
test('invalid screen wire: audio, application, multiple video, sendrecv, wrong direction, inactive, zero port, wrong path and wrong caller rejected',async t=>{
 const {a,b,contact}=await pair(t),offer=sdp('offer'),bad=[offer+'m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',offer+'m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',offer+'m=video 9 UDP/TLS/RTP/SAVPF 96\r\n',offer.replace('sendonly','sendrecv'),offer.replace('sendonly','recvonly'),offer.replace('sendonly','inactive'),offer.replace('video 9','video 0'),offer.replace('a=sendonly\r\n',''),offer+'a=recvonly\r\n'];
 for(let i=0;i<bad.length;i++)assert.equal((await send(a,contact,id(10+i),'offer',bad[i])).status,400);
 assert.equal((await send(a,contact,id(20),'answer',offer)).status,400);
 assert.equal((await request(a,'/api/call-send',{contact,callId:id(21),mode:'screen',kind:'offer',sdp:offer})).status,400);
 assert.equal((await request(b,'/federation/screen-share-signal',{id:contact,from:a.origin,callId:id(22),mode:'screen',kind:'offer',sdp:offer},'0'.repeat(64))).status,403);
 assert.equal((await events(b)).length,0);
});
test('screen 0048 migration is additive and safe to reapply: existing ordinary data and sync revision remain untouched',async t=>{
 const n=makeNode('a',true);t.after(()=>n.local.close());
 await ok(await request(n,'/api/profile',{name:'Fixture'}));
 const contact=id(30),cid=id(31);
 n.local.prepare('INSERT INTO contacts(id,secret,peer,name,created) VALUES(?,?,?,?,?)').run(contact,'a'.repeat(64),'https://old.screen-fixture.workers.dev','Legacy',Date.now());
 n.local.prepare('INSERT INTO call_events(contact,call_id,kind,mode,sdp,created) VALUES(?,?,?,?,?,?)').run(contact,cid,'offer','video','v=0',Date.now());
 const before=n.local.prepare('SELECT * FROM call_events').all(),rev=n.local.prepare('SELECT * FROM sync_revision').get();
 const migration=readFileSync(new URL('0048_screen_share.sql',dir),'utf8');n.local.exec(migration);n.local.exec(migration);
 assert.deepEqual(n.local.prepare('SELECT * FROM call_events').all(),before);assert.deepEqual(n.local.prepare('SELECT * FROM sync_revision').get(),rev);
 assert.equal(n.local.prepare('SELECT count(*) n FROM screen_share_events').get().n,0);
});
