import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL('../public/'+p,import.meta.url)),src=read('brand-logo-v2.svg').toString();
test('approved source is byte-exact; compact crop and mask keep the original cloud and bolt geometry',()=>{
 assert.equal(createHash('sha256').update(src).digest('hex'),'abd7d194ef9ccdd760ed26e87013f3b864154af717076ddfc5564b03e8555b9d');
 const paths=x=>[...x.matchAll(/<path\b[^>]+>/g)].map(m=>m[0]);
 for(const p of ['brand-mark-v2.svg','brand-mask-v2.svg']){
  const d=read(p).toString();assert.deepEqual(paths(d),paths(src));
  assert.doesNotMatch(d,/<text\b|<script\b|<image\b|<foreignObject\b|\bhref=/i);
 }
 assert.match(read('brand-mark-v2.svg').toString(),/viewBox="245 30 870 870"/);
 assert.match(read('brand-mask-v2.svg').toString(),/translate\(-48 165\)/);
});
test('PWA identity unchanged; separate regular and safe-zone maskable PNG assets are valid and versioned',()=>{
 const m=JSON.parse(read('manifest.webmanifest'));
 assert.equal(m.id,'/');assert.equal(m.start_url,'/');assert.equal(m.scope,'/');assert.equal(m.short_name,'Связь');
 assert.deepEqual(m.icons.map(i=>i.purpose),['any','any','maskable']);
 for(const i of m.icons){
  const p=read(i.src.slice(1).split('?')[0]),n=Number(i.sizes.split('x')[0]);
  assert.equal(p.subarray(1,4).toString(),'PNG');assert.equal(p.readUInt32BE(16),n);assert.equal(p.readUInt32BE(20),n);assert.match(i.src,/\?v=brand2$/);
 }
 const html=read('index.html').toString(),css=read('style.css').toString();
 assert.match(html,/<link rel="manifest" href="\/manifest.webmanifest\?v=brand2"/);
 assert.match(css,/#profile-logo\.brand-cloud~\.profile-label \.brand-title-mark\{display:none\}/);
 assert.match(css,/#login \.login-card>h1\{position:absolute;width:1px;height:1px/);
});
