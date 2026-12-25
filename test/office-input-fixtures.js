// Synthetic OOXML and malformed ZIP fixtures only.
import {deflateRawSync,crc32} from 'node:zlib';
export function zipFixture(parts,{deflate=false}={}){
 const local=[],central=[];let offset=0,cd=0;
 for(const [name,value] of parts){
  const n=Buffer.from(name),raw=Buffer.from(value),packed=deflate?deflateRawSync(raw):raw,crc=crc32(raw),h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(deflate?8:0,8);h.writeUInt32LE(crc,14);h.writeUInt32LE(packed.length,18);h.writeUInt32LE(raw.length,22);h.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(deflate?8:0,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(h,n,packed);central.push(c,n);offset+=h.length+n.length+packed.length;cd+=c.length+n.length;
 }
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(parts.length,8);end.writeUInt16LE(parts.length,10);end.writeUInt32LE(cd,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,...central,end]);
}
const CT='http://schemas.openxmlformats.org/package/2006/content-types',PR='http://schemas.openxmlformats.org/package/2006/relationships',DR='http://schemas.openxmlformats.org/officeDocument/2006/relationships',W='http://schemas.openxmlformats.org/wordprocessingml/2006/main',X='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel=(id,type,target,mode='')=>'<Relationship Id="'+id+'" Type="'+DR+'/'+type+'" Target="'+target+'"'+(mode?' TargetMode="'+mode+'"':'')+'/>';
const rels=items=>'<Relationships xmlns="'+PR+'">'+items+'</Relationships>';
const ct=(path,type)=>'<Types xmlns="'+CT+'"><Override PartName="/'+path+'" ContentType="'+type+'"/></Types>';
export const wordParts=()=>[
 ['[Content_Types].xml',ct('word/document.xml','application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')],
 ['_rels/.rels',rels(rel('rId1','officeDocument','word/document.xml'))],
 ['docProps/core.xml','<ignored>PRIVATE_METADATA</ignored>'],
 ['word/document.xml','<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="'+W+'"><w:body><w:p><w:r><w:t>Тестовый &amp; текст</w:t></w:r><w:r><w:t> 123</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Таблица</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>']
];
export const sheetParts=()=>[
 ['[Content_Types].xml',ct('xl/workbook.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml')],
 ['_rels/.rels',rels(rel('rId1','officeDocument','xl/workbook.xml'))],
 ['xl/workbook.xml','<workbook xmlns="'+X+'" xmlns:r="'+DR+'"><sheets><sheet name="Смета" r:id="r1"/><sheet name="СЕКРЕТНЫЙ ЛИСТ" state="hidden" r:id="r2"/></sheets></workbook>'],
 ['xl/_rels/workbook.xml.rels',rels(rel('r1','worksheet','worksheets/sheet1.xml')+rel('r2','worksheet','worksheets/sheet2.xml'))],
 ['xl/sharedStrings.xml','<sst xmlns="'+X+'"><si><t>Видимая строка</t></si><si><t>HIDDEN_SHARED</t></si></sst>'],
 ['xl/worksheets/sheet1.xml','<worksheet xmlns="'+X+'"><cols><col min="4" max="4" hidden="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42.5</v></c><c r="C1"><f>PRIVATE_FORMULA()</f><v>987654321</v></c><c r="D1" t="s"><v>1</v></c></row><row r="2" hidden="1"><c r="A2" t="inlineStr"><is><t>HIDDEN_ROW</t></is></c></row></sheetData></worksheet>'],
 ['xl/worksheets/sheet2.xml','<worksheet xmlns="'+X+'"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>HIDDEN_SHEET</t></is></c></row></sheetData></worksheet>']
];
export function malformedOfficeFixtures(){
 const word=()=>wordParts();
 const external=word();external.push(['word/_rels/document.xml.rels',rels(rel('r2','hyperlink','https://example.invalid/x','External'))]);
 const dtd=word();dtd[3][1]='<!DOCTYPE x [<!ENTITY test SYSTEM "https://example.invalid">]>'+dtd[3][1];
 const macro=word();macro.push(['word/vbaProject.bin','fixture']);
 const encrypted=zipFixture(word());let off=encrypted.readUInt32LE(encrypted.length-6);encrypted.writeUInt16LE(1,6);encrypted.writeUInt16LE(1,off+8);
 const descriptor=zipFixture(word());off=descriptor.readUInt32LE(descriptor.length-6);descriptor.writeUInt16LE(8,6);descriptor.writeUInt16LE(8,off+8);
 const overlap=zipFixture(word());off=overlap.readUInt32LE(overlap.length-6);const next=off+46+overlap.readUInt16LE(off+28);overlap.writeUInt32LE(0,next+42);
 const extra=zipFixture(word());off=extra.readUInt32LE(extra.length-6);extra.writeUInt16LE(1,off+30);
 const inflateMismatch=zipFixture(word(),{deflate:true});off=inflateMismatch.readUInt32LE(inflateMismatch.length-6);inflateMismatch.writeUInt32LE(1,22);inflateMismatch.writeUInt32LE(1,off+24);
 const crc=zipFixture(word());off=crc.readUInt32LE(crc.length-6);crc.writeUInt32LE(1,14);crc.writeUInt32LE(1,off+16);
 return {external:zipFixture(external),dtd:zipFixture(dtd),macro:zipFixture(macro),encrypted,descriptor,overlap,extra,crc,inflateMismatch,duplicate:zipFixture([...word(),['WORD/document.xml','duplicate']]),traversal:zipFixture([['../word/document.xml','bad']]),compressionBomb:zipFixture([['word/document.xml','a'.repeat(100000)]],{deflate:true})};
}
