// Optional local Office artifact builder. No DOM, network, storage or upload.
// Only the owner UI may opt in after an explicit request: the JSON cannot opt in.
export const officeArtifactLimits=Object.freeze({jsonBytes:256*1024,outputBytes:2*1024*1024,paragraphs:256,rows:256,columns:32,cells:4096,textUnits:4096,titleUnits:120});
const LIMIT=officeArtifactLimits;
const utf8=new TextEncoder();
const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL_PACKAGE='http://schemas.openxmlformats.org/package/2006/relationships';
const REL_OFFICE='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPES='http://schemas.openxmlformats.org/package/2006/content-types';
const WORD='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const SHEET='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const MIME=Object.freeze({docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
const FILE_NAMES=Object.freeze({docx:'Документ.docx',xlsx:'Таблица.xlsx'});

function invalid(){throw Error('Некорректные или слишком большие данные документа.');}
function exactKeys(x,keys){
 if(!x||typeof x!=='object'||Array.isArray(x))return false;
 const actual=Object.keys(x);
 return actual.length===keys.length&&keys.every(key=>Object.hasOwn(x,key));
}
// XML 1.0 prohibits non-whitespace C0 controls, lone UTF-16 surrogates,
// U+FFFE/U+FFFF. Reject unsupported text rather than silently corrupting it.
function validXmlText(text,max){
 if(typeof text!=='string'||text.length>max)return false;
 for(const char of text){
  const cp=char.codePointAt(0);
  if(!(cp===9||cp===10||cp===13||cp>=0x20&&cp<=0xD7FF||cp>=0xE000&&cp<=0xFFFD||cp>=0x10000&&cp<=0x10FFFF))return false;
 }
 return true;
}
function xml(text){return text.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));}
function xlsxText(text){
 // Excel interprets literal strings resembling _xNNNN_ as escaped code units.
 // Escape the leading underscore first, then encode CR so XML normalization
 // doesn't change cell text; no string can become a formula.
 return xml(text.replace(/_(?=x[0-9a-f]{4}_)/gi,'_x005F_').replace(/\r/g,'_x000D_'));
}
function acceptableCell(cell){
 // Excel numeric cells have about 15 significant decimal digits. Require
 // numbers with <=15 significant digits, and safe exponent/magnitude;
 // high precision identifiers/date strings should be encoded as strings.
 if(typeof cell==='number'){
  if(!Number.isFinite(cell)||Math.abs(cell)>1e15)return false;
  if(cell!==0&&Math.abs(cell)<1e-15)return false;
  return Number(cell.toPrecision(15))===cell;
 }
 return cell===null||typeof cell==='boolean'||validXmlText(cell,LIMIT.textUnits);
}

export function parseOfficeArtifact(raw,expectedType){
 if(typeof raw!=='string'||raw.length>LIMIT.jsonBytes||utf8.encode(raw).length>LIMIT.jsonBytes)invalid();
 let data;
 try{data=JSON.parse(raw);}catch{invalid();}
 if(data?.v!==1||(expectedType!==undefined&&data.type!==expectedType))invalid();
 if(data.type==='docx'){
  if(!exactKeys(data,['v','type','title','paragraphs'])||!validXmlText(data.title,LIMIT.titleUnits)||!Array.isArray(data.paragraphs)||data.paragraphs.length>LIMIT.paragraphs||(!data.title.trim()&&!data.paragraphs.some(p=>typeof p==='string'&&p.trim()))||!data.paragraphs.every(p=>validXmlText(p,LIMIT.textUnits)))invalid();
  return data;
 }
 if(data.type==='xlsx'){
  if(!exactKeys(data,['v','type','sheet','rows'])||!validXmlText(data.sheet,31)||!data.sheet.trim()||/[:\\/\?\*\[\]\x00-\x1F]|^'|'$/.test(data.sheet)||data.sheet.toLowerCase()==='history'||!Array.isArray(data.rows)||data.rows.length<1||data.rows.length>LIMIT.rows)invalid();
  const cols=Array.isArray(data.rows[0])?data.rows[0].length:0;
  if(cols<1||cols>LIMIT.columns||data.rows.length*cols>LIMIT.cells||!data.rows.every(r=>Array.isArray(r)&&r.length===cols&&r.every(acceptableCell)))invalid();
  return data;
 }
 invalid();
}
function xmlFile(body){return XML+body;}
function contentTypes(overrides){return xmlFile('<Types xmlns="'+TYPES+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+overrides.map(([part,type])=>'<Override PartName="/'+part+'" ContentType="'+type+'"/>').join('')+'</Types>');}
function rootRels(target){return xmlFile('<Relationships xmlns="'+REL_PACKAGE+'"><Relationship Id="rId1" Type="'+REL_OFFICE+'/officeDocument" Target="'+target+'"/></Relationships>');}

function wordParagraph(text,title=false){
 // Preserve newlines and tabs as proper Word runs rather than raw text XML.
 const runProps=title?'<w:rPr><w:b/><w:sz w:val="32"/></w:rPr>':'';
 const segments=text.replace(/\r\n?/g,'\n').split(/([\n\t])/u);
 const runs=segments.map(part=>part==='\n'?'<w:br/>':part==='\t'?'<w:tab/>':'<w:t xml:space="preserve">'+xml(part)+'</w:t>').join('');
 return '<w:p><w:pPr><w:spacing w:after="'+(title?'240':'120')+'"/></w:pPr><w:r>'+runProps+runs+'</w:r></w:p>';
}
function wordFiles(data){
 const paragraphs=(data.title?wordParagraph(data.title,true):'')+data.paragraphs.map(p=>wordParagraph(p)).join('');
 return [
  ['[Content_Types].xml',contentTypes([['word/document.xml','application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml']])],
  ['_rels/.rels',rootRels('word/document.xml')],
  ['word/document.xml',xmlFile('<w:document xmlns:w="'+WORD+'"><w:body>'+paragraphs+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>')]
 ];
}
function colName(index){let letters='';for(let n=index+1;n;n=Math.floor((n-1)/26))letters=String.fromCharCode(65+(n-1)%26)+letters;return letters;}
function sheetCell(value,r){
 if(value===null)return '<c r="'+r+'"/>';
 if(typeof value==='string')return '<c r="'+r+'" t="inlineStr" s="1"><is><t xml:space="preserve">'+xlsxText(value)+'</t></is></c>';
 if(typeof value==='boolean')return '<c r="'+r+'" t="b"><v>'+(value?'1':'0')+'</v></c>';
 return '<c r="'+r+'" t="n"><v>'+String(value)+'</v></c>';
}
function sheetFiles(data){
 const dimension='A1:'+colName(data.rows[0].length-1)+data.rows.length;
 // Basic bounded column widths/wrap make files usable directly on opening.
 const widths=Array.from({length:data.rows[0].length},(_,i)=>{
  const longest=Math.max(0,...data.rows.map(row=>Math.max(0,...String(row[i]??'').split(/\r\n?|\n/).map(line=>Array.from(line).length))));
  return Math.max(10,Math.min(48,longest+3));
 });
 const columns='<cols>'+widths.map((width,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+width+'" customWidth="1"/>').join('')+'</cols>';
 const rows=data.rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,j)=>sheetCell(value,colName(j)+(i+1))).join('')+'</row>').join('');
 const styles=xmlFile('<styleSheet xmlns="'+SHEET+'"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
 return [
  ['[Content_Types].xml',contentTypes([['xl/workbook.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],['xl/worksheets/sheet1.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'],['xl/styles.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml']])],
  ['_rels/.rels',rootRels('xl/workbook.xml')],
  ['xl/workbook.xml',xmlFile('<workbook xmlns="'+SHEET+'" xmlns:r="'+REL_OFFICE+'"><sheets><sheet name="'+xlsxText(data.sheet)+'" sheetId="1" r:id="rId1"/></sheets></workbook>')],
  ['xl/_rels/workbook.xml.rels',xmlFile('<Relationships xmlns="'+REL_PACKAGE+'"><Relationship Id="rId1" Type="'+REL_OFFICE+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+REL_OFFICE+'/styles" Target="styles.xml"/></Relationships>')],
  ['xl/styles.xml',styles],
  ['xl/worksheets/sheet1.xml',xmlFile('<worksheet xmlns="'+SHEET+'"><dimension ref="'+dimension+'"/>'+columns+'<sheetData>'+rows+'</sheetData></worksheet>')]
 ];
}

// Deterministic, ZIP STORED (no compression or dependency), ASCII fixed part
// names, CRC32, no extra fields, no user-controlled ZIP paths or timestamps.
// All sizes are bounded well below ZIP32/normal media limits.
const crcTable=Uint32Array.from({length:256},(_,i)=>{let crc=i;for(let j=0;j<8;j++)crc=(crc&1)?(0xEDB88320^(crc>>>1)):(crc>>>1);return crc>>>0;});
function crc32(bytes){let crc=0xFFFFFFFF;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);return (crc^0xFFFFFFFF)>>>0;}
function zipStored(parts){
 let size=22,localSize=0,centralSize=0;
 const entries=parts.map(([name,content])=>{
  const n=utf8.encode(name),data=utf8.encode(content),crc=crc32(data),offset=localSize;
  localSize+=30+n.length+data.length;centralSize+=46+n.length;size=22+localSize+centralSize;
  if(size>LIMIT.outputBytes)invalid();
  return {n,data,crc,offset};
 });
 const bytes=new Uint8Array(size),v=new DataView(bytes.buffer);
 const u16=(i,n)=>v.setUint16(i,n,true),u32=(i,n)=>v.setUint32(i,n,true);
 let p=0;
 for(const e of entries){
  u32(p,0x04034B50);u16(p+4,20);u16(p+12,33);u32(p+14,e.crc);
  u32(p+18,e.data.length);u32(p+22,e.data.length);u16(p+26,e.n.length);
  bytes.set(e.n,p+30);bytes.set(e.data,p+30+e.n.length);p+=30+e.n.length+e.data.length;
 }
 for(const e of entries){
  u32(p,0x02014B50);u16(p+4,20);u16(p+6,20);u16(p+14,33);u32(p+16,e.crc);
  u32(p+20,e.data.length);u32(p+24,e.data.length);u16(p+28,e.n.length);u32(p+42,e.offset);
  bytes.set(e.n,p+46);p+=46+e.n.length;
 }
 u32(p,0x06054B50);u16(p+8,entries.length);u16(p+10,entries.length);u32(p+12,centralSize);u32(p+16,localSize);
 return bytes;
}

// This flag is a caller contract, not an authorization boundary. Only the
// owner-controlled UI should invoke after explicit review, never directly from
// model output, history, incoming/federated content or generated tool calls.
export function buildOfficeArtifact(raw,{ownerRequested=false}={}){
 if(ownerRequested!==true)throw Error('Подтверди создание файла.');
 const data=parseOfficeArtifact(raw),bytes=zipStored(data.type==='docx'?wordFiles(data):sheetFiles(data));
 const summary=data.type==='docx'?{type:'docx',paragraphs:data.paragraphs.length}:{type:'xlsx',rows:data.rows.length,columns:data.rows[0].length};
 return {name:FILE_NAMES[data.type],mime:MIME[data.type],bytes,summary};
}

// Opt-in local extraction; OOXML is never rendered, executed, or uploaded.
export const OFFICE_INPUT_MIMES=Object.freeze({docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
export const OFFICE_INPUT_MAX=1024*1024;
const IN_ENTRY=512*1024,IN_TOTAL=4*1024*1024,IN_COUNT=96,IN_RATIO=100;
const inEnc=new TextEncoder(),inDec=new TextDecoder('utf-8',{fatal:true});
function inCheck(ok){if(!ok)throw Error('Unsupported or unsafe Office file');}
function inCrc(data){let c=0xffffffff;for(const b of data){c^=b;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}return(c^0xffffffff)>>>0;}
function inName(bytes){const n=inDec.decode(bytes);inCheck(n.length>0&&n.length<=160&&/^[A-Za-z0-9_./\[\]-]+$/.test(n)&&!n.startsWith('/')&&!n.endsWith('/')&&n.split('/').every(p=>p&&p!=='.'&&p!=='..'));return n;}
export function inspectOfficeInputZip(raw){
 inCheck(raw instanceof Uint8Array&&raw.length>=22&&raw.length<=OFFICE_INPUT_MAX);
 const v=new DataView(raw.buffer,raw.byteOffset,raw.byteLength),u16=x=>v.getUint16(x,true),u32=x=>v.getUint32(x,true),e=raw.length-22;
 // Strict bounded single-disk subset; no descriptors, encryption, Zip64,
 // ZIP comments, extra fields, ambiguous names, overlaps, or trailing data.
 inCheck(u32(e)===0x06054b50&&u16(e+4)===0&&u16(e+6)===0&&u16(e+20)===0);
 const count=u16(e+10),dir=u32(e+16),dirLen=u32(e+12);inCheck(count>0&&count<=IN_COUNT&&u16(e+8)===count&&dir+dirLen===e&&dir>0);
 let pos=dir,total=0;const entries=new Map(),lower=new Set(),spans=[];
 for(let i=0;i<count;i++){
  inCheck(pos+46<=e&&u32(pos)===0x02014b50);
  const flags=u16(pos+8),method=u16(pos+10),crc=u32(pos+16),packed=u32(pos+20),size=u32(pos+24),nl=u16(pos+28),local=u32(pos+42);
  inCheck((flags===0||flags===0x800)&&(method===0||method===8)&&u16(pos+30)===0&&u16(pos+32)===0&&u16(pos+34)===0&&nl>0&&pos+46+nl<=e&&size<=IN_ENTRY&&(method!==0||packed===size)&&size<=Math.max(1024,packed*IN_RATIO));
  total+=size;inCheck(total<=IN_TOTAL);
  const name=inName(raw.subarray(pos+46,pos+46+nl));inCheck(!lower.has(name.toLowerCase()));lower.add(name.toLowerCase());
  inCheck(local+30+nl<=dir&&u32(local)===0x04034b50&&u16(local+6)===flags&&u16(local+8)===method&&u32(local+14)===crc&&u32(local+18)===packed&&u32(local+22)===size&&u16(local+26)===nl&&u16(local+28)===0);
  const start=local+30+nl,end=start+packed;inCheck(end<=dir&&inName(raw.subarray(local+30,start))===name);
  entries.set(name,{method,crc,packed,size,start,end});spans.push([local,end]);pos+=46+nl;
 }
 inCheck(pos===e);spans.sort((a,b)=>a[0]-b[0]);let end=0;for(const [start,next] of spans){inCheck(start===end&&next>start);end=next;}inCheck(end===dir);return entries;
}
async function inEntry(raw,e){
 inCheck(!!e);let result;
 if(e.method===0)result=raw.subarray(e.start,e.end);
 else{
  inCheck(typeof DecompressionStream==='function');const reader=new Blob([raw.subarray(e.start,e.end)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  result=new Uint8Array(e.size);let offset=0;try{while(true){const {done,value}=await reader.read();if(done)break;if(value.length>result.length-offset){await reader.cancel();inCheck(false);}result.set(value,offset);offset+=value.length;}inCheck(offset===e.size);}finally{reader.releaseLock();}
 }
 inCheck(result.length===e.size&&inCrc(result)===e.crc);return result;
}
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main',X='http://schemas.openxmlformats.org/spreadsheetml/2006/main',CT='http://schemas.openxmlformats.org/package/2006/content-types',PR='http://schemas.openxmlformats.org/package/2006/relationships',DR='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const kids=(e,ns,name)=>Array.from(e.children||[]).filter(x=>x.namespaceURI===ns&&(!name||x.localName===name)),allIn=(e,ns,name)=>Array.from(e.getElementsByTagNameNS(ns,name));
function inRoot(e,ns,name){inCheck(e.namespaceURI===ns&&e.localName===name);return e;}
function inXmlSource(bytes){
 const xml=inDec.decode(bytes);
 // Refuse active XML syntax even in ignored metadata/hidden worksheets.
 inCheck(!xml.includes('<!')&&!xml.replace(/^\uFEFF?\s*<\?xml\s+[^?]*\?>/,'').includes('<?'));return xml;
}
function inXml(xml){
 inCheck(typeof DOMParser==='function');const d=new DOMParser().parseFromString(xml,'application/xml');inCheck(d.documentElement&&d.getElementsByTagNameNS('*','parsererror').length===0&&!d.doctype);
 const stack=[[d.documentElement,1]];let count=0;while(stack.length){const [el,depth]=stack.pop();inCheck(++count<=20000&&depth<=64);for(const ch of el.children)stack.push([ch,depth+1]);}return d.documentElement;
}
function inRels(doc){
 inRoot(doc,PR,'Relationships');const map=new Map();for(const rel of kids(doc,PR,'Relationship')){
  const id=rel.getAttribute('Id'),type=rel.getAttribute('Type'),target=rel.getAttribute('Target'),mode=rel.getAttribute('TargetMode');
  inCheck(id&&/^[A-Za-z0-9_.-]{1,100}$/.test(id)&&!map.has(id)&&type&&target&&(!mode||mode==='Internal')&&!/[:\\?#%]/.test(target)&&!/(?:^|\/)\.\.(?:\/|$)/.test(target)&&!/(?:vba|oleObject|externalLink|activeX|attachedTemplate)/i.test(type));map.set(id,{type,target});
 }return map;
}
function inOutput(max){let bytes=0;const parts=[];return {line(t){t=String(t).replace(/\r\n?/g,'\n');inCheck(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(t)&&!t.includes('SVYAZ_E2EE1:'));bytes+=inEnc.encode(t+'\n').length;inCheck(bytes<=max);parts.push(t);},finish(){inCheck(parts.length>1);return parts.join('\n');}};}
function inWord(doc,styles,out){
 inRoot(doc,W,'document');for(const root of [doc,styles].filter(Boolean))for(const tag of ['vanish','webHidden','specVanish','del','ins','moveFrom','moveTo','instrText','fldSimple','fldChar','altChunk','object','pict','drawing','txbxContent','subDoc','sdt'])inCheck(!allIn(root,W,tag).length);
 const body=kids(doc,W,'body');inCheck(body.length===1);out.line('DOCX: main text only; layout, metadata, headers, footnotes and comments omitted.');
 let n=0,visitedText=0;function para(el){inCheck(++n<=2000);let text='';const runs=[];for(const c of kids(el,W)){if(c.localName==='r')runs.push(c);else if(c.localName==='hyperlink')runs.push(...kids(c,W,'r'));}
  for(const run of runs)for(const t of kids(run,W)){if(t.localName==='t'){visitedText++;text+=t.textContent;}else if(t.localName==='tab')text+='\t';else if(t.localName==='br'||t.localName==='cr')text+='\n';}if(text.trim())out.line(text);}
 function walk(el){for(const c of kids(el,W)){if(c.localName==='p')para(c);else if(['tbl','tr','tc'].includes(c.localName))walk(c);}}walk(body[0]);inCheck(n>0&&visitedText===allIn(body[0],W,'t').length);
}
// ST_Xstring escape decoding is non-recursive: _x005F_x0041_ is literal
// _x0041_, not A. Validate decoded Unicode (including paired surrogates).
function inExcelText(s){const value=s.replace(/_x([0-9A-Fa-f]{4})_/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)));inCheck(validXmlText(value,IN_ENTRY));return value;}
function inString(el){let s='';for(const c of kids(el,X)){if(c.localName==='t')s+=inExcelText(c.textContent);else if(c.localName==='r')for(const t of kids(c,X,'t'))s+=inExcelText(t.textContent);}return s;}
// Array, data-table and shared formula ranges may have cached results in cells
// with no <f> child. Even a hidden anchor can leak a visible dependent cell.
// This bounded subset refuses all range/unknown formulas rather than guessing.
function inFormulaSafety(root){for(const f of allIn(root,X,'f')){const type=f.getAttribute('t');inCheck((type===null||type==='normal')&&f.getAttribute('ref')===null&&f.getAttribute('si')===null);}}
function inCell(ref){const m=/^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(ref||'');inCheck(m);let col=0;for(const c of m[1])col=col*26+c.charCodeAt(0)-64;const row=Number(m[2]);inCheck(col<=16384&&row<=1048576);return {col,row};}
const inTrue=(e,name)=>{const v=e.getAttribute(name);inCheck(v===null||['0','false','1','true'].includes(v));return v==='1'||v==='true';};
async function inWorkbook(doc,rels,get,out,shared){
 inRoot(doc,X,'workbook');const container=kids(doc,X,'sheets');inCheck(container.length===1);const sheets=kids(container[0],X,'sheet');inCheck(sheets.length>0&&sheets.length<=12);
 const strings=shared?allIn(inRoot(shared,X,'sst'),X,'si').map(inString):[];inCheck(strings.length<=4000);
 out.line('XLSX: raw visible-cell values; formulas/cached results, hidden sheets/rows/columns, metadata and formatting omitted.');
 let n=0,visible=0;const used=new Set();
 for(const sh of sheets){
  const state=sh.getAttribute('state')||'visible';inCheck(['visible','hidden','veryHidden'].includes(state));if(state!=='visible')continue;
  visible++;const rawName=sh.getAttribute('name'),name=rawName===null?'':inExcelText(rawName),rel=rels.get(sh.getAttributeNS(DR,'id'));inCheck(name&&name.length<=31&&rel&&rel.type===DR+'/worksheet');
  const path=rel.target.startsWith('/')?rel.target.slice(1):'xl/'+rel.target;inCheck(/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path)&&!used.has(path));used.add(path);
  const root=inRoot(await get(path),X,'worksheet');inFormulaSafety(root);for(const format of kids(root,X,'sheetFormatPr'))inCheck(!inTrue(format,'zeroHeight'));out.line('Sheet: '+name);
  const hidden=[];for(const cols of kids(root,X,'cols'))for(const c of kids(cols,X,'col')){const lo=Number(c.getAttribute('min')),hi=Number(c.getAttribute('max'));inCheck(Number.isInteger(lo)&&Number.isInteger(hi)&&lo>=1&&hi>=lo&&hi<=16384);if(inTrue(c,'hidden')||c.getAttribute('width')!==null&&Number(c.getAttribute('width'))===0)hidden.push([lo,hi]);}
  const bodies=kids(root,X,'sheetData');inCheck(bodies.length===1);const seen=new Set(),seenRows=new Set();
  for(const row of kids(bodies[0],X,'row')){
   const idx=Number(row.getAttribute('r'));inCheck(Number.isSafeInteger(idx)&&idx>0&&idx<=1048576&&!seenRows.has(idx));seenRows.add(idx);
   if(inTrue(row,'hidden')||row.getAttribute('ht')!==null&&Number(row.getAttribute('ht'))===0)continue;
   for(const cell of kids(row,X,'c')){
    inCheck(++n<=2000);const ref=cell.getAttribute('r'),pos=inCell(ref);inCheck(pos.row===idx&&!seen.has(ref));seen.add(ref);if(hidden.some(([lo,hi])=>pos.col>=lo&&pos.col<=hi))continue;
    if(kids(cell,X,'f').length){out.line(ref+': [formula omitted]');continue;}
    const type=cell.getAttribute('t')||'n';inCheck(['n','s','inlineStr','b','e','d'].includes(type));const values=kids(cell,X,'v');inCheck(values.length<=1);let value=values[0]?.textContent||'';
    if(type==='s'){inCheck(/^\d+$/.test(value)&&+value<strings.length);value=strings[+value];}
    else if(type==='inlineStr'){const inline=kids(cell,X,'is');inCheck(inline.length===1);value=inString(inline[0]);}
    else if(type==='n'&&value)inCheck(/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][-+]?\d+)?$/.test(value)&&value.length<=80);
    else if(type==='b'&&value)inCheck(value==='0'||value==='1');
    if(value!=='')out.line(ref+': '+value);
   }
  }
 }inCheck(visible>0&&n>0);
}
function inAllowed(path,word){
 if(/^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:core|app|custom)\.xml)$/.test(path))return true;
 if(word)return /^word\/(?:document|styles|stylesWithEffects|settings|webSettings|fontTable|numbering|footnotes|endnotes|comments|header\d+|footer\d+)\.xml$|^word\/theme\/theme\d+\.xml$|^word\/_rels\/(?:document|header\d+|footer\d+)\.xml\.rels$/.test(path);
 return /^xl\/(?:workbook|styles|sharedStrings|calcChain)\.xml$|^xl\/theme\/theme\d+\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/sheet\d+\.xml$/.test(path);
}
export async function extractOfficeInput(raw,mime,{textMax=12000}={}){
 inCheck(Number.isSafeInteger(textMax)&&textMax>0&&textMax<=12000&&Object.values(OFFICE_INPUT_MIMES).includes(mime));const word=mime===OFFICE_INPUT_MIMES.docx;
 const entries=inspectOfficeInputZip(raw),xmls=new Map(),sources=new Map();for(const path of entries.keys())inCheck(inAllowed(path,word));
 // Verify actual inflated byte lengths, CRCs and passive XML syntax for all
 // parts, including ignored metadata; only relevant parts are DOM-parsed.
 for(const [path,entry] of entries)sources.set(path,inXmlSource(await inEntry(raw,entry)));
 const get=async path=>{inCheck(sources.has(path));if(!xmls.has(path))xmls.set(path,inXml(sources.get(path)));return xmls.get(path);};
 const ct=inRoot(await get('[Content_Types].xml'),CT,'Types'),declared=new Map();
 for(const c of kids(ct,CT)){const type=c.getAttribute('ContentType')||'';inCheck(type&&!/macroEnabled|vba|oleObject|activeX|externalLink/i.test(type));if(c.localName==='Override'){const path=c.getAttribute('PartName');inCheck(path&&path.startsWith('/')&&entries.has(path.slice(1))&&!declared.has(path));declared.set(path,type);}}
 const expected=word?'/word/document.xml':'/xl/workbook.xml',expectedType=word?'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
 inCheck(declared.get(expected)===expectedType);
 const roots=inRels(await get('_rels/.rels')),office=Array.from(roots.values()).filter(r=>r.type===DR+'/officeDocument');inCheck(office.length===1&&(office[0].target===expected||'/'+office[0].target===expected));
 for(const path of entries.keys())if(path.endsWith('.rels'))inRels(await get(path));
 const out=inOutput(textMax);
 if(word){
  // Reject styles explicitly hiding text, including stylesWithEffects.
  for(const path of ['word/styles.xml','word/stylesWithEffects.xml'])if(entries.has(path)){const root=await get(path);for(const t of ['vanish','webHidden','specVanish'])inCheck(!allIn(root,W,t).length);}
  inWord(await get(expected.slice(1)),null,out);
 }else{
  if(entries.has('xl/styles.xml')){const root=await get('xl/styles.xml');for(const fmt of allIn(root,X,'numFmt'))inCheck(!/;;/.test(fmt.getAttribute('formatCode')||''));}
  await inWorkbook(await get(expected.slice(1)),inRels(await get('xl/_rels/workbook.xml.rels')),get,out,entries.has('xl/sharedStrings.xml')?await get('xl/sharedStrings.xml'):null);
 }
 return out.finish();
}
