import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {UI_ICON_SPECS} from '../public/ui-assets.js';
const css=readFileSync(new URL('../public/style.css',import.meta.url),'utf8');
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
test('ordinary and enabled group idle composer compact only the right pair with full hit targets and matching catalog glyph size',()=>{
 assert.match(css,/#composer:not\(\.recording\),#modal\.detail-sheet \.group-chat-compose\.group-record-enabled\{column-gap:2px\}/);
 assert.match(css,/#modal \.group-record-button\{grid-area:2\/2;width:44px;height:44px;min-width:44px;min-height:44px;display:grid;place-items:center;align-self:center;justify-self:center;line-height:1;margin:0/);
 assert.match(css,/#modal \.group-record-button svg\{display:block;flex:none;width:20px;height:20px;stroke-width:2;filter:none;opacity:1\}/);
 assert.match(css,/#modal \.group-record-button svg>g\[filter\]\{filter:none\}/);
 assert.match(css,/#composer:not\(\.recording\)>#attach-media\{grid-area:2\/1\}/);
 assert.match(css,/#modal \.group-record-button\{[^}]*background-clip:content-box!important;border:0;padding:4px;touch-action:none/);
 assert.match(css,/@media\(forced-colors:active\)\{#modal \.group-record-button\{background:ButtonFace!important;color:ButtonText!important;border:1px solid ButtonText;padding:0;background-clip:border-box!important\}\}/);
 assert.match(app,/createUiGlyph\('record\.'\+mode,19\)/);
 assert.equal(UI_ICON_SPECS['record.audio'].attrs.viewBox,'0 0 24 24');
 assert.equal(UI_ICON_SPECS['record.video'].attrs.viewBox,'0 0 24 24');
});
