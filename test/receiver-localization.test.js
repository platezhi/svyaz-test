import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {translateUi,translateServerError} from '../public/i18n.js';
test('receiver interface errors and controls have EN and RU text, and only input labels are translated',()=>{
 for(const [ru,en] of [['API-приёмник','API receiver'],['Ключ подписи источника','Source signing key'],['Отозвать источник','Revoke source'],['Некорректный запрос приёмника','Invalid receiver request'],['Лимит событий приёмника','Receiver event limit reached']]){
  assert.equal(translateUi('en',ru),en);assert.equal(translateUi('ru',ru),ru);
 }
 assert.equal(translateServerError('en','Источник или подпись не подтверждены'),'Source or signature not verified');
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 assert.match(app,/node\('p',event\.body,'receiver-event-body'\)/);
 assert.match(app,/node\('strong',event\.title\|\|receiverKindLabel\(event\.kind\)\)/);
 assert.match(app,/map\(s=>\[receiverFilterId\(s\.id\),s\.name\]\)/);
 assert.match(app,/field\.value=data\.secret/);
 // Receiver mutations are explicit; changing language cannot cancel a still-pending owner action.
 assert.match(app,/typeof receiverMutationBusy!=='undefined'&&receiverMutationBusy\)\{toast\(uiText\('Сначала заверши действие с источником API\.'\)\);return;/);
});
