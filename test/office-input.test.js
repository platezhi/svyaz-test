import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectOfficeInputZip,extractOfficeInput,OFFICE_INPUT_MIMES,buildOfficeArtifact} from '../public/office-artifacts.js';
import {zipFixture,wordParts,sheetParts,malformedOfficeFixtures} from './office-input-fixtures.js';
test('strict ZIP central/local bounds accept synthetic stored/deflated OOXML, reject overlap/descriptor/encryption/duplicates/bomb',()=>{
 for(const parts of [wordParts(),sheetParts()])for(const deflate of [false,true])assert.equal(inspectOfficeInputZip(zipFixture(parts,{deflate})).size,parts.length);
 const malformed=malformedOfficeFixtures();for(const k of ['encrypted','descriptor','overlap','extra','duplicate','traversal','compressionBomb'])assert.throws(()=>inspectOfficeInputZip(malformed[k]),undefined,k);
 for(const file of [buildOfficeArtifact(JSON.stringify({v:1,type:'docx',title:'Title',paragraphs:['text']}),{ownerRequested:true}),buildOfficeArtifact(JSON.stringify({v:1,type:'xlsx',sheet:'Sheet',rows:[['one',2]]}),{ownerRequested:true})])assert.ok(inspectOfficeInputZip(file.bytes).size>0);
});
test('without built-in XML DOM parser, Office input fails closed; raw ZIP is not converted to text',async()=>{
 assert.equal(typeof DOMParser,'undefined');await assert.rejects(extractOfficeInput(zipFixture(wordParts()),OFFICE_INPUT_MIMES.docx));
 await assert.rejects(extractOfficeInput(zipFixture(wordParts()),'application/pdf'));
});
