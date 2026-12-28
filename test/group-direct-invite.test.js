import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../src/worker.js';

const dir=new URL('../migrations/',import.meta.url),schema=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL(f,dir),'utf8')).join('\n');
const id=n=>n.toString(16).padStart(32,'0');
const marker='SVYAZ_GROUP_INVITE1:';
const origin=n=>'https://'+n+'.direct-group.workers.dev';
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
 const a=node('a'),b=node('b'),c=node('c'),d=node('d'),nodes=new Map([a,b,c,d].map(n=>[n.origin,n])),offline=new Set(),network={lost:null,markerAttempts:[]},original=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  const u=new URL(url),target=nodes.get(u.origin);if(!target||offline.has(u.origin))throw Error('synthetic offline or external request blocked');
  let payload;try{payload=JSON.parse(typeof init?.body==='string'?init.body:'{}');}catch{}
  if(u.pathname==='/federation/message'&&typeof payload?.text==='string'&&payload.text.includes(marker))network.markerAttempts.push({to:u.origin,id:payload.messageId});
  const response=await worker.fetch(new Request(url,init),target.env);
  if(network.lost===u.origin&&u.pathname==='/federation/message'){network.lost=null;throw Error('synthetic lost ACK after commit');}
  return response;
 };
 t.after(()=>{globalThis.fetch=original;for(const n of nodes.values())n.local.close();});
 for(const n of nodes.values())await ok(await call(n,'/api/profile',{name:n.origin[8].toUpperCase()}));
 const connect=async(n)=>(await ok(await call(n,'/api/connect',{link:(await ok(await call(a,'/api/invite',{}))).link}))).id;
 const ab=await connect(b),ac=await connect(c),ad=await connect(d);
 const create=async(title='Synthetic group')=>(await ok(await group(a,'create',{title,avatar:null,consent:true}))).group.id;
 return{a,b,c,d,ab,ac,ad,create,offline,network};
}
const send=(a,g,contact,peer,requestId)=>group(a,'invite-direct',{group:g,contact,peer,requestId,confirm:true});
const resume=(a,g,contact,peer,member)=>group(a,'invite-direct',{group:g,contact,peer,member,confirm:true});
const messages=async(n,contact)=>(await ok(await call(n,'/api/messages?contact='+contact))).messages;
const open=(n,contact,id)=>group(n,'open-direct-invite',{contact,id});
const pairs=(n,id)=>n.local.prepare('SELECT * FROM contacts WHERE id=?').get(id);
const pending=(n,g,member)=>n.local.prepare('SELECT * FROM gm_members WHERE group_id=? AND member_id=?').get(g,member);
const count=(n,g)=>n.local.prepare('SELECT count(*) n FROM gm_members WHERE group_id=?').get(g).n;
function assertNoInviteSecret(message,nonce){
 assert.ok(message.body.includes(marker));assert.ok(!message.body.includes(nonce));assert.ok(!message.body.includes('https://'));assert.ok(!message.body.includes('groupJoin'));
}

test('direct invitations address only the chosen personal pairs; distinct one-use receipt, lost ACK and offline delivery remain idempotent',async t=>{
 const {a,b,c,d,ab,ac,ad,create,offline,network}=await fixture(t),g=await create();
 assert.equal((await ok(await group(a,'list',{}))).directInviteSupported,true);
 assert.equal((await group(a,'invite-direct',{group:g,contact:ab,peer:b.origin,requestId:id(1),confirm:false})).status,400);
 assert.equal((await send(a,g,ab,c.origin,id(1))).status,409);assert.equal(count(a,g),1);
 offline.add(b.origin);const first=await ok(await send(a,g,ab,b.origin,id(1)));assert.equal(first.status,'queued');assert.equal(count(a,g),2);
 network.lost=c.origin;const second=await ok(await send(a,g,ac,c.origin,id(2)));assert.equal(second.status,'queued');assert.notEqual(first.member,second.member);assert.equal(count(a,g),3);
 assert.deepEqual(await messages(b,ab),[]);assert.equal((await messages(c,ac)).length,1);assert.deepEqual(await messages(d,ad),[]);
 const nonceB=pending(a,g,first.member).invite_nonce,nonceC=pending(a,g,second.member).invite_nonce;assert.notEqual(nonceB,nonceC);
 for(const [contact,member,nonce] of [[ab,first.member,nonceB],[ac,second.member,nonceC]]){const m=(await messages(a,contact)).find(m=>m.id===member);assertNoInviteSecret(m,nonce);}
 const roster=await ok(await group(a,'state',{group:g,after:0,invitePicker:true}));assert.equal(roster.invitations.length,2);assert.ok(roster.invitations.every(i=>i.directStatus==='queued'));
 const again=await ok(await send(a,g,ac,c.origin,id(2)));assert.equal(again.member,second.member);assert.equal(again.status,'sent');assert.equal((await messages(c,ac)).length,1);assert.equal(count(a,g),3);
 offline.delete(b.origin);await ok(await call(a,'/api/retry',{}));assert.equal((await messages(b,ab)).length,1);const resumed=await ok(await resume(a,g,ab,b.origin,first.member));assert.equal(resumed.member,first.member);assert.equal(resumed.status,'sent');assert.equal((await messages(b,ab)).length,1);assert.equal(count(a,g),3);
 assert.ok(network.markerAttempts.every(x=>[b.origin,c.origin].includes(x.to)));
 // Direct chat/search/AI history never contains the receipt nonce/URL. Only
 // an authenticated intended recipient can open the exact marker.
 assertNoInviteSecret((await messages(b,ab))[0],nonceB);
 const gpt=await ok(await call(b,'/api/gpt-context',{contact:ab,prompt:'приглашение'}));assert.ok(!JSON.stringify(gpt).includes(marker));assert.ok(!JSON.stringify(gpt).includes(nonceB));
 const search=await ok(await call(b,'/api/search?q='+encodeURIComponent('Приглашение')));assert.deepEqual(search.results,[]);
 assert.equal((await open(d,ad,first.member)).status,403);assert.equal((await open(c,ac,first.member)).status,403);
 const forged=await call(a,'/federation/group-invite-receipt',{id:ac,from:c.origin,group:g,member:first.member},pairs(c,ac).secret);assert.equal(forged.status,403);
 const receipt=(await ok(await open(b,ab,first.member))).invite;assert.equal(receipt.nonce,nonceB);assert.equal(receipt.recipient,b.origin);assert.equal(receipt.contact,ab);assert.equal(receipt.group,g);assert.equal(receipt.member,first.member);
 assert.equal(b.local.prepare('SELECT count(*) n FROM gm_local').get().n,0);assert.equal((await group(b,'accept',{invite:receipt,consent:false})).status,400);
 assert.equal((await ok(await group(b,'accept',{invite:receipt,consent:true}))).status,'active');assert.notEqual((await open(b,ab,first.member)).status,200);
 const other=(await ok(await open(c,ac,second.member))).invite;assert.equal((await ok(await group(c,'refuse',{invite:other,consent:false}))).status,'refused');assert.notEqual((await open(c,ac,second.member)).status,200);
 assert.equal((await call(a,'/api/send',{contact:ad,id:id(99),text:(await messages(a,ab))[0].body})).status,400);
 assert.equal((await call(a,'/api/message-local',{contact:ab,id:first.member,scope:'local',action:'edit',confirm:true,expected:(await messages(a,ab))[0].body,text:'fake'})).status,409);
});

test('revocation and expiry stop queued delivery and make existing received card unusable; group gate off leaves ordinary retry intact',async t=>{
 const {a,b,c,ab,ac,create,offline,network}=await fixture(t),g=await create();
 offline.add(b.origin);const before=await ok(await send(a,g,ab,b.origin,id(4)));assert.equal(before.status,'queued');
 await ok(await group(a,'revoke-invite',{group:g,member:before.member,confirm:true}));offline.delete(b.origin);
 const prior=network.markerAttempts.length;await ok(await call(a,'/api/retry',{}));assert.equal(network.markerAttempts.length,prior);assert.deepEqual(await messages(b,ab),[]);
 assert.notEqual((await send(a,g,ab,b.origin,id(4))).status,200);assert.equal((await messages(a,ab))[0].directInviteStatus,'closed');
 const later=await ok(await send(a,g,ac,c.origin,id(5)));assert.equal(later.status,'sent');
 a.local.prepare('UPDATE gm_members SET expires=? WHERE group_id=? AND member_id=?').run(Date.now()-1,g,later.member);
 assert.notEqual((await open(c,ac,later.member)).status,200);
 const g2=await create('Another synthetic group');offline.add(b.origin);const held=await ok(await send(a,g2,ab,b.origin,id(6)));assert.equal(held.status,'queued');offline.delete(b.origin);
 a.env.SVYAZ_GROUPS_MVP='0';await ok(await call(a,'/api/retry',{}));assert.deepEqual(await messages(b,ab),[]);
 assert.equal((await send(a,g2,ab,b.origin,id(7))).status,404);a.env.SVYAZ_GROUPS_MVP='1';
 await ok(await call(a,'/api/retry',{}));assert.equal((await messages(b,ab)).length,1);
 a.env.SVYAZ_GROUPS_MVP='0';assert.notEqual((await open(b,ab,held.member)).status,200);
});

test('protected, pending-key and marked-agent contacts fail closed; exact receive insert rechecks a concurrent protection change',async t=>{
 const {a,b,c,d,ab,ac,ad,create}=await fixture(t),g=await create();
 a.local.prepare('INSERT INTO e2ee_keys(contact,secure) VALUES(?,1)').run(ab);
 assert.equal((await send(a,g,ab,b.origin,id(10))).status,409);assert.equal(count(a,g),1);
 a.local.prepare('INSERT INTO e2ee_keys(contact,remote_public) VALUES(?,?)').run(ac,'synthetic-pending');
 assert.equal((await send(a,g,ac,c.origin,id(11))).status,409);assert.equal(count(a,g),1);
 a.local.prepare('INSERT INTO contact_agent_checks(contact,peer,marked,anchor,period,revision) VALUES(?,?,1,NULL,0,?)').run(ad,d.origin,id(12));
 assert.equal((await send(a,g,ad,d.origin,id(12))).status,409);assert.equal(count(a,g),1);
 assert.deepEqual(await messages(b,ab),[]);assert.deepEqual(await messages(c,ac),[]);assert.deepEqual(await messages(d,ad),[]);
 a.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ab);
 b.hooks.beforeRun=(q,args)=>{if(q.includes('INSERT OR IGNORE INTO messages')&&args[2]==='in'&&String(args[3]).includes(marker)){b.hooks.beforeRun=null;b.local.prepare('INSERT INTO e2ee_keys(contact,secure) VALUES(?,1)').run(ab);}};
 assert.equal((await send(a,g,ab,b.origin,id(13))).status,409);assert.deepEqual(await messages(b,ab),[]);
 const row=(await messages(a,ab))[0];assert.equal(row.directInviteStatus,'closed');const state=await ok(await group(a,'state',{group:g,after:0}));assert.equal(state.invitations[0].directStatus,'failed');
 // No auto delivery after a terminal denial; explicit retry reuses exact marker.
 b.local.prepare('DELETE FROM e2ee_keys WHERE contact=?').run(ab);await ok(await call(a,'/api/retry',{}));assert.deepEqual(await messages(b,ab),[]);
 assert.equal((await ok(await resume(a,g,ab,b.origin,row.id))).status,'sent');assert.equal((await messages(b,ab)).length,1);
 b.local.prepare('INSERT INTO e2ee_keys(contact,secure) VALUES(?,1)').run(ab);assert.equal((await open(b,ab,row.id)).status,409);
});
