import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../src/worker.js';

const dir=new URL('../migrations/',import.meta.url),schema=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL(f,dir),'utf8')).join('\n');
const id=n=>n.toString(16).padStart(32,'0');

const origin=n=>'https://'+n+'.media-forward.workers.dev';
function node(letter){
 const local=new DatabaseSync(':memory:');local.exec('PRAGMA foreign_keys=ON');local.exec(schema);
 const hooks={beforeRun:null};
 function prepare(q){const stmt=local.prepare(q);return{bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);const read=/^\s*SELECT\b/i.test(q);return{first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>{hooks.beforeRun?.(q,args);return stmt.run(...args);},execute(){hooks.beforeRun?.(q,args);return read?{results:stmt.all(...args)}:stmt.run(...args);}};}};}
 const DB={prepare,batch:async statements=>{local.exec('BEGIN IMMEDIATE');try{const result=statements.map(s=>s.execute());local.exec('COMMIT');return result;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const key=letter.repeat(32);return{local,key,origin:origin(letter),hooks,env:{DB,OWNER_KEY:key,SVYAZ_GROUPS_MVP:'1'}};
}
const call=(n,path,b,auth=n.key)=>worker.fetch(new Request(n.origin+path,{method:b===undefined?'GET':'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body:b===undefined?undefined:JSON.stringify(b)}),n.env);
const ok=async(r,status=200)=>{assert.equal(r.status,status);return r.json();};
const group=(n,op,b)=>call(n,'/api/groups/'+op,b);
async function fixture(t){
 const a=node('a'),b=node('b'),c=node('c'),d=node('d'),nodes=new Map([a,b,c,d].map(n=>[n.origin,n])),offline=new Set(),network={lost:null,requests:[],before:null,after:null},original=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  const u=new URL(url),target=nodes.get(u.origin);if(!target||offline.has(u.origin))throw Error('synthetic offline or external request blocked');
  let payload;try{payload=JSON.parse(typeof init?.body==='string'?init.body:'{}');}catch{}
  network.requests.push({to:u.origin,path:u.pathname});
  network.before?.(u,target);const response=await worker.fetch(new Request(url,init),target.env);network.after?.(u,target);
  if(network.lost===u.origin&&u.pathname==='/federation/media-forward-finish'){network.lost=null;throw Error('synthetic lost ACK after commit');}
  return response;
 };
 t.after(()=>{globalThis.fetch=original;for(const n of nodes.values())n.local.close();});
 for(const n of nodes.values())await ok(await call(n,'/api/profile',{name:n.origin[8].toUpperCase()}));
 const connect=async(n)=>(await ok(await call(n,'/api/connect',{link:(await ok(await call(a,'/api/invite',{}))).link}))).id;
 const ab=await connect(b),ac=await connect(c),ad=await connect(d);
 return{a,b,c,d,ab,ac,ad,offline,network};
}

const hash=async x=>Buffer.from(await crypto.subtle.digest('SHA-256',x)).toString('hex');
const partSize=512*1024;
async function upload(n,contact,mid,raw,mime,name){
 const meta={name,mime,size:raw.length,digest:await hash(raw)};
 await ok(await call(n,'/api/media-start',{contact,id:mid,...meta}));
 for(let offset=0,p=0;offset<raw.length;offset+=partSize,p++)await ok(await worker.fetch(new Request(n.origin+'/api/media-part?'+new URLSearchParams({contact,id:mid,part:String(p)}),{method:'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/octet-stream'},body:raw.slice(offset,offset+partSize)}),n.env));
 assert.equal((await ok(await call(n,'/api/media-finish',{contact,id:mid}))).complete,true);return meta;
}
test('real isolated worker copies verified exact attachment bytes, multiple recipients and same ID after lost ACK',async t=>{
 const {a,b,c,d,ab,ac,ad,network,offline}=await fixture(t);
 const raw=new Uint8Array(700000);raw.set([137,80,78,71,13,10,26,10]);raw[raw.length-1]=37;
 const meta=await upload(b,ab,id(12),raw,'image/png','fixture.png');
 const request={source:ab,sourcePeer:b.origin,sourceId:id(12),contact:ac,peer:c.origin,id:id(13),confirm:true,...meta};
 assert.equal((await call(a,'/api/media-forward',{...request,confirm:false})).status,400);
 assert.equal((await call(a,'/api/media-forward',request,'x'.repeat(32))).status,401);
 assert.equal((await call(a,'/api/media-forward',{...request,peer:d.origin})).status,409);
 assert.equal((await call(a,'/api/media-forward',{...request,digest:'0'.repeat(64)})).status,409);
 network.lost=c.origin;
 assert.deepEqual(await ok(await call(a,'/api/media-forward',request)),{complete:true,delivered:false});
 assert.deepEqual(await ok(await call(a,'/api/media-forward',request)),{complete:true,delivered:true});
 const messages=(await ok(await call(c,'/api/messages?contact='+ac))).messages;assert.equal(messages.length,1);assert.equal(messages[0].media.digest,meta.digest);
 const data=await call(c,'/api/media?contact='+ac+'&id='+id(13));assert.deepEqual(new Uint8Array(await data.arrayBuffer()),raw);
 assert.deepEqual((await ok(await call(d,'/api/messages?contact='+ad))).messages,[]);
 assert.equal((await call(a,'/api/media-forward',{...request,id:id(14),contact:ad,peer:d.origin})).status,200);
 assert.equal((await ok(await call(d,'/api/messages?contact='+ad))).messages.length,1);
 assert.ok(network.requests.every(x=>!x.path.includes('/ai')));
 offline.add(d.origin);assert.equal((await call(a,'/api/media-forward',{...request,id:id(15),contact:ad,peer:d.origin})).status,409);offline.delete(d.origin);
 assert.equal((await call(a,'/api/media-forward',{...request,id:id(15),contact:ad,peer:d.origin})).status,200);
});
test('protected/pending/marked/retargeted sources and targets, tampered bytes, unsupported peer and quota fail closed',async t=>{
 const {a,b,c,ab,ac}=await fixture(t),raw=new Uint8Array([1,2,3]),mid=id(20),meta=await upload(b,ab,mid,raw,'application/octet-stream','fixture.bin');
 const req={source:ab,sourcePeer:b.origin,sourceId:mid,contact:ac,peer:c.origin,id:id(21),confirm:true,...meta};
 for(const contact of [ab,ac]){
  a.local.prepare('INSERT INTO e2ee_keys(contact,local_public) VALUES(?,?)').run(contact,'pending');
  assert.equal((await call(a,'/api/media-forward',req)).status,409);
  a.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(contact);
  const peer=contact===ab?b.origin:c.origin;a.local.prepare('INSERT INTO contact_agent_checks(contact,peer,marked,anchor,period,revision) VALUES(?,?,1,NULL,0,?)').run(contact,peer,id(90));
  assert.equal((await call(a,'/api/media-forward',req)).status,409);
  a.local.prepare('DELETE FROM contact_agent_checks WHERE contact=?').run(contact);
 }
 a.local.prepare('UPDATE media_parts SET data=? WHERE contact=? AND id=?').run(new Uint8Array([4,5,6]),ab,mid);
 assert.equal((await call(a,'/api/media-forward',req)).status,409);
 a.local.prepare('UPDATE media_parts SET data=? WHERE contact=? AND id=?').run(raw,ab,mid);
 // Saturate recipient quota with synthetic staged descriptors, no blob data.
 for(let n=0;n<5;n++)a.local.prepare("INSERT INTO media_items(contact,id,direction,name,mime,size,digest,created) VALUES(?,?,'out','quota.bin','application/octet-stream',4194304,?,1)").run(ac,id(100+n),'1'.repeat(64));
 assert.equal((await call(a,'/api/media-forward',req)).status,409);
 assert.equal(a.local.prepare('SELECT count(*) n FROM messages WHERE contact=?').get(ac).n,0);
});
test('queued attachment forward does not dispatch after source or target protection/agent changes; old receipt-less media unchanged',async t=>{
 const {a,b,c,ab,ac,network}=await fixture(t),raw=new Uint8Array([6,7,8]),meta=await upload(b,ab,id(30),raw,'application/octet-stream','queued.bin');
 const req={source:ab,sourcePeer:b.origin,sourceId:id(30),contact:ac,peer:c.origin,id:id(31),confirm:true,...meta};
 const wait=[];const response=await worker.fetch(new Request(a.origin+'/api/media-forward',{method:'POST',headers:{authorization:'Bearer '+a.key,'content-type':'application/json'},body:JSON.stringify(req)}),a.env,{waitUntil(p){wait.push(p);}});
 assert.equal(response.status,200);await Promise.all(wait);assert.equal(a.local.prepare('SELECT count(*) n FROM media_forward_receipts').get().n,1);
 // Make the recipient absent and force a new retry without marking delivered.
 a.local.prepare('UPDATE messages SET delivered=0,retry_after=0 WHERE contact=? AND id=?').run(ac,id(31));
 for(const who of [ab,ac]){
  a.local.prepare('INSERT INTO e2ee_keys(contact,remote_public) VALUES(?,?)').run(who,'pending');
  const before=network.requests.filter(r=>r.to===c.origin&&r.path.startsWith('/federation/media-')).length;await ok(await call(a,'/api/retry',{}));assert.equal(network.requests.filter(r=>r.to===c.origin&&r.path.startsWith('/federation/media-')).length,before);
  a.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(who);
  a.local.prepare('UPDATE messages SET retry_after=0 WHERE contact=? AND id=?').run(ac,id(31));
 }
 await ok(await call(a,'/api/retry',{}));assert.equal(a.local.prepare('SELECT delivered FROM messages WHERE contact=? AND id=?').get(ac,id(31)).delivered,1);
 assert.equal((await ok(await call(c,'/api/messages?contact='+ac))).messages.length,1);
});

test('strict receiver capability, pending/marked peer-only state, every part and atomic finish guard, legacy rejects without bytes',async t=>{
 const {a,b,c,ab,ac,network}=await fixture(t),raw=new Uint8Array(700000);raw[0]=7;
 const meta=await upload(b,ab,id(40),raw,'application/octet-stream','fixture.bin'),req={source:ab,sourcePeer:b.origin,sourceId:id(40),contact:ac,peer:c.origin,id:id(41),confirm:true,...meta};
 const mediaCalls=()=>network.requests.filter(r=>r.to===c.origin&&r.path.includes('media-forward-part')).length;
 c.local.prepare('INSERT INTO e2ee_keys(contact,local_public) VALUES(?,?)').run(ac,'pending');
 let before=mediaCalls();assert.equal((await call(a,'/api/media-forward',req)).status,409);assert.equal(mediaCalls(),before);
 c.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ac);
 c.local.prepare('INSERT INTO contact_agent_checks(contact,peer,marked,anchor,period,revision) VALUES(?,?,1,NULL,0,?)').run(ac,a.origin,id(90));
 assert.equal((await call(a,'/api/media-forward',req)).status,409);assert.equal(mediaCalls(),before);c.local.prepare('DELETE FROM contact_agent_checks WHERE contact=?').run(ac);
 // Race immediately after strict start, before any part can commit.
 network.after=(u,n)=>{if(n===c&&u.pathname==='/federation/media-forward-start'){network.after=null;c.local.prepare('INSERT INTO e2ee_keys(contact,local_public) VALUES(?,?)').run(ac,'pending');}};
 assert.deepEqual(await ok(await call(a,'/api/media-forward',req)),{complete:true,delivered:false});
 assert.equal(c.local.prepare('SELECT count(*) n FROM media_parts WHERE contact=? AND id=?').get(ac,id(41)).n,0);
 assert.equal(c.local.prepare('SELECT count(*) n FROM messages WHERE contact=? AND id=?').get(ac,id(41)).n,0);
 c.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ac);
 const secret=c.local.prepare('SELECT secret FROM contacts WHERE id=?').get(ac).secret;
 // Same-ID downgrade through ordinary start/part/finish is rejected.
 assert.equal((await call(c,'/federation/media-start',{id:ac,from:a.origin,messageId:id(41),...meta},secret)).status,409);
 assert.equal((await call(c,'/federation/media-finish',{id:ac,from:a.origin,messageId:id(41)},secret)).status,409);
 // Flip the receiver pending state from inside part atomic INSERT.
 c.hooks.beforeRun=(q,args)=>{if(q.includes('INSERT OR IGNORE INTO media_parts')&&args[1]===id(41)){c.hooks.beforeRun=null;c.local.prepare('INSERT INTO e2ee_keys(contact,local_public) VALUES(?,?)').run(ac,'pending');}};
 assert.deepEqual(await ok(await call(a,'/api/media-forward',req)),{complete:true,delivered:false});
 assert.equal(c.local.prepare('SELECT count(*) n FROM media_parts WHERE contact=? AND id=?').get(ac,id(41)).n,0);
 c.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ac);
 network.before=(u,n)=>{if(n===c&&u.pathname==='/federation/media-forward-finish'){network.before=null;c.local.prepare('INSERT INTO e2ee_keys(contact,local_public) VALUES(?,?)').run(ac,'pending');}};
 assert.deepEqual(await ok(await call(a,'/api/media-forward',req)),{complete:true,delivered:false});
 assert.equal(c.local.prepare('SELECT count(*) n FROM messages WHERE contact=? AND id=?').get(ac,id(41)).n,0);
 c.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ac);
 c.hooks.beforeRun=(q,args)=>{if(q.includes('INSERT OR IGNORE INTO messages')&&args[1]===id(41)){c.hooks.beforeRun=null;c.local.prepare('INSERT INTO e2ee_keys(contact,local_public) VALUES(?,?)').run(ac,'pending');}};
 assert.deepEqual(await ok(await call(a,'/api/media-forward',req)),{complete:true,delivered:false});
 assert.equal(c.local.prepare('SELECT count(*) n FROM messages WHERE contact=? AND id=?').get(ac,id(41)).n,0);
 c.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ac);
 assert.deepEqual(await ok(await call(a,'/api/media-forward',req)),{complete:true,delivered:true});
 assert.equal(c.local.prepare('SELECT count(*) n FROM messages WHERE contact=? AND id=?').get(ac,id(41)).n,1);
 // Migration absent mimics a receiver incapable of strict negotiation.
 c.local.exec('DROP TABLE media_forward_inbound');before=mediaCalls();
 assert.equal((await call(a,'/api/media-forward',{...req,id:id(42)})).status,409);assert.equal(mediaCalls(),before);
});
