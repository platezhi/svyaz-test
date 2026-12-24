// Local-only synthetic group sandbox. No personal account, production credentials or network access.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../src/worker.js';
const dir=new URL('../migrations/',import.meta.url);
const schema=readdirSync(dir).filter(x=>x.endsWith('.sql')).sort().map(x=>readFileSync(new URL(x,dir),'utf8')).join('\n');
const nodes=new Map();
for(const letter of ['a','b','c']){
 const local=new DatabaseSync(':memory:');local.exec('PRAGMA foreign_keys=ON');local.exec(schema);
 const DB={prepare(q){const stmt=local.prepare(q);return {bind(...args){args=args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);return {first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args),execute:()=>/^\s*SELECT\b/i.test(q)?{results:stmt.all(...args)}:stmt.run(...args)};}}},batch:async statements=>{local.exec('BEGIN IMMEDIATE');try{const result=statements.map(s=>s.execute());local.exec('COMMIT');return result;}catch(e){local.exec('ROLLBACK');throw e;}}};
 const origin='https://'+letter+'.synthetic.workers.dev',key=letter.repeat(32);
 nodes.set(letter,{local,origin,key,env:{DB,OWNER_KEY:key,SVYAZ_GROUPS_MVP:'1'}});
}
const origins=new Map([...nodes.values()].map(n=>[n.origin,n]));
globalThis.fetch=async(url,init)=>{const n=origins.get(new URL(url).origin);if(!n)throw Error('Synthetic demo blocks all external network requests');return worker.fetch(new Request(url,init),n.env);};
const request=(n,path,body)=>worker.fetch(new Request(n.origin+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+n.key,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),n.env);
const ok=async res=>{if(!res.ok)throw Error('Synthetic setup failed: '+res.status);return res.json();};
const a=nodes.get('a'),b=nodes.get('b'),c=nodes.get('c');
for(const [n,name] of [[a,'Анна (макет)'],[b,'Борис (макет)'],[c,'Вера (макет)']])await ok(await request(n,'/api/profile',{name}));
for(const [host,peer] of [[a,b],[a,c],[b,c]]){const invite=await ok(await request(host,'/api/invite',{}));await ok(await request(peer,'/api/connect',{link:invite.link}));}
const staticFiles=new Map([['/',['groups-mvp-demo.html','text/html; charset=utf-8']],['/groups.js',['groups-mvp-demo.js','text/javascript; charset=utf-8']],['/groups.css',['groups-mvp-demo.css','text/css; charset=utf-8']]]);
const ops=new Set(['create','invite','accept','refuse','list','state','event','sync','clear','resume']);
let uiOrigin;
const json=(res,status,data)=>{res.statusCode=status;res.setHeader('content-type','application/json; charset=utf-8');res.end(JSON.stringify(data));};
const server=http.createServer(async(req,res)=>{
 res.setHeader('cache-control','no-store');res.setHeader('referrer-policy','no-referrer');res.setHeader('x-content-type-options','nosniff');res.setHeader('x-frame-options','DENY');
 res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
 try{
  const url=new URL(req.url,uiOrigin),file=staticFiles.get(url.pathname);
  if(file&&req.method==='GET'){res.setHeader('content-type',file[1]);return res.end(readFileSync(new URL(file[0],import.meta.url)));}
  const m=/^\/demo\/([abc])\/(\w+)$/.exec(url.pathname);
  if(!m||req.method!=='POST'||req.headers.origin!==uiOrigin||!(req.headers['content-type']||'').startsWith('application/json'))return json(res,403,{error:'Локальный макет: запрос должен быть из этой страницы.'});
  let bytes=0,parts=[];for await(const part of req){bytes+=part.length;if(bytes>24000)return json(res,413,{error:'Слишком большой запрос'});parts.push(part);}
  const body=JSON.parse(Buffer.concat(parts).toString('utf8')),n=nodes.get(m[1]),op=m[2];
  if(op==='contacts'){const state=await ok(await request(n,'/api/state'));return json(res,200,{contacts:state.contacts.filter(x=>x.peer&&!x.archived).map(x=>({id:x.id,name:x.name}))});}
  if(!ops.has(op))return json(res,404,{error:'Нет действия'});
  const result=await request(n,'/api/groups/'+op,body);return json(res,result.status,await result.json());
 }catch{return json(res,400,{error:'Некорректный запрос макета'});}
});
await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(Number(process.env.GROUP_DEMO_PORT||0),'127.0.0.1',resolve);});
uiOrigin='http://127.0.0.1:'+server.address().port;
console.log('Synthetic groups demo: '+uiOrigin+' (A/B/C, in-memory only; Ctrl+C to stop)');
function shutdown(){server.close(()=>{for(const n of nodes.values())n.local.close();process.exit(0);});}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
