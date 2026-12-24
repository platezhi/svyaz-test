const $=id=>document.getElementById(id),node='node';
let group=null,state=null,after=0,busy=false;
function say(text){$('feedback').textContent=text;}
async function api(op,body={}){
 const res=await fetch('/demo/'+$(node).value+'/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error'});
 const data=await res.json();if(!res.ok)throw Error(data.error||data.code||'Действие отклонено');return data;
}
const button=(text,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>run(action);return b;};
const p=text=>{const e=document.createElement('p');e.textContent=text;return e;};
async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){say(e.message||'Ошибка');}finally{busy=false;}}
function option(id,text){const o=document.createElement('option');o.value=id;o.textContent=text;return o;}
async function list(){
 const [data,contacts]=await Promise.all([api('list'),api('contacts')]);$('groups').replaceChildren();$('contacts').replaceChildren(option('','Выбери личный контакт'),...contacts.contacts.map(c=>option(c.id,c.name)));
 for(const g of [...data.hosted,...data.memberships])$('groups').append(button(g.title+(g.status?' · '+g.status:' · мой хост'),async()=>{group=g.id;after=0;await view();}));
 if(!data.hosted.length&&!data.memberships.length)$('groups').append(p('Пока нет групп'));
}
async function view(append=false){
 if(!group)return;
 state=await api('state',{group,after:append?after:0});$('groupPane').hidden=false;$('groupTitle').textContent=state.group.title;
 $('state').textContent=(state.hosted?'Хост на этом личном сервере':'Статус: '+state.status)+' · '+(state.group.archived?'архив':'seq '+state.cursor);
 const image=$('groupAvatar');image.hidden=!state.group.avatar; if(state.group.avatar&&/^data:image\/(png|jpeg);base64,/.test(state.group.avatar))image.src=state.group.avatar;else image.removeAttribute('src');
 $('editTitle').value=state.group.title;$('members').replaceChildren(...state.members.map(m=>p(m.name+(m.role==='admin'?' · администратор':''))));
 $('target').replaceChildren(option('','Выбери участника'),...state.members.filter(m=>m.id!==state.member).map(m=>option(m.id,m.name)));
 if(!append)$('events').replaceChildren();for(const e of state.events){const actor=state.members.find(m=>m.id===e.actor)?.name||'Участник';$('events').append(p('#'+e.seq+' · '+actor+' · '+(e.kind==='message'?e.body.text:e.kind)));}after=state.events.at(-1)?.seq??state.cursor;$('more').hidden=!state.more;
 $('pending').textContent=state.pending?.length?'Очередь: '+state.pending.map(e=>e.kind+' '+e.status+(e.error?' ('+e.error+')':'')).join(', '):'';
}
async function avatarOf(input,otherwise=null){const file=input.files[0];if(!file)return otherwise;if(file.size>8192||!['image/png','image/jpeg'].includes(file.type))throw Error('Аватар JPEG/PNG до 8 КиБ');return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Не удалось открыть аватар'));r.readAsDataURL(file);});}
const eventId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
let lastSend=null; // uncertain response: reuse the same content+client ID on explicit retry
async function action(kind,body={},target=null,clientId=eventId()){
 if(!group)throw Error('Выбери группу');const result=await api('event',{group,clientId,kind,body,target});say('Статус: '+(result.status||'сохранено'));await view();return result;
}
const on=(id,fn)=>$(id).onclick=()=>run(fn);
$(node).onchange=()=>run(async()=>{group=null;state=null;lastSend=null;$('groupPane').hidden=true;$('consent').checked=false;await list();});
on('refresh',async()=>{await list();if(group)await view();});
on('create',async()=>{const r=await api('create',{title:$('title').value,avatar:await avatarOf($('avatar')),consent:confirm('Хост видит открытый текст. Создать группу без сквозного шифрования?')});group=r.group.id;await list();await view();say('Создана группа. '+r.warning);});
on('invite',async()=>{if(!group)throw Error('Выбери группу');const r=await api('invite',{group,contact:$('contacts').value});$('inviteData').value=JSON.stringify(r.invite);say(r.warning+' Перейди к тестовому участнику и подтверди вступление.');});
on('accept',async()=>{if(!$('consent').checked)throw Error('Подтверди предупреждение');const invite=JSON.parse($('inviteData').value),r=await api('accept',{invite,consent:true});group=invite.group;$('consent').checked=false;say('Статус: '+r.status);await list();await view();});
on('refuse',async()=>{const r=await api('refuse',{invite:JSON.parse($('inviteData').value),consent:false});$('consent').checked=false;say('Статус: '+r.status);await list();});
on('sync',async()=>{if(!group)throw Error('Выбери группу');const r=await api('sync',{group});say('Статус: '+r.status+(r.more?' · есть продолжение':'') );await view();});
on('resume',async()=>{if(!group||!confirm('Повторить только после обновления хоста?'))return;const r=await api('resume',{group,confirm:true});say('Статус: '+r.status);await view();});
on('clear',async()=>{if(!group||!confirm('Очистка затронет только твоё локальное представление. Другие копии останутся.'))return;await api('clear',{group,confirm:true});await view();});
on('more',()=>view(true));
on('send',async()=>{const text=$('text').value;if(!text.trim())return;if(!lastSend||lastSend.group!==group||lastSend.text!==text)lastSend={group,text,id:eventId()};await action('message',{text},null,lastSend.id);lastSend=null;$('text').value='';});
on('update',async()=>action('update',{title:$('editTitle').value,avatar:await avatarOf($('editAvatar'),state.group.avatar)}));
on('transfer',()=>action('transfer',{},$('target').value));on('kick',async()=>{if(confirm('Отозвать доступ? Прошлые копии не удалятся.'))await action('kick',{},$('target').value);});
on('leave',async()=>{if(confirm('Выйти из группы?'))await action('leave');});on('archive',async()=>{if(confirm('Архивировать группу на хосте?'))await action('archive');});
void run(list);
