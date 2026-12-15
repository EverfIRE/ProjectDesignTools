import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultPlot} from '../public/core/plot.js';
import {parseStandaloneResourceFile,exportStandaloneResource} from '../public/resource-import.js';

test('WebGL code imports as inert source with its file language',()=>{
 const js=parseStandaloneResourceFile('simulation.js','throw new Error("must not run")');
 assert.equal(js.type,'webgl');assert.equal(js.name,'simulation');
 assert.equal(js.content,'throw new Error("must not run")');assert.equal(js.language,'javascript');
 const html=parseStandaloneResourceFile('场景.html','<canvas></canvas><script>throw 1</script>');
 assert.equal(html.language,'html');assert.equal(html.name,'场景');
});
test('resource JSON round-trips authored content and receives a fresh identity on import',()=>{
 const source={id:'original_plot',type:'plot',name:'公式资料',plot:defaultPlot()};
 source.plot.expressions[0].expression='a*x^2';
 const imported=parseStandaloneResourceFile('公式.json',exportStandaloneResource(source));
 assert.notEqual(imported.id,source.id);
 assert.equal(imported.name,'公式资料');
 assert.equal(imported.plot.expressions[0].expression,'a*x^2');
});
test('project JSON is left to project import, while explicit invalid resources fail clearly',()=>{
 assert.equal(parseStandaloneResourceFile('project.json',JSON.stringify({format:'linkweave-project',project:{}})),null);
 assert.throws(()=>parseStandaloneResourceFile('bad.json',JSON.stringify({format:'wenshu-resource',version:99,resource:{}})),/版本/);
 assert.throws(()=>parseStandaloneResourceFile('bad.json',JSON.stringify({format:'wenshu-resource',version:1,resource:{type:'page'}})),/资料类型/);
 assert.throws(()=>parseStandaloneResourceFile('too-large.js','x'.repeat(100001)),/100000|100,000|10 万/);
 assert.equal(parseStandaloneResourceFile('notes.md','# Notes'),null);
});

test('explicit resource envelopes reject missing or corrupt payloads instead of manufacturing empty content',()=>{
 for(const resource of [
  {type:'spreadsheet'}, {type:'spreadsheet',workbook:null}, {type:'spreadsheet',workbook:{}},
  {type:'plot'}, {type:'plot',plot:null}, {type:'plot',plot:{}}, {type:'plot',plot:{expressions:[{}]}},
  {type:'webgl'}, {type:'webgl',content:null}, {type:'webgl',content:32},
 ])assert.throws(()=>parseStandaloneResourceFile('damaged.json',JSON.stringify({format:'wenshu-resource',version:1,resource})),/内容|工作簿|公式|表达式|源码/);
 const blank=parseStandaloneResourceFile('blank.json',JSON.stringify({format:'wenshu-resource',version:1,resource:{type:'webgl',content:''}}));
 assert.equal(blank.content,'');
});
