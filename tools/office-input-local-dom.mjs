// Optional local test-only DOM shape using Python stdlib ElementTree because
// Node has no DOMParser. Production does NOT use Python, subprocess or this
// adapter. Native browser smoke remains separate and required before rollout.
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import * as f from '../test/office-input-fixtures.js';
import * as m from '../public/office-artifacts.js';
const py=String.raw`import sys, json, xml.etree.ElementTree as E
def item(e):
 return {'tag':e.tag,'attrs':e.attrib,'text':''.join(e.itertext()),'children':[item(c) for c in e]}
print(json.dumps(item(E.fromstring(sys.stdin.read())),ensure_ascii=False))`;
function named(tag){const match=/^\{([^}]+)\}(.*)$/.exec(tag);return match?{namespaceURI:match[1],localName:match[2]}:{namespaceURI:null,localName:tag};}
function element(source){
 const name=named(source.tag),children=source.children.map(element);
 return {...name,children,textContent:source.text,getAttribute(key){return source.attrs[key]??null;},getAttributeNS(ns,key){return source.attrs['{'+ns+'}'+key]??null;},getElementsByTagNameNS(ns,local){
  const result=[];for(const c of children){if((ns==='*'||c.namespaceURI===ns)&&(local==='*'||c.localName===local))result.push(c);result.push(...c.getElementsByTagNameNS(ns,local));}return result;
 }};
}
globalThis.DOMParser=class {
 parseFromString(xml,mime){
  assert.equal(mime,'application/xml');const r=spawnSync('python3',['-c',py],{input:xml,encoding:'utf8',timeout:3000,maxBuffer:4*1024*1024});
  if(r.status!==0||r.error)return {doctype:null,documentElement:{},getElementsByTagNameNS:()=>[{}]};
  const root=element(JSON.parse(r.stdout));return {doctype:null,documentElement:root,getElementsByTagNameNS(ns,name){return [...((ns==='*'||root.namespaceURI===ns)&&root.localName===name?[root]:[]),...root.getElementsByTagNameNS(ns,name)];}};
 }
};
for(const deflate of [false,true]){
 const doc=await m.extractOfficeInput(f.zipFixture(f.wordParts(),{deflate}),m.OFFICE_INPUT_MIMES.docx);assert.match(doc,/Тестовый & текст 123/);assert.match(doc,/Таблица/);assert.ok(!doc.includes('PRIVATE_METADATA'));
 const sheet=await m.extractOfficeInput(f.zipFixture(f.sheetParts(),{deflate}),m.OFFICE_INPUT_MIMES.xlsx);assert.match(sheet,/A1: Видимая строка/);assert.match(sheet,/B1: 42.5/);assert.match(sheet,/\[formula omitted\]/);for(const s of ['PRIVATE_FORMULA','987654321','HIDDEN_','СЕКРЕТНЫЙ ЛИСТ','D1:'])assert.ok(!sheet.includes(s));
}
for(const [name,bytes] of Object.entries(f.malformedOfficeFixtures()))await assert.rejects(m.extractOfficeInput(bytes,m.OFFICE_INPUT_MIMES.docx),undefined,name);
await assert.rejects(m.extractOfficeInput(f.zipFixture(f.wordParts()),m.OFFICE_INPUT_MIMES.docx,{textMax:20}));
await assert.rejects(m.extractOfficeInput(f.zipFixture(f.wordParts()),'application/pdf'));
for(const x of [m.buildOfficeArtifact(JSON.stringify({v:1,type:'docx',title:'Title',paragraphs:['synthetic word']}),{ownerRequested:true}),m.buildOfficeArtifact(JSON.stringify({v:1,type:'xlsx',sheet:'Sheet',rows:[['synthetic sheet',2]]}),{ownerRequested:true})]){
 assert.match(await m.extractOfficeInput(x.bytes,x.mime),/synthetic/);
}
// Actual parser regressions: ranges have cached cells with no formula node.
for(const type of ['array','dataTable','shared','unknown'])for(const hiddenAnchor of [false,true]){
 const parts=f.sheetParts(),ws=parts.find(x=>x[0]==='xl/worksheets/sheet1.xml');
 ws[1]=ws[1].replace('<f>PRIVATE_FORMULA()</f>',`<f t="${type}" ref="C1:C2">PRIVATE_FORMULA()</f>`).replace('<row r="2" hidden="1">','<row r="2"><c r="C2"><v>12345678912345</v></c>');
 if(hiddenAnchor)ws[1]=ws[1].replace('<row r="1">','<row r="1" hidden="1">');
 await assert.rejects(m.extractOfficeInput(f.zipFixture(parts),m.OFFICE_INPUT_MIMES.xlsx),undefined,`${type} range hidden anchor ${hiddenAnchor}`);
}
{
 const parts=f.sheetParts(),ws=parts.find(x=>x[0]==='xl/worksheets/sheet1.xml');
 ws[1]=ws[1].replace('<c r="C1"><f>PRIVATE_FORMULA()</f><v>987654321</v></c>','<c r="C1" t="str"><v>ORPHAN_FORMULA_CACHE</v></c>');
 await assert.rejects(m.extractOfficeInput(f.zipFixture(parts),m.OFFICE_INPUT_MIMES.xlsx));
}
{
 const parts=f.sheetParts(),ws=parts.find(x=>x[0]==='xl/worksheets/sheet1.xml');
 ws[1]=ws[1].replace('hidden="1"','width="0"').replace('<row r="2" hidden="1">','<row r="2" ht="0">');
 const text=await m.extractOfficeInput(f.zipFixture(parts),m.OFFICE_INPUT_MIMES.xlsx);assert.ok(!text.includes('HIDDEN_'));
}
{
 const file=m.buildOfficeArtifact(JSON.stringify({v:1,type:'xlsx',sheet:'_x0041_',rows:[['_x0041_','a\rb','😃']]}),{ownerRequested:true});
 const text=await m.extractOfficeInput(file.bytes,file.mime);assert.match(text,/Sheet: _x0041_/);assert.match(text,/A1: _x0041_/);assert.match(text,/B1: a\nb/);assert.match(text,/C1: 😃/);assert.ok(!text.includes('_x005F_'));
}
// Unused metadata must not bypass byte/CRC or passive XML checks.
{
 const parts=f.wordParts();parts[2][1]='<!DOCTYPE x [<!ENTITY test SYSTEM "https://example.invalid">]><ignored/>';
 await assert.rejects(m.extractOfficeInput(f.zipFixture(parts),m.OFFICE_INPUT_MIMES.docx));
 const raw=f.zipFixture(f.wordParts());const entries=m.inspectOfficeInputZip(raw);raw[entries.get('docProps/core.xml').start]^=1;
 await assert.rejects(m.extractOfficeInput(raw,m.OFFICE_INPUT_MIMES.docx));
}
console.log('Formula range, hidden anchor, orphan formula cache, zero-size row/col and Excel escape regressions passed.');
console.log('Office input local DOM-shape smoke passed: stored/deflated DOCX/XLSX, hidden/formulas omitted, rejected malformed archive/DTD/external/CRC/decompression mismatch/oversize; round trip generated Office types. Not native browser DOM.');
