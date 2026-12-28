import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {translateUi} from '../public/i18n.js';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),css=readFileSync(new URL('../public/style.css',import.meta.url),'utf8');
const source=app.slice(app.indexOf('const capabilityDescriptionVersion='),app.indexOf('function showSettings(){'));
function element(tag,text='',className=''){return {tag,textContent:text??'',className,children:[],append(...items){this.children.push(...items)}};}
const walk=n=>[n,...n.children.flatMap(walk)];
test('main settings action links directly to actual read-only capability page, RU and EN, four sections and truthful statuses',()=>{
 for(const lang of ['ru','en']){
  let view,requests=0;
  const ctx=vm.createContext({node:element,uiText:s=>translateUi(lang,s),modal:(title,...content)=>{view={title,content}},api:()=>{requests++;throw Error('Not allowed');}});
  vm.runInContext(source+'\nglobalThis.open=showCapabilities;',ctx);
  ctx.open();assert.equal(view.title,lang==='ru'?'Возможности':'Capabilities');const nodes=view.content.flatMap(walk),rows=nodes.filter(e=>e.className==='capability-row');assert.equal(rows.length,16);assert.equal(nodes.filter(e=>e.className==='capabilities-section').length,4);
  const upcoming=rows.filter(r=>r.children[0].children[1].className.includes('planned'));assert.equal(upcoming.length,4);
  assert.match(upcoming.map(r=>walk(r).map(n=>n.textContent).join(' ')).join(' '),/Matrix 2\.0/);assert.match(upcoming.map(r=>walk(r).map(n=>n.textContent).join(' ')).join(' '),/WebRTC/);
  assert.ok(nodes.some(x=>x.className==='capabilities-version'&&x.textContent.endsWith('1.9.196')));
  if(lang==='en')assert.ok(nodes.every(n=>!/[А-Яа-яЁё]/.test(n.textContent)),nodes.filter(n=>/[А-Яа-яЁё]/.test(n.textContent)).map(n=>n.textContent).join(';'));
  assert.equal(requests,0);
 }
 const settings=app.slice(app.indexOf('function showSettings(){'),app.indexOf('void startSettingsClay();'));
 assert.match(settings,/settingsRow\(uiText\('Возможности'\),'info','blue',showCapabilities\)/);
 assert.match(css,/#modal\.detail-sheet #modal-body:has\(>\.capabilities-page\)\{grid-auto-rows:max-content\}/);
});


test('screen sharing and video conference are real localized read-only status sheets, not permission or call entrypoints',()=>{
 for(const lang of ['ru','en']){
  let view,actions=0;
  const fail=()=>{actions++;throw Error('Unexpected action')};
  const ctx=vm.createContext({node:element,uiText:s=>translateUi(lang,s),modal:(title,...content)=>{view={title,content}},api:fail,fetch:fail,navigator:{mediaDevices:{getDisplayMedia:fail,getUserMedia:fail}},RTCPeerConnection:fail,window:{open:fail}});
  vm.runInContext(source+'\nglobalThis.openFeature=showDevelopmentFeature;',ctx);
  for(const [kind,ru,en] of [['screen','Поделиться экраном','Share screen'],['conference','Видеоконференция','Video conference']]){
   ctx.openFeature(kind);assert.equal(view.title,lang==='ru'?ru:en);
   const nodes=view.content.flatMap(walk);assert.ok(nodes.some(n=>n.className==='capability-status capability-planned'&&n.textContent===translateUi(lang,'В разработке')));
   assert.ok(nodes.some(n=>n.textContent===translateUi(lang,'Функция находится в разработке и тестировании. Запуск пока недоступен.')));
   assert.ok(nodes.every(n=>!['button','input','form','a'].includes(n.tag)));if(lang==='en')assert.ok(nodes.every(n=>!/[А-Яа-яЁё]/.test(n.textContent)));
  }
  assert.equal(actions,0);
 }
 const settings=app.slice(app.indexOf('function showSettings(){'),app.indexOf('void startSettingsClay();'));
 assert.match(settings,/settingsRow\(uiText\('Поделиться экраном'\),'screen-share','sky',\(\)=>showDevelopmentFeature\('screen'\),uiText\('В разработке'\)\)/);
 assert.match(settings,/settingsRow\(uiText\('Видеоконференция'\),'conference','purple',\(\)=>showDevelopmentFeature\('conference'\),uiText\('В разработке'\)\)/);
});
