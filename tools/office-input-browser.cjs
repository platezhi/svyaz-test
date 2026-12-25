const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
(async()=>{
 const f=await import('../test/office-input-fixtures.js'),m=await import('../public/office-artifacts.js');
 const browser=await chromium.launch({executablePath:process.env.SVYAZ_CHROMIUM||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();let network=0;
  await page.route('**/*',async route=>{const url=route.request().url();
   if(url==='http://office-fixture.invalid/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>fixture</body></html>'});
   if(url==='http://office-fixture.invalid/office-artifacts.js')return route.fulfill({contentType:'application/javascript',body:readFileSync(path.join(__dirname,'../public/office-artifacts.js'),'utf8')});
   network++;return route.abort();
  });
  await page.goto('http://office-fixture.invalid/');
  const extract=async(bytes,mime,textMax=12000)=>page.evaluate(async ({bytes,mime,textMax})=>{
   const mod=await import('/office-artifacts.js');try{return {text:await mod.extractOfficeInput(new Uint8Array(bytes),mime,{textMax})};}catch{return {rejected:true};}
  },{bytes:Array.from(bytes),mime,textMax});
  for(const deflate of [false,true]){
   const doc=await extract(f.zipFixture(f.wordParts(),{deflate}),m.OFFICE_INPUT_MIMES.docx);assert.match(doc.text,/Тестовый & текст 123/);assert.match(doc.text,/Таблица/);assert.ok(!doc.text.includes('PRIVATE_METADATA'));
   const sheet=await extract(f.zipFixture(f.sheetParts(),{deflate}),m.OFFICE_INPUT_MIMES.xlsx);assert.match(sheet.text,/A1: Видимая строка/);assert.match(sheet.text,/B1: 42.5/);assert.match(sheet.text,/\[formula omitted\]/);for(const s of ['PRIVATE_FORMULA','987654321','HIDDEN_','СЕКРЕТНЫЙ ЛИСТ','D1:'])assert.ok(!sheet.text.includes(s));
  }
  for(const [name,bytes] of Object.entries(f.malformedOfficeFixtures()))assert.deepEqual(await extract(bytes,m.OFFICE_INPUT_MIMES.docx),{rejected:true},name);
  assert.deepEqual(await extract(f.zipFixture(f.wordParts()),m.OFFICE_INPUT_MIMES.docx,20),{rejected:true});
  assert.deepEqual(await extract(f.zipFixture(f.wordParts()),'application/pdf'),{rejected:true});
  for(const x of [m.buildOfficeArtifact(JSON.stringify({v:1,type:'docx',title:'Title',paragraphs:['synthetic word']}),{ownerRequested:true}),m.buildOfficeArtifact(JSON.stringify({v:1,type:'xlsx',sheet:'Sheet',rows:[['synthetic sheet',2]]}),{ownerRequested:true})])assert.match((await extract(x.bytes,x.mime)).text,/synthetic/);
  assert.equal(network,0);console.log('Office extraction browser smoke: stored/deflated DOCX/XLSX, hidden/formulas omitted, malicious ZIP/XML/metadata checks passed. No network.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
