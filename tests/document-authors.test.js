import test from 'node:test';
import assert from 'node:assert/strict';
import {authorRows} from '../public/core/document-authors.js';
import {applyOperations, validateProject} from '../public/core/operations.js';
import {createPage, createBlock} from '../public/core/wiki.js';
import {createHomeModule} from '../public/core/home.js';
import {createResource} from '../public/core/resources.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {defaultPlot} from '../public/core/plot.js';
import {createProjectEditHistory} from '../public/edit-history.js';

const date = '2026-01-01T00:00:00.000Z';
const project = (pages=[]) => validateProject({
  id:'P123456',name:'测试',revision:0,createdAt:date,updatedAt:date,pages,
  documents:[{id:'base',name:'原有图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],
});
const article = () => createPage('指南',{id:'p',summary:'自定义摘要',updatedBy:'旧版修改人',blocks:[
  createBlock('markdown',{id:'body',content:'首段\n\n次段'}),
  createBlock('callout',{id:'tip',content:'注意\n\n说明'}),
  createBlock('code',{id:'code',content:'a()\nb()'}),
]});
const save = (base,actor,...ops) => applyOperations(base,ops,{actor});
const written = () => save(project(),'作者',{kind:'page:add',page:article()});
const edit = content => ({kind:'block:update',pageId:'p',id:'body',patch:{content}});
const bylines = (owner,kind='page') => authorRows(owner,kind).map(({text,author})=>[text,author]);
const addResource = (type,data) => save(project(),'作者',{kind:'resource:add',resource:createResource(type,{id:'r',name:'资料',...data})});
function change(base,key,callback,actor='校订') {
  const expected=base.resources[0][key],value=structuredClone(expected);
  callback(value);
  return save(base,actor,{kind:'resource:update',resourceId:'r',expected:{[key]:expected},patch:{[key]:value}});
}

test('legacy bylines stay unknown, including custom summaries and unchanged paragraphs next to a new edit',()=>{
  const original=project([article()]);
  assert.equal(original.pages[0].updatedBy,'旧版修改人');
  assert.equal(original.pages[0].paragraphAuthors,undefined);
  assert.ok(bylines(original.pages[0]).every(([,name])=>name===''));
  const next=save(original,'校订',edit('首段\n\n改次段'));
  assert.deepEqual(next.pages[0].paragraphAuthors,{'block:body:content':['','校订']});
  assert.equal(next.pages[0].summary,'自定义摘要');
  const anonymous=save(next,undefined,edit('首段\n\n未署名修改'));
  assert.equal(anonymous.pages[0].paragraphAuthors,undefined);
  assert.equal(original.pages[0].blocks[0].content,'首段\n\n次段');
});

test('block layout, tags and a reverted batch leave actual paragraph editors intact; deleted blocks lose their index',()=>{
  const first=written();
  const next=save(first,'校订',edit('次段\n\n新段\n\n首段'),
    {kind:'page:update',pageId:'p',patch:{summary:'改摘要'}});
  const moved=save(next,'排版',
    {kind:'block:move',pageId:'p',id:'tip',beforeId:'body'},
    {kind:'page:update',pageId:'p',patch:{tags:['排版']}},
    {kind:'block:update',pageId:'p',id:'body',patch:{span:6}});
  assert.deepEqual(bylines(moved.pages[0]),[
    ['指南','作者'],['改摘要','校订'],['注意','作者'],['说明','作者'],
    ['次段','作者'],['新段','校订'],['首段','作者'],['a()\nb()','作者'],
  ]);
  const same=save(moved,'第三人',edit('暂存'),edit('次段\n\n新段\n\n首段'));
  assert.deepEqual(same.pages[0],moved.pages[0]);
  const removed=save(moved,'第三人',{kind:'block:remove',pageId:'p',id:'tip'});
  assert.ok(!Object.hasOwn(removed.pages[0].paragraphAuthors,'block:tip:content'));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(removed))),removed);
});

test('home title, module title and body keep separate bylines across rearrangement and untrusted replacements',()=>{
  const base=project(),home=structuredClone(base.home);
  home.title='项目首页';
  home.modules.push(createHomeModule('content',{id:'news',title:'公告',block:article().blocks[0]}));
  const first=save(base,'作者',{kind:'home:replace',expected:base.home,home});
  const changed=structuredClone(first.home);
  changed.modules.reverse();
  changed.modules[0].span=6;
  changed.modules[0].block.content='首段\n\n已校订';
  changed.paragraphAuthors={title:['冒名']};
  const second=save(first,'校订',{kind:'home:replace',expected:first.home,home:changed});
  assert.deepEqual(bylines(second.home,'home').slice(0,4),[
    ['项目首页','作者'],['公告','作者'],['首段','作者'],['已校订','校订'],
  ]);
});

test('smart table record and field IDs survive sorting, formatting and independent edits to descriptions',()=>{
  const rich=(...lines)=>({format:'wenshu-rich-text',nodes:lines.map(line=>({tag:'p',children:[line]}))});
  const first=addResource('smartTable',{smartTable:{version:1,activeTableId:'t',tables:[{
    id:'t',title:'任务',description:'任务概述',
    fields:[{id:'body',title:'内容',type:'richText',description:'填写要求'},{id:'memo',title:'备注',type:'longText'}],
    records:[{id:'a',values:{body:rich('段落一','段落二'),memo:'备注一\n备注二'}},{id:'b',values:{memo:'排期'}}],
    views:[{id:'grid',title:'表格',type:'grid'}],
  }]}});
  const next=change(first,'smartTable',({tables:[table]})=>{
    table.fields[0].description='新要求';
    table.records[0].values.body=rich({tag:'b',children:['段落一']},'新段落');
    table.records[0].values.memo='备注一\n新备注';
    table.fields.reverse();
    table.records.reverse();
  });
  assert.deepEqual(bylines(next.resources[0],'resource'),[
    ['资料','作者'],['任务概述','作者'],['新要求','校订'],['排期','作者'],
    ['备注一','作者'],['新备注','校订'],['段落一','作者'],['新段落','校订'],
  ]);
});

test('spreadsheet text uses sheet ID and address; formatting, formulas and numbers do not claim text',()=>{
  const workbook=createWorkbook();
  workbook.sheets[0].cells={A1:{value:'第一行\n第二行'},B1:{value:8},C1:{value:null,formula:'=B1+1'},A2:{value:'原文'}};
  const first=addResource('spreadsheet',{workbook});
  const next=change(first,'workbook',({sheets:[sheet]})=>{
    sheet.name='新名称';
    sheet.cells.A1.value='第一行\n更正';
    sheet.cells.A2.style={bold:true};
  });
  assert.deepEqual(bylines(next.resources[0],'resource'),[['资料','作者'],['第一行','作者'],['更正','校订'],['原文','作者']]);
});

test('graph labels stay with nodes, edges and groups while the graph moves',()=>{
  const node=id=>({id,label:id,x:0,y:0,width:180,height:72,shape:'rounded',color:'mint'});
  const first=save(project(),'作者',{kind:'doc:add',document:{id:'g',name:'流程',mode:'graph',source:'',graph:{
    direction:'LR',nodes:[node('a'),node('b')],
    edges:[{id:'e',source:'a',target:'b',label:'连线',direction:'forward',style:'solid'}],
    groups:[{id:'g',label:'组',nodeIds:['a','b'],color:'mint'}],
  }}});
  const next=save(first,'校订',
    {kind:'node:update',docId:'g',id:'a',patch:{label:'a\n说明'}},
    {kind:'edge:update',docId:'g',id:'e',patch:{label:'新连线'}});
  const moved=save(next,'排版',{kind:'nodes:move',docId:'g',positions:[{id:'a',x:55,y:77}]},
    {kind:'graph:direction',docId:'g',direction:'TB'});
  assert.deepEqual(bylines(moved.documents[1],'document'),[
    ['流程','作者'],['a','作者'],['说明','校订'],['b','作者'],['组','作者'],['新连线','校订'],
  ]);
});

test('Mermaid source tracks individual nonempty lines',()=>{
  const first=save(project(),'作者',{kind:'doc:update',docId:'base',patch:{mode:'text',source:'graph LR\na --> b'}});
  const next=save(first,'校订',{kind:'doc:update',docId:'base',patch:{source:'graph LR\n\na --> c'}});
  assert.deepEqual(bylines(next.documents[0],'document'),[['原有图表',''],['graph LR','作者'],['a --> c','校订']]);
});

test('plot title and a curve whose ID is title have distinct bylines',()=>{
  const plot=defaultPlot();
  plot.expressions[0].id='title';
  const next=change(addResource('plot',{plot}),'plot',value=>{value.expressions[0].label='振幅';});
  assert.deepEqual(bylines(next.resources[0],'resource'),[['资料','作者'],[plot.title,'作者'],['振幅','校订']]);
});

test('whiteboard movement leaves the authors of notes and frames intact',()=>{
  const first=addResource('visualBoard',{board:{version:1,elements:[
    {id:'f',kind:'frame',x:0,y:0,w:500,h:300,title:'分区'},
    {id:'n',kind:'note',x:50,y:0,w:120,h:100,text:'原文\n补充'},
  ]}});
  const next=change(first,'board',board=>{board.elements[1].text='原文\n改后';});
  const moved=change(next,'board',board=>{board.elements[1].x=90;},'排版');
  assert.deepEqual(bylines(moved.resources[0],'resource'),[['资料','作者'],['分区','作者'],['原文','作者'],['改后','校订']]);
});

test('storage hides the bylines, promotes children and returns the same history after reopening',()=>{
  const next=save(written(),'校订',edit('首段\n\n修改'),{kind:'page:add',page:createPage('子页',{id:'child',parentId:'p'})});
  const stored=save(next,'归档员',{kind:'page:store',pageId:'p'});
  assert.deepEqual(authorRows(stored.pages[0],'page'),[]);
  assert.equal(stored.pages[0].paragraphAuthors,undefined);
  assert.equal(stored.pages[1].parentId,null);
  assert.deepEqual(stored.pages[1].paragraphAuthors,next.pages[1].paragraphAuthors);
  const restored=save(validateProject(JSON.parse(JSON.stringify(stored))),'恢复人',{kind:'page:unstore',pageId:'p'});
  assert.deepEqual(restored.pages[0],next.pages[0]);
});

test('undo and redo send no historical bylines, only changing the restored paragraphs',()=>{
  const first=written(),ops=[edit('首段\n\n已修改')],next=save(first,'校订',...ops);
  const history=createProjectEditHistory();
  history.outcome({context:history.track(ops,first,next,{},'doc'),status:'ack'});
  let current=next;
  for (const [redo,actor,text] of [[false,'撤销人','次段'],[true,'重做人','已修改']]) {
    const plan=history.plan(current,redo,'doc');
    assert.ok(!JSON.stringify(plan.ops).includes('paragraphAuthors'));
    current=save(current,actor,...plan.ops);
    assert.equal(current.pages[0].blocks[0].content,'首段\n\n'+text);
    assert.deepEqual(current.pages[0].paragraphAuthors['block:body:content'],['作者',actor]);
    history.outcome({context:{historyTravelId:plan.id},status:'ack'});
  }
});

test('history cannot change bylines when content is unchanged',()=>{
  const base=save(written(),'作者',{kind:'doc:update',docId:'base',patch:{name:'新图表'}});
  const changes={};
  for (const key of ['pages','documents']) {
    const item=base[key][0];
    const paragraphAuthors=Object.fromEntries(Object.keys(item.paragraphAuthors).map(k=>[k,['冒名']]));
    changes[key]=[{id:item.id,value:{...item,paragraphAuthors}}];
  }
  const next=save(base,'第三人',{kind:'history:apply',expectedRevision:base.revision,changes});
  assert.deepEqual(next,base);
});

for (const target of ['page','home']) {
  test('model notes on '+target+' retain caption, alt and untouched lines when edited and resolved',()=>{
    const assetId='a_'+'a'.repeat(32);
    const block=createBlock('model',{id:'part',assetId,url:'local-asset:'+assetId,alt:'样件.obj',caption:'参考样件'});
    const base=project();
    const first=target==='page'
      ? save(base,'作者',{kind:'page:add',page:createPage('评审',{id:'p',blocks:[block]})})
      : save(base,'作者',{kind:'home:replace',expected:base.home,home:{
          ...base.home,modules:[...base.home.modules,createHomeModule('content',{id:'review',block})],
        }});
    const owner=p=>target==='page'?p.pages[0]:p.home;
    const action=edit=>({kind:'model:annotate',assetId,blockId:'part',edit,
      ...(target==='page'?{pageId:'p'}:{moduleId:'review'})});
    const added=save(first,'审阅',action({action:'add',note:{
      id:'comment',text:'检查轮廓\n降低高度',hash:'a'.repeat(64),
      camera:{eye:[0,0,3],target:[0,0,0],aspect:1.5},
      strokes:[{tool:'brush',width:.04,points:[[.2,.4],[.6,.7]]}],
    }}));
    const changed=save(added,'校订',action({action:'edit',id:'comment',version:1,text:'检查轮廓\n增加高度'}));
    const resolved=save(changed,'验收',action({action:'resolve',id:'comment',version:2,done:true}));
    assert.deepEqual(bylines(owner(resolved),target).slice(-4),[
      ['参考样件','作者'],['样件.obj','作者'],['检查轮廓','审阅'],['增加高度','校订'],
    ]);
  });
}

test('print templates track their own paragraphs and static cells independently of record substitutions',()=>{
 const settings={orientation:'portrait',fields:[],margins:{top:10,right:10,bottom:10,left:10}};
 const first=addResource('smartTable',{smartTable:{version:1,activeTableId:'t',tables:[{
  id:'t',title:'任务',fields:[{id:'task',title:'任务',type:'text'}],
  records:[{id:'r',values:{task:'复核'}}],views:[{id:'grid',title:'表格',type:'grid'}],
  printTemplates:[
   {...settings,id:'doc',title:'文字',heading:'事项',textLayout:{format:'wenshu-print-text',nodes:[
    {tag:'p',children:['请确认',{tag:'printVariable',kind:'field',fieldId:'task',label:'任务'}]},
    {tag:'p',children:['初稿']},
   ]}},
   {...settings,id:'sheet',title:'表格',layout:{columnWidths:[140],rowHeights:[32],cells:[{row:0,column:0,text:'验收\n签字'}]}},
  ],
 }]}});
 const edited=change(first,'smartTable',({tables:[table]})=>{
  table.records[0].values.task='完成';
  table.printTemplates[0].textLayout.nodes[1].children=['定稿'];
  table.printTemplates[1].layout.cells[0].text='验收\n签名';
 });
 const rows=authorRows(edited.resources[0],'resource').filter(row=>row.key.includes(':print:'));
 assert.deepEqual(rows.map(r=>[r.text,r.author]),[
  ['文字','作者'],['事项','作者'],['请确认〔任务〕','作者'],['定稿','校订'],['表格','作者'],['验收','作者'],['签名','校订'],
 ]);
});
