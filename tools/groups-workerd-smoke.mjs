// Explicit optional local Workerd/D1 smoke. Uses Miniflare bundled with local Wrangler.
// Runs three isolated synthetic servers, never connects to Cloudflare or the Internet.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
const migrationDir=new URL('../migrations/',import.meta.url);
const groupFile='0021_groups_mvp.sql';
function parseStatements(source){
const parsed=spawnSync('python',['-c',"import sqlite3,sys,json\na=[];buf=''\nfor line in sys.stdin:\n buf+=line\n if sqlite3.complete_statement(buf): a.append(buf);buf=''\nif buf.strip() and not all(x.strip().startswith('--') for x in buf.splitlines() if x.strip()): raise Exception('incomplete migration')\nprint(json.dumps(a))"],{input:source,encoding:'utf8'});
assert.equal(parsed.status,0,parsed.stderr);return JSON.parse(parsed.stdout);
}
const baseStatements=parseStatements(readdirSync(migrationDir).filter(f=>f.endsWith('.sql')&&f!==groupFile).sort().map(f=>readFileSync(new URL(f,migrationDir),'utf8')).join('\n'));
const groupStatements=parseStatements(readFileSync(new URL(groupFile,migrationDir),'utf8'));
const nodes=new Map(),origins=new Map(),outbound=[],runtimeLogs=[];let dropJoinAck=false,denyJoin=false;
const keyHash=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
function request(n,path,body,auth=n.key){return n.mf.dispatchFetch(n.origin+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});}
const ok=async (r,status=200)=>{assert.equal(r.status,status,'unexpected status '+r.status);return r.json();};
const api=(n,op,body)=>request(n,'/api/groups/'+op,body);
const id=n=>String(n).padStart(32,'0');
try{
 for(const letter of ['a','b','c']){
  const origin='https://'+letter+'.group-workerd.workers.dev',key=letter.repeat(32);
  const mf=new Miniflare(convertV4MiniflareOptions({log:new Log(LogLevel.NONE),handleStructuredLogs:entry=>runtimeLogs.push(entry),telemetry:{enabled:false},cf:false,logRequests:false,workers:[{
   name:'synthetic-'+letter,unsafeRegisterWorker:false,modules:true,scriptPath:fileURLToPath(new URL('../src/worker.js',import.meta.url)),compatibilityDate:'2026-12-01',compatibilityFlags:['global_fetch_strictly_public','fetch_redirect_error'],
   bindings:{OWNER_KEY:key,...(letter==='c'?{}:{SVYAZ_GROUPS_MVP:'1'})},d1Databases:{DB:'groups-smoke-'+letter},
   outboundService:async incoming=>{
    const u=new URL(incoming.url),target=origins.get(u.origin);if(!target)throw Error('synthetic test blocked external request');
    const body=incoming.method==='GET'||incoming.method==='HEAD'?undefined:await incoming.text();
    outbound.push({url:u.href,body,authorization:incoming.headers.get('authorization')});
    if(denyJoin&&u.pathname==='/federation/groups/join')return new Response(JSON.stringify({code:'group_denied'}),{status:403,headers:{'content-type':'application/json'}});
    const response=await target.mf.dispatchFetch(u.href,{method:incoming.method,headers:incoming.headers,body,redirect:'error'});if(dropJoinAck&&u.pathname==='/federation/groups/join'){dropJoinAck=false;await response.text();throw Error('synthetic lost join acknowledgement');}return response;
   }
  }]}));
  const n={mf,origin,key};nodes.set(letter,n);origins.set(origin,n);
 }
 for(const n of nodes.values()){
  n.db=await n.mf.getD1Database('DB');for(const statement of baseStatements)await n.db.prepare(statement).run();
  const profile=await ok(await request(n,'/api/profile',{name:n.origin[8].toUpperCase()}));assert.ok(profile);
 }
 const a=nodes.get('a'),b=nodes.get('b'),c=nodes.get('c');
 const personal=await ok(await request(a,'/api/invite',{})),pair=(await ok(await request(b,'/api/connect',{link:personal.link}))).id;
 await ok(await request(a,'/api/send',{contact:pair,id:id(9),text:'Before migration'}));
 const seedA=await ok(await request(a,'/api/sync')),seedB=await ok(await request(b,'/api/sync'));
 // Model the installed 1.9.16 D1 upgrade: 0018 and 0022 already exist, 0021 arrives afterward.
 for(const n of nodes.values())for(const statement of groupStatements)await n.db.prepare(statement).run();
 assert.equal((await ok(await request(a,'/api/sync?since='+seedA.token))).unchanged,true);
 assert.equal((await ok(await request(b,'/api/sync?since='+seedB.token))).unchanged,true);
 assert.equal((await ok(await request(b,'/api/messages?contact='+pair))).messages[0].body,'Before migration');
 assert.equal((await api(c,'list',{})).status,404);
 assert.equal((await request(a,'/api/groups/list',{},'wrong-key')).status,401);
 const ar=await ok(await request(a,'/api/sync')),br=await ok(await request(b,'/api/sync'));
 assert.equal((await api(a,'create',{title:'No consent'})).status,400);
 const created=await ok(await api(a,'create',{title:'Local workerd group',consent:true})),group=created.group.id;
 const invite=(await ok(await api(a,'invite',{group,contact:pair}))).invite;
 assert.equal(invite.v,3);assert.ok(invite.nonce&&!invite.secret);
 assert.equal((await request(a,'/federation/groups/join',{group,member:invite.member,from:b.origin,name:'Wrong'},invite.nonce)).status,403);
 assert.equal((await api(b,'accept',{invite,consent:false})).status,400);
 const tamper=i=>({...i,nonce:(i.nonce[0]==='0'?'1':'0')+i.nonce.slice(1)});
 const failed=await ok(await api(b,'accept',{invite:tamper(invite),consent:true}));assert.equal(failed.status,'rejected');assert.equal(failed.code,'group_unjoined_denied');
 assert.equal((await api(b,'accept',{invite,consent:true})).status,409);

 assert.equal((await ok(await api(b,'accept',{invite,consent:true,rejoinConfirm:true}))).status,'active');
 const token=(await b.db.prepare('SELECT secret FROM gm_local WHERE group_id=?').bind(group).first()).secret,shared=(await a.db.prepare('SELECT secret FROM contacts WHERE id=?').bind(pair).first()).secret;
 assert.notEqual(token,invite.nonce);assert.notEqual(token,shared);
 const joinK=await crypto.subtle.importKey('raw',new TextEncoder().encode(shared),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const joinKey=Buffer.from(await crypto.subtle.sign('HMAC',joinK,new TextEncoder().encode(JSON.stringify(['SVYAZ_GROUP_INVITE_V3',invite.contact,invite.host,invite.recipient,invite.group,invite.member,invite.nonce,invite.expires,invite.title])))).toString('hex');
 assert.notEqual(token,joinKey);assert.equal((await b.db.prepare('SELECT invite_secret FROM gm_local WHERE group_id=?').bind(group).first()).invite_secret,null);
 assert.equal((await request(a,'/federation/groups/sync',{group,member:invite.member,from:b.origin,cursor:0},joinKey)).status,403);

 assert.equal((await a.db.prepare('SELECT token_hash FROM gm_members WHERE member_id=?').bind(invite.member).first()).token_hash,await keyHash(token));
 assert.equal((await request(a,'/api/groups/list',{},token)).status,401);
 for(let i=0;i<3;i++)await ok(await api(b,'sync',{group}));
 await ok(await api(a,'event',{group,clientId:id(1),kind:'message',body:{text:'A to group'}}));
 await ok(await api(b,'sync',{group}));assert.ok((await ok(await api(b,'state',{group}))).events.some(e=>e.body.text==='A to group'));
 await ok(await api(b,'event',{group,clientId:id(2),kind:'message',body:{text:'B to group'}}));assert.ok((await ok(await api(a,'state',{group}))).events.some(e=>e.body.text==='B to group'));
 assert.equal((await ok(await request(a,'/api/sync?since='+ar.token))).unchanged,true);
 assert.equal((await ok(await request(b,'/api/sync?since='+br.token))).unchanged,true);
 assert.deepEqual((await ok(await request(a,'/api/messages?contact='+pair))).messages.map(x=>x.body),['Before migration']);
 await ok(await request(a,'/api/send',{contact:pair,id:id(3),text:'Private only'}));assert.equal((await ok(await request(b,'/api/sync?since='+br.token))).unchanged,false);
 assert.ok(!(await ok(await api(b,'state',{group}))).events.some(e=>e.body.text==='Private only'));
 // Concurrent real D1 inserts must allocate exactly one sequence each; 2-item pages catch up without a gap.
 const burst=await Promise.all(Array.from({length:6},(_,i)=>api(a,'event',{group,clientId:id(40+i),kind:'message',body:{text:'burst-'+i}}).then(r=>ok(r))));
 const ordered=burst.map(x=>x.seq).sort((x,y)=>x-y);assert.equal(new Set(ordered).size,6);assert.equal(ordered.at(-1)-ordered[0],5);
 let more=true;for(let i=0;i<15&&more;i++)more=!!(await ok(await api(b,'sync',{group}))).more;assert.equal(more,false);
 const caught=await ok(await api(b,'state',{group}));assert.equal(caught.events.filter(e=>e.body.text?.startsWith('burst-')).length,6);assert.ok(caught.events.every(e=>e.seq<=caught.cursor));
 await ok(await api(b,'clear',{group,confirm:true}));await ok(await api(b,'sync',{group}));assert.equal((await ok(await api(b,'state',{group}))).events.length,0);assert.ok((await ok(await api(a,'state',{group}))).events.some(e=>e.body.text==='burst-0'));

 const groupRpcs=outbound.filter(x=>new URL(x.url).pathname.startsWith('/federation/groups/'));
 assert.ok(groupRpcs.some(x=>x.authorization==='Bearer '+token));
 for(const r of groupRpcs){assert.ok(!r.url.includes(token)&&!r.url.includes(shared)&&!r.url.includes(invite.nonce));assert.ok(!r.body.includes(token)&&!r.body.includes(shared)&&!r.body.includes(invite.nonce));assert.equal(new URL(r.url).search,'');}
 assert.ok(!JSON.stringify(runtimeLogs).includes(token)&&!JSON.stringify(runtimeLogs).includes(shared));
 await ok(await api(a,'event',{group,clientId:id(60),kind:'message',body:{text:'Retain previous local group history'}}));
 await ok(await api(b,'sync',{group}));assert.ok((await ok(await api(b,'state',{group}))).events.some(e=>e.body.text==='Retain previous local group history'));
 await ok(await api(a,'event',{group,clientId:id(4),kind:'kick',target:invite.member,body:{}}));
 assert.equal((await ok(await api(b,'sync',{group}))).status,'revoked');
 assert.equal((await request(a,'/federation/groups/sync',{group,member:invite.member,from:b.origin,cursor:0},token)).status,403);
 await ok(await api(a,'event',{group,clientId:id(61),kind:'message',body:{text:'Between membership sessions'}}));
 const next=(await ok(await api(a,'invite',{group,contact:pair}))).invite;assert.notEqual(next.member,invite.member);
 assert.equal((await api(b,'accept',{invite:next,consent:true})).status,409);
 const badRejoin=await api(b,'accept',{invite:tamper(next),consent:true,rejoinConfirm:true});assert.equal(badRejoin.status,409);assert.equal((await badRejoin.json()).code,'group_rejoin_rejected');
 assert.equal((await b.db.prepare('SELECT count(*) n FROM gm_rejoin_pending WHERE group_id=?').bind(group).first()).n,0);
 assert.ok((await ok(await api(b,'state',{group}))).events.some(e=>e.body.text==='Retain previous local group history'));

 dropJoinAck=true;assert.equal((await ok(await api(b,'accept',{invite:next,consent:true,rejoinConfirm:true}))).status,'rejoin-waiting');assert.equal(dropJoinAck,false);
 const staged=await b.db.prepare('SELECT secret,new_member FROM gm_rejoin_pending WHERE group_id=?').bind(group).first();assert.ok(staged?.secret&&staged.new_member===next.member);assert.notEqual(staged.secret,token);
 assert.ok((await ok(await api(b,'state',{group}))).events.some(e=>e.body.text==='Retain previous local group history'));
 denyJoin=true;assert.equal((await ok(await api(b,'accept',{invite:next,consent:true,rejoinConfirm:true}))).status,'active');denyJoin=false;
 assert.equal((await b.db.prepare('SELECT secret FROM gm_local WHERE group_id=?').bind(group).first()).secret,staged.secret);
 assert.equal((await b.db.prepare('SELECT count(*) n FROM gm_rejoin_pending WHERE group_id=?').bind(group).first()).n,0);
 assert.equal((await a.db.prepare("SELECT count(*) n FROM gm_events WHERE group_id=? AND actor=? AND kind='join'").bind(group,next.member).first()).n,1);
 await ok(await api(b,'sync',{group}));const rejoined=await ok(await api(b,'state',{group}));assert.ok(!rejoined.events.some(e=>['Retain previous local group history','Between membership sessions'].includes(e.body.text)));
 assert.equal((await request(a,'/federation/groups/sync',{group,member:next.member,from:b.origin,cursor:0},token)).status,403);
 assert.ok(!JSON.stringify(runtimeLogs).includes(staged.secret)&&!JSON.stringify(runtimeLogs).includes(joinKey));

 console.log('PASS actual Workerd + D1 (3 synthetic nodes): additive 0021 after populated 0022, disabled/auth, v3 stolen nonce + distinct active token, bidirectional group text, concurrent seq and catch-up, personal sync isolation, local clear, revoke, P1 tampered primary/rejoin recovery, lost-ACK rejoin after definitive denial with exact active token, credential URL/body/log checks.');
}finally{await Promise.allSettled([...nodes.values()].map(n=>n.mf.dispose()));}
