import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {createResource,resourceReferenceBlock} from '../public/core/resources.js';
import {validateProject,applyOperations} from '../public/core/operations.js';
import {pageToMarkdown,projectToMarkdown,resourceToMarkdown} from '../public/wiki-render.js';
import {importMarkdown,importMarkdownGroup,preparePageFileImport} from '../public/wiki-import.js';

function fixture(){
  const project=createLocalProject();
  const budget=createResource('spreadsheet',{id:'budget',name:'预算'});
  budget.workbook.sheets[0].cells={A1:{value:'成本'},A2:{value:11},B2:{value:null,formula:'=A2*2'}};
  const smart=createResource('smartTable',{id:'smart',name:'清单'});
  const board=createResource('visualBoard',{id:'white',name:'草稿',board:{version:1,elements:[
    {kind:'frame',id:'box',x:0,y:0,w:660,h:260,title:'范围'},
    {kind:'note',id:'start',parentId:'box',x:30,y:30,w:220,h:150,text:'甲'},
    {kind:'note',id:'end',parentId:'box',x:300,y:30,w:220,h:150,text:'乙'},
    {kind:'edge',id:'link',from:'start',to:'end',label:'审批通过',lineType:'curve',style:'dashed',sourcePort:'bottom',targetPort:'left'},
    {kind:'stroke',id:'pen',points:[[30,10,.2],[45,60,.4]],width:2,color:'#006600'},
  ]}});
  project.resources=[budget,smart,board,createResource('plot'),createResource('webgl',{language:'javascript',content:'const n=2;\n'}),
    createResource('extension',{name:'扩展',extension:{pluginId:'demo',resourceType:'demo.result',dataVersion:1,data:{message:'--><script>'},assetIds:[]}})];
  project.pages=[createPage('正文',{id:'article',summary:'保留我的摘要',blocks:[
    createBlock('markdown',{content:'\n开头\n\n[[data|查看预算]]\n\n',height:291,span:7,caption:'说明'}),
    resourceReferenceBlock(budget,{caption:'前半',span:5,viewId:'small'}),
    resourceReferenceBlock(budget,{caption:'后半',span:12}),
    createBlock('diagram',{docId:project.documents[0].id}),
  ]}),createPage('预算',{kind:'spreadsheet',id:'data',resourceId:budget.id,parentId:'article'}),
  createPage('清单',{kind:'smartTable',id:'items',resourceId:smart.id}),
  createPage('白板',{kind:'board',id:'board',resourceId:board.id,summary:'自定义说明'})];
  return validateProject(project);
}

test('single and multi-file Markdown restore shared sources, hierarchy, links and layout in a fresh namespace',()=>{
  const source=fixture();
  for(const plan of [importMarkdown(projectToMarkdown(source),'all.md',source),
    importMarkdownGroup(source.pages.map(p=>({text:pageToMarkdown(p,source),name:p.title+'.md'})),source)]){
    const saved=applyOperations(source,plan.ops);
    const [article,budget,smart,board]=plan.pages;
    assert.equal(budget.parentId,article.id);
    assert.equal(article.summary,'保留我的摘要');
    assert.equal(article.blocks[0].content,'\n开头\n\n[['+budget.id+'|查看预算]]\n\n');
    assert.deepEqual(article.blocks.slice(1,3).map(b=>b.resourceId),[budget.resourceId,budget.resourceId]);
    assert.equal(article.blocks[1].viewId,'small');
    assert.equal(article.blocks[3].docId,plan.documents[0].id);
    for(const page of [budget,smart,board]){
      const original=source.pages.find(p=>p.kind===page.kind);
      assert.notEqual(original.resourceId,page.resourceId);
      assert.equal(original.summary,page.summary);
      const item=saved.resources.find(r=>r.id===page.resourceId);
      assert.deepEqual({...item,id:original.resourceId},source.resources.find(r=>r.id===original.resourceId));
    }
  }
});

test('resource-only exports restore one independent item with no extra page or empty canvas',()=>{
  const source=fixture();
  for(const item of [...source.resources,...source.documents]){
    const text=resourceToMarkdown(item,source);
    const plan=importMarkdown(text,'resource.md',source);
    assert.equal(plan.pages.length,0);
    assert.equal(plan.ops.length,1);
    const added=plan.resources[0]||plan.documents[0];
    assert.deepEqual({...added,id:item.id},item);
    assert.notEqual(added.id,item.id);
    if(item.type==='visualBoard')assert.match(text,/审批通过/);
    if(item.type==='webgl')assert.match(text,/const n=2;/);
    if(item.type==='extension')assert.doesNotMatch(text,/<!-- linkweave:source .*--><script>/);
  }
});

test('changed text wins and stale structured previews, corrupt or unsafe data are rejected atomically',()=>{
  const source=fixture(),original=structuredClone(source);
  const text=pageToMarkdown(source.pages[0],source);
  const edited=importMarkdown(text.replace('# 正文','# 修订稿').replace('\n保留我的摘要\n','\n新的摘要\n').replace('开头','改过的正文'),'article.md',source);
  assert.equal(edited.page.title,'修订稿');
  assert.equal(edited.page.summary,'新的摘要');
  assert.match(edited.page.blocks[0].content,/改过的正文/);
  assert.throws(()=>importMarkdown(text.replace('| 成本','| 未确认'),'stale.md',source),/外部已修改/);
  assert.throws(()=>importMarkdown(text.replace('"version":2','"__proto__":{},"version":2'),'bad.md',source),/不安全/);
  assert.throws(()=>importMarkdown(text.replace('"span":7','"span":100'),'bad.md',source),/宽度/);
  assert.throws(()=>importMarkdown(text.replace(/^<!-- linkweave:source .*-->$/m,''),'missing.md',source),/快照/);
  assert.deepEqual(source,original);
});

test('a changed table snapshot cannot replace an existing shared table behind an unchanged preview',()=>{
  const source=fixture(),page=source.pages[1],text=pageToMarkdown(page,source);
  const altered=text.replace('"value":11','"value":99');
  assert.notEqual(altered,text);
  assert.throws(()=>importMarkdown(altered,'table.md',source,{targetPageId:page.id}),/快照已被修改/);
  assert.equal(source.resources[0].workbook.sheets[0].cells.A2.value,11);
  const old=text.replace(/,"snapshot":"[0-9-]+"/g,'');
  assert.equal(importMarkdown(old,'table.md',source).resources[0].workbook.sheets[0].cells.A2.value,11);
});

test('board import appends a shifted independent copy and checks the revision on commit',async()=>{
  const source=fixture(),page=source.pages[3],board=source.resources[2].board;
  const text=pageToMarkdown(page,source);
  const plan=await preparePageFileImport(new File([text],'board.md'),source,page.id);
  const items=applyOperations(source,plan.ops).resources[2].board.elements;
  assert.deepEqual(items.slice(0,5),board.elements);
  const [frame,left,right,edge,stroke]=items.slice(5);
  assert.ok(frame.x>660);assert.equal(left.parentId,frame.id);
  assert.equal(edge.from,left.id);assert.equal(edge.to,right.id);
  assert.equal(stroke.points[0][0],left.x);
  assert.throws(()=>applyOperations({...source,revision:source.revision+1},plan.ops),/工程版本/);
  const note=importMarkdown('# 记录\n\n正文','note.md',source,{targetPageId:page.id});
  assert.equal(note.elementCount,2);
});

test('external Markdown tables enter dedicated pages as literal values with conflict checks',()=>{
  const current=fixture();
  for(const target of current.pages.slice(1,3)){
    const plan=importMarkdown('# 示例\n\n|编号|代码|\n|---|---|\n|007|=1+2|','table.md',current,{targetPageId:target.id});
    const item=applyOperations(current,plan.ops).resources.find(r=>r.id===target.resourceId);
    if(item.workbook)assert.deepEqual(item.workbook.sheets[0].cells.B2,{value:'=1+2'});
    else assert.ok(Object.values(item.smartTable.tables[0].records[0].values).includes('007'));
    assert.ok(plan.warnings.length);
    const concurrent=structuredClone(current),changed=concurrent.resources.find(r=>r.id===target.resourceId);
    if(changed.workbook)changed.workbook.sheets[0].cells.B2={value:3};
    else changed.smartTable.tables[0].title='新标题';
    assert.throws(()=>applyOperations(concurrent,plan.ops),/修改/);
  }
});

test('home replacement requires explicit opt-in, preserves layout, remaps sources and rejects a competing edit',()=>{
  const source=fixture(),current=validateProject(createLocalProject());
  source.home.title='研究进度';
  source.home.modules[0].pageId='article';
  source.home.modules.push({id:'content_module',title:'数据',type:'content',span:8,height:400,limit:6,pageId:'',pageIds:[],
    block:resourceReferenceBlock(source.resources[0],{id:'home_table',caption:'这里是预算'})});
  const text=projectToMarkdown(source);
  const plan=importMarkdownGroup([{name:'test.md',text}],current);
  assert.equal(plan.hasHome,true);
  assert.deepEqual(applyOperations(current,plan.ops).home,current.home);
  const home=applyOperations(current,[...plan.ops,plan.homeOperation]).home;
  assert.equal(home.title,'研究进度');
  assert.equal(home.modules[0].pageId,plan.pages[0].id);
  assert.equal(home.modules.at(-1).block.resourceId,plan.pages[1].resourceId);
  assert.equal(home.modules.at(-1).span,8);
  assert.equal(home.modules.at(-1).height,400);
  const other=structuredClone(current);
  other.home.title='已有更新';
  assert.throws(()=>applyOperations(other,[...plan.ops,plan.homeOperation]),/修改/);
  assert.equal(importMarkdown(projectToMarkdown(current),'empty.md',current).hasHome,true);
});

test('binary references are called out both in readable export and import preview',()=>{
  const current=fixture(),board=current.resources[2].board;
  board.elements.push({kind:'media',id:'photo',name:'日落',x:0,y:0,w:100,h:200,mime:'image/png',assetId:'a_'+'a'.repeat(32)});
  const md=pageToMarkdown(current.pages[3],current);
  assert.match(md,/仅保留媒体和附件引用/);
  const plan=importMarkdown(md,'media.md',current);
  assert.ok(plan.warnings.some(w=>w.includes('不包含原件')));
  assert.deepEqual(plan.resources[0].board,board);
});

test('export omits drafts, authentication fields and imported binary originals without changing the project',()=>{
  const source=fixture();
  source.session='TOP_SECRET';
  source.home.session='TOP_SECRET';
  source.home.modules[0].draft='TOP_SECRET';
  source.pages[0].draft='TOP_SECRET';
  source.pages[0].blocks[0].token='TOP_SECRET';
  source.documents[0].secret='TOP_SECRET';
  source.resources[0].password='TOP_SECRET';
  source.resources[0].workbook.sourceFile={name:'TOP_SECRET.xlsx',encoding:'base64',data:'YWJjZDEyMw=='};
  const unchanged=structuredClone(source);
  for(const text of [pageToMarkdown(source.pages[0],source),projectToMarkdown(source),resourceToMarkdown(source.resources[0],source)]){
    assert.doesNotMatch(text,/TOP_SECRET|YWJjZDEyMw==/);
    assert.match(text,/工作簿的原文件/);
    const plan=importMarkdown(text,'test.md',source);
    assert.deepEqual(plan.resources[0].workbook.sheets,source.resources[0].workbook.sheets);
  }
  assert.deepEqual(source,unchanged);
});

test('literal nested exports stay literal, visible Markdown cannot be overridden by injected metadata',()=>{
  const current=fixture(),sample=pageToMarkdown(current.pages[3],current);
  const page=createPage('示例',{blocks:[createBlock('markdown',{content:sample+'\n\n```unclosed'})]});
  const text=pageToMarkdown(page,current).replace('"type":"markdown"','"type":"markdown","content":"hidden"');
  const plan=importMarkdown(text,'test.md',current);
  assert.equal(plan.page.blocks[0].content,page.blocks[0].content);
  assert.equal(plan.resources.length,0);
  assert.throws(()=>importMarkdownGroup([{name:'large.md',text:'a'.repeat(8*1024*1024+1)}],current),/8 MiB/);
  assert.throws(()=>importMarkdown(text.replace('"version":2','"version":2,"deep":'+'['.repeat(90)+'0'+']'.repeat(90)),'deep.md',current),/嵌套过深/);
});

test('legacy board Markdown with a non-visible source retains its elements on import',()=>{
  const source=fixture(),{blocks,...page}=source.pages[3];
  const text=['# 白板',page.summary,'<!-- linkweave:page '+JSON.stringify(page)+' -->',
    '<!-- linkweave:source '+JSON.stringify({kind:'board',resource:source.resources[2]})+' -->'].join('\n\n')+'\n\n\n';
  const plan=importMarkdown(text,'board.md',source);
  assert.equal(plan.page.kind,'board');
  assert.deepEqual(plan.resources[0].board,source.resources[2].board);
  assert.throws(()=>importMarkdown(text+'外部修改','board.md',source),/快照/);
  assert.throws(()=>importMarkdown(text.replace(page.summary,'修改后的摘要'),'board.md',source),/摘要或正文/);
  assert.throws(()=>importMarkdown(text.replace('<!-- linkweave:source','新增段落\n\n<!-- linkweave:source'),'board.md',source),/摘要或正文/);
});

test('optional title replacement uses a real heading or filename and guards the whole import',async()=>{
  const project=fixture(),page=project.pages[0];
  const file=new File(['# **新标题**\n\n新内容'],'外部.md');
  const keep=await preparePageFileImport(file,project,page.id);
  assert.equal(keep.suggestedTitle,'新标题');
  assert.equal(keep.page.title,page.title);
  const plan=await preparePageFileImport(file,project,page.id,{replaceTitle:true});
  assert.equal(plan.page.title,'新标题');
  assert.equal(plan.page.summary,page.summary);
  assert.equal(plan.page.blocks.at(-1).content,'新内容');
  const concurrent=structuredClone(project);
  concurrent.pages[0].title='同事修改';
  assert.throws(()=>applyOperations(concurrent,plan.ops));
  assert.deepEqual(concurrent.pages[0].blocks,page.blocks);
  const options={targetPageId:page.id,replaceTitle:true};
  assert.equal(importMarkdown('~~~\n# 示例\n~~~','方案.markdown',project,options).page.title,'方案');
  assert.throws(()=>importMarkdown('# '+'名'.repeat(161),'方案.md',project,options),/160/);
  assert.throws(()=>importMarkdown('# A','a.md',project,{replaceTitle:true}),/目标页面/);
});

test('title replacement on typed pages preserves source names and checks concurrent edits',()=>{
  const project=fixture();
  for(const target of project.pages.slice(1)){
    const options={targetPageId:target.id,replaceTitle:true};
    const titleOnly=importMarkdown('# 新标题','a.md',project,options);
    assert.deepEqual(applyOperations(project,titleOnly.ops).resources,project.resources);
    const plan=importMarkdown('# 新标题\n\n|甲|乙|\n|---|---|\n|1|2|','a.md',project,options);
    assert.equal(plan.page.title,'新标题');
    assert.equal(plan.page.summary,target.summary);
    const resource=applyOperations(project,plan.ops).resources.find(r=>r.id===target.resourceId);
    assert.equal(resource.name,project.resources.find(r=>r.id===target.resourceId).name);
    if(target.kind==='board'){
      assert.equal(plan.elementCount,1);
      assert.doesNotMatch(resource.board.elements.at(-1).text,/新标题/);
      const other=structuredClone(project);
      other.resources.find(r=>r.id===target.resourceId).board.elements[1].text='修改';
      assert.throws(()=>applyOperations(other,plan.ops));
    }
    const snapshot=pageToMarkdown(target,project).replace('# '+target.title,'# 快照名称');
    assert.equal(importMarkdown(snapshot,'a.md',project,options).page.title,'快照名称');
  }
});

test('Markdown records carry only portable source information and preserve board video links',()=>{
  const project=fixture(),board=project.pages[3],url='https://example.org/trailer.mp4';
  project.resources[2].board.elements.push({id:'trailer',kind:'videoLink',url,x:20,y:300,w:320,h:180});
  board.updatedBy='小周';
  board.tags=['视频'];
  const md=pageToMarkdown(board,{...project,sessionToken:'do-not-export'});
  const header=JSON.parse(md.match(/<!-- linkweave:transfer (.*) -->/)[1]);
  const {id,name,revision,createdAt,updatedAt}=project;
  assert.deepEqual(header.origin,{id,name,revision,createdAt,updatedAt});
  assert.doesNotMatch(md,/do-not-export/);
  assert.match(md,/> 标签 · 视频/);
  assert.match(md,/> 最后修改 .*小周/);
  assert.ok(md.includes('[视频链接](<'+url+'>)'));
  const plan=importMarkdown(md,'视频.md',project);
  assert.equal(plan.page.updatedBy,'小周');
  assert.equal(plan.resources[0].board.elements.at(-1).url,url);
  assert.throws(()=>importMarkdown(md.replace('· 小周','· 另一个人'),'a.md',project),/来源记录/);
});

test('model attachment metadata and layout survive page export with both current and earlier v2 headers',()=>{
  const project=fixture(),article=project.pages[0],assetId='a_'+'b'.repeat(32);
  const model=createBlock('model',{alt:'样件.fbx',assetId,url:'local-asset:'+assetId,height:420,span:8,caption:'模型说明'});
  article.blocks=[model];
  const text=pageToMarkdown(article,project);
  const legacy=text.replace(/<!-- linkweave:transfer (.*) -->\n\n(?:> .*\n)+\n/,(_,json)=>{
    const {origin,description,...header}=JSON.parse(json);
    return '<!-- linkweave:transfer '+JSON.stringify(header)+' -->\n\n';
  });
  assert.notEqual(legacy,text);
  for(const source of [text,legacy]){
    const plan=importMarkdown(source,'样件.md',project);
    assert.deepEqual({...plan.page.blocks[0],id:model.id},model);
    assert.ok(plan.warnings.some(message=>message.includes('原件')));
  }
});
