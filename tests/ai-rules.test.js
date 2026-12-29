import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAiRules} from '../public/core/ai-rules.js';
import {aiRuleViolations, auditAiRules, allowedAiFilename, enforceAiWrite} from '../public/core/ai-audit.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {createHomeModule} from '../public/core/home.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {applyOperations,validateProject} from '../public/core/operations.js';
import {localAiChecks} from '../public/project-ai-checks.js';
import {visibleProject} from '../server/page-permissions.js';
import {createAiChecks} from '../server/ai-rules.js';
import {enqueue} from '../server/queue.js';

const root=createPage('开发',{id:'root',blocks:[]});
const section=createPage('交付',{id:'deliverables',parentId:root.id,blocks:[]});
const fileId='a_'+'a'.repeat(32);
const attachment={id:fileId,name:'成品-示例.pdf',mime:'application/pdf'};
const file=createBlock('pdf',{url:'local-asset:'+fileId,assetId:fileId,alt:'名称可修改.pdf'});
const task=createPage('任务-设计',{id:'task',parentId:section.id,summary:'已完成',blocks:[file]});
const rules=normalizeAiRules({version:1,rootTitles:['开发'],requiredPaths:['开发/交付'],maxDepth:3,uniqueTitles:true,requireSummary:true,
  placements:[{kind:'document',path:'开发/交付',prefix:'任务-'},{kind:'pdf',path:'开发/交付',prefix:'成品-'}],intervalMinutes:15});
const make=()=>validateProject({...createLocalProject(),id:'P_TASKS',pages:[root,section,task],aiRules:rules});
const issues=(p,files=[attachment])=>[...aiRuleViolations(p,files)];

test('project rules are opt-in, validated as data, and require a single revision-checked operation',()=>{
 const plain=validateProject(createLocalProject());
 assert.equal(Object.hasOwn(plain,'aiRules'),false);
 const original=structuredClone(plain);
 const enable={kind:'project:ai-rules',expectedRevision:plain.revision,rules};
 const enabled=applyOperations(plain,[enable]);
 assert.deepEqual(enabled.aiRules,rules);
 assert.deepEqual(original,plain);
 assert.throws(()=>applyOperations(plain,[{...enable,expectedRevision:100}]),{code:'CONFLICT'});
 assert.throws(()=>applyOperations(plain,[enable,{kind:'project:rename',name:'other'}]),/单独/);
 assert.throws(()=>enforceAiWrite(plain,enabled),{code:'AI_RULE_VIOLATION'});
 assert.deepEqual(applyOperations(enabled,[{...enable,rules:null}]),plain);
 for(const invalid of [{version:2},{unexpected:'evil'},{intervalMinutes:-1},{maxDepth:1},{instructions:23},
    {requiredPaths:['../outside']},{requiredPaths:['开发//交付']},{rootTitles:['不一致']},{placements:[{kind:'pdf',path:''}]}]){
   assert.throws(()=>normalizeAiRules({...rules,...invalid}),{code:'INVALID_AI_RULES'});
 }
 const scoped=visibleProject(make(),{base:'deny',pages:{task:'editor'}});
 assert.equal(scoped.aiRules,undefined);
 assert.equal(scoped.pages.length,1);
});

test('audits literal path components, duplicate titles, summaries, depth and actual filenames without mutating content',()=>{
 const project=make();
 assert.deepEqual(issues(project),[]);
 const changed=structuredClone(project);
 changed.pages.push(createPage('任务-设计',{id:'dupe',parentId:section.id}),
   createPage('新文件',{id:'deep',parentId:task.id}),createPage('归档',{id:'old',archived:true}));
 const original=structuredClone(changed);
 const report=issues(changed,[{...attachment,name:'错误附件名.pdf'}]);
 assert.deepEqual(changed,original);
 assert.equal(report.filter(f=>f.code==='duplicate').length,2);
 assert.ok(report.some(f=>f.id==='deep'&&f.code==='depth'));
 assert.ok(report.some(f=>f.id==='deep'&&f.code==='summary'));
 assert.ok(report.some(f=>f.id===fileId&&f.code==='placement.pdf'&&f.pageId===task.id));
 assert.ok(!report.some(f=>f.id==='old'));
 assert.equal(allowedAiFilename(rules,'错误附件名.pdf','application/pdf'),false);
 assert.equal(allowedAiFilename(rules,attachment.name,attachment.mime),true);
 const moved=structuredClone(project);
 moved.pages[1].title='重命名';
 moved.pages.push(createPage('开发/交付',{id:'fake'}));
 assert.ok(issues(moved).some(f=>f.code==='missing'));
 assert.ok(issues(moved).some(f=>f.id===fileId));
 assert.throws(()=>enforceAiWrite(project,moved,[attachment]),{code:'AI_RULE_VIOLATION'});
});

test('common and type-specific placements both apply, while alternatives within a type are allowed',()=>{
 const project=make();
 project.aiRules=normalizeAiRules({...rules,placements:[{kind:'page',prefix:'任务-'},{kind:'document',path:'开发/规格'},
   {kind:'document',path:'开发/交付'},{kind:'file',prefix:'成品-'},{kind:'pdf',path:'开发'}]});
 assert.deepEqual(issues(project),[]);
 project.pages[2].title='说明';
 assert.equal(issues(project)[0].code,'placement.page');
 project.pages[2].blocks=[];
 assert.ok(issues(project).some(f=>f.kind==='file'&&!f.pageId));
});

test('a compliant atomic write is possible alongside historical violations but cannot edit a failing page unnoticed',()=>{
 const before=make();
 before.pages.push(createPage('待修正',{id:'unfiled'}));
 const after=structuredClone(before);
 after.pages[2].summary='补充结果';
 assert.doesNotThrow(()=>enforceAiWrite(before,after,[attachment]));
 after.pages.at(-1).summary='编辑未归档内容';
 assert.throws(()=>enforceAiWrite(before,after,[attachment]),{code:'AI_RULE_VIOLATION'});
 Object.assign(after.pages.at(-1),{parentId:'deliverables',title:'任务-已归档'});
 assert.doesNotThrow(()=>enforceAiWrite(before,after,[attachment]));
});

test('a second reference to a noncompliant file is checked even if the first page stays unchanged',()=>{
 const before=make(),files=[{...attachment,name:'未按要求命名.pdf'}];
 const copy=createBlock('pdf',{assetId:fileId,url:'local-asset:'+fileId});
 const newPage=createPage('任务-验收',{id:'review',parentId:section.id,summary:'验收',blocks:[copy]});
 const after=validateProject({...before,pages:[...before.pages,newPage]});
 assert.deepEqual(issues(after,files),issues(before,files));
 assert.throws(()=>enforceAiWrite(before,after,files),{code:'AI_RULE_VIOLATION'});
 const home=structuredClone(before);
 home.home.modules.push(createHomeModule('content',{block:copy}));
 assert.throws(()=>enforceAiWrite(before,validateProject(home),files),{code:'AI_RULE_VIOLATION'});
 assert.doesNotThrow(()=>enforceAiWrite(before,home,[attachment]));
 newPage.blocks=[];
 assert.doesNotThrow(()=>enforceAiWrite(before,validateProject({...before,pages:[...before.pages,newPage]}),files));
});

test('editing a smart table or graph source checks the page even when its metadata did not change',()=>{
 const base=make(),docId=base.documents[0].id;
 const aiRules=normalizeAiRules({version:1,placements:[{kind:'graph',prefix:'图-'},{kind:'smartTable',prefix:'表-'}]});
 const graph=createPage('旧图',{id:'graph',kind:'graph',docId});
 const seed=validateProject({...base,aiRules,pages:[graph]});
 const {page,operations}=createTypedPageOperations('smartTable','旧表',{id:'sheet'},seed);
 const before=applyOperations(seed,operations);
 assert.equal(before.pages[0].kind,'document');
 assert.deepEqual(issues(before).map(item=>item.code),['placement.graph','placement.smartTable']);
 const original=before.resources.find(item=>item.id===page.resourceId).smartTable;
 const smartTable=structuredClone(original);
 smartTable.tables[0].title='更新任务';
 const tableWrite={kind:'resource:update',resourceId:page.resourceId,patch:{smartTable},expected:{smartTable:original}};
 const graphWrite={kind:'doc:update',docId,patch:{name:'更新画布'}};
 for(const [op,pageId,title] of [[tableWrite,'sheet','表-任务'],[graphWrite,'graph','图-画布']]){
   const after=applyOperations(before,[op],{actor:'AI'});
   assert.throws(()=>enforceAiWrite(before,after),{code:'AI_RULE_VIOLATION'});
   after.pages.find(item=>item.id===pageId).title=title;
   assert.doesNotThrow(()=>enforceAiWrite(before,after));
 }
});

test('server scans run once per due project, do not edit revisions and skip disabled projects',async()=>{
 let now=1700000000000,writes=0;
 const project=make(),other=make();
 other.id='OTHER';other.aiRules={...rules,intervalMinutes:0};
 const room=project=>({record:{project},queue:Promise.resolve(),queued:0});
 const rooms=new Map([[project.id,room(project)],[other.id,room(other)]]);
 const checks=createAiChecks({rooms,getRoom:id=>rooms.get(id),media:{list:async()=>[attachment]},enqueue,
   now:()=>now,closing:()=>false,RequestError:Error,savePrivateRecord:async(r,old,record)=>{writes++;r.record=record;}});
 const original=structuredClone(project);
 await Promise.all([checks.tick(),checks.tick()]);
 assert.equal(writes,1);
 assert.equal(checks.current(rooms.get(other.id).record),null);
 now+=899999;
 await checks.tick();
 assert.equal(writes,1);
 now++;
 await checks.tick();
 assert.equal(writes,2);
 assert.equal(checks.current(rooms.get(project.id).record).checkedAt,now);
 assert.deepEqual(project,original);
 const many=Array.from({length:330},(_,i)=>({...attachment,id:'file_'+i}));
 const report=auditAiRules(project,many,now);
 assert.equal(report.total,330);
 assert.equal(report.issues.length,300);
});

test('local schedules persist independently, skip unsaved projects and recheck overdue work on reopening',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1800000000000});
 const store=new Map();
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)}});
 t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;});
 const session={authoritative:make(),status:'local',activeLocalProjectId:'p1',storageKey:key=>key,
  localRepository:{listAssetMetadata:async()=>[attachment]}};
 const checks=localAiChecks(session);
 await checks.tick();
 assert.equal(checks.last().total,0);
 const last=checks.last().checkedAt;
 session.activeLocalProjectId='p2';
 assert.equal(checks.last(),null);
 session.activeLocalProjectId='p1';
 assert.equal(localAiChecks(session).last().checkedAt,last);
 session.authoritative.pages[2].summary='';
 t.mock.timers.tick(899999);
 await checks.tick();
 assert.equal(checks.last().checkedAt,last);
 session.status='local-unsaved';
 t.mock.timers.tick(1);
 await checks.tick();
 assert.equal(checks.last().checkedAt,last);
 session.status='local';
 const reopened=localAiChecks(session);
 await reopened.tick();
 assert.equal(reopened.last().checkedAt,last+900000);
 assert.equal(reopened.last().issues[0].code,'summary');
});

test('write limits are optional, deterministic, validated and rejected by incompatible servers',async()=>{
 const {incompatibleWrite}=await import('../public/core/project-capabilities.js');
 const limits=writeLimits=>normalizeAiRules({...rules,writeLimits});
 assert.deepEqual(limits({maxTags:0,tagMode:'open'}),rules);
 const configured=limits({maxTags:3,tagMode:'list',allowedTags:[' 角色 ','GPU'],blockedTerms:['测试占位'],requiredHeadings:['结论']});
 assert.deepEqual(normalizeAiRules(configured),configured);
 assert.deepEqual(configured.writeLimits.allowedTags,['角色','GPU']);
 assert.match(incompatibleWrite({version:'1.28.21',features:['aiRules','duplicateCheck']},[{kind:'project:ai-rules',rules:configured}]),/标签与正文/);
 for(const value of [null,[],{maxTags:13},{maxTags:2.5},{tagMode:'list'},{tagMode:'invalid'},{allowedTags:['测试']},
  {tagMode:'list',allowedTags:['ＧＰＵ','Gpu']},{tagMode:'list',allowedTags:['长'.repeat(33)]},
  {blockedTerms:['']},{blockedTerms:['A','a']},{blockedTerms:['a\nb']},{requiredHeadings:['  ']},
  {eval:'bad'},{requirePaths:1}]){
   assert.throws(()=>limits(value),{code:'INVALID_AI_RULES'});
 }
 assert.throws(()=>normalizeAiRules({version:1,writeLimits:{requirePaths:true}}),/必备目录/);
});

test('AI cannot introduce tags within a batch, from archived pages or outside its readable scope',()=>{
 const before=make();
 before.aiRules=normalizeAiRules({version:1,writeLimits:{tagMode:'existing',maxTags:2}});
 before.pages[0].tags=['GPU','模型'];
 before.pages[1].tags=['隐藏'];
 before.pages.push(createPage('旧页',{id:'old',archived:true,tags:['过期']}));
 const scope=visibleProject(before,{base:'deny',pages:{root:'editor'}});
 const after=structuredClone(before);
 const page=createPage('新文档',{id:'new_page',tags:['Ｇｐｕ','模型']});
 after.pages.push(page);
 const check=()=>enforceAiWrite(before,after,[],scope);
 assert.doesNotThrow(check);
 for(const tags of [['隐藏'],['过期'],['新标签'],['GPU','gpu'],['GPU','模型','隐藏'],[' ']]){
   page.tags=tags;
   assert.throws(check,{code:'AI_RULE_VIOLATION'});
 }
 page.tags=['新增'];after.pages[0].tags=['新增'];
 assert.throws(check,/复用写入前/);
 page.tags=[];after.pages[0].tags=['GPU'];
 assert.doesNotThrow(check);
});

test('tag limits preserve original labels on body-only edits, reports still include historical violations',()=>{
 const before=make();
 before.aiRules=normalizeAiRules({version:1,writeLimits:{maxTags:1,tagMode:'list',allowedTags:['GPU']}});
 before.pages[2].tags=['老标签','历史标签'];
 const after=structuredClone(before);
 after.pages[2].summary='更新摘要';
 assert.doesNotThrow(()=>enforceAiWrite(before,after));
 assert.deepEqual(issues(after).map(v=>v.code),['tags.limit','tags.allowed']);
 after.pages[2].tags=['未经允许'];
 assert.throws(()=>enforceAiWrite(before,after),/指定清单/);
 after.pages[2].tags=['ｇＰＵ'];
 assert.doesNotThrow(()=>enforceAiWrite(before,after));
});

test('AI headings use real Markdown sections, structural pages cannot hide blocked text, strict paths allow batch repair',()=>{
 const before=make();
 before.aiRules=normalizeAiRules({version:1,rootTitles:['开发'],requiredPaths:['开发/交付','开发/验收'],
   writeLimits:{requiredHeadings:['结论','交付记录'],blockedTerms:['TODO','.*'],requirePaths:true}});
 const after=structuredClone(before);
 after.pages[2].blocks=[createBlock('heading',{content:'结论'}),createBlock('markdown',{content:'## **交付记录**\n已提交。'})];
 const check=()=>enforceAiWrite(before,after);
 assert.throws(check,/同一批操作.*开发\/验收/);
 after.pages.push(createPage('验收',{parentId:'root',id:'accept'}));
 assert.doesNotThrow(check);
 for(const text of ['交付记录','> ## 交付记录','~~~\n## 交付记录\n~~~','$$\n## 交付记录\n$$']){
   after.pages[2].blocks[1].content=text;
   assert.throws(check,/补齐正文章节标题/);
 }
 after.pages[2].blocks[1].content='交付记录\n---\n已提交。';
 assert.doesNotThrow(check);
 for(const field of ['title','summary','tags','blocks']){
   const draft=structuredClone(after);
   draft.pages[0][field]=field==='tags'?['TｏDO']:field==='blocks'?[createBlock('image',{caption:'TOdo'})]:'ｔｏＤＯ';
   assert.ok(issues(draft).some(issue=>issue.code==='content.term'));
   assert.throws(()=>enforceAiWrite(before,draft),{code:'AI_RULE_VIOLATION'});
 }
 after.pages[0].blocks=[createBlock('markdown',{content:'目录也有正文'})];
 assert.throws(check,/补齐正文章节标题/);
 after.pages[0].blocks=[];
 after.pages.push(createPage('纯图表',{parentId:'root',blocks:[createBlock('diagram')]}),
  createPage('表格',{parentId:'root',kind:'smartTable'}));
 assert.doesNotThrow(check);
});

test('navigation-only directories can be created but authored prose must meet the summary and body rules first',()=>{
 const before=make();
 before.aiRules=normalizeAiRules({...rules,writeLimits:{maxTags:1,requiredHeadings:['交付物']}});
 const after=structuredClone(before);
 after.pages[0].blocks=[createBlock('markdown',{content:'本周提交了原型。'})];
 after.pages[0].tags=['甲','乙'];
 assert.throws(()=>enforceAiWrite(before,after,[attachment]),/缺少页面摘要/);
 after.pages[0].summary='本周交付';
 assert.throws(()=>enforceAiWrite(before,after,[attachment]),/补齐正文章节/);
 after.pages[0].blocks[0].content='## 交付物\n本周提交了原型。';
 assert.throws(()=>enforceAiWrite(before,after,[attachment]),/最多 1 个标签/);
 after.pages[0].tags=[];
 assert.doesNotThrow(()=>enforceAiWrite(before,after,[attachment]));
});

test('long writing standards stay first, preview summaries are bounded and restricted views omit private rules',async()=>{
 const {editingGuide}=await import('../public/core/editing-guide.js');
 const before=make();
 const instructions='规范'.repeat(2998)+'最后一条';
 before.aiRules=normalizeAiRules({version:1,instructions});
 const after=structuredClone(before);
 for(let i=0;i<14;i++){
   after.pages.push(createPage('方案'+i,{id:'plan_'+i,parentId:root.id,
     blocks:[createBlock('markdown',{content:'## API\n说明\n## 依据\n## API\n结果'})]}));
 }
 const guide=editingGuide(after,before);
 assert.deepEqual(Object.keys(guide).slice(0,2),['priority','aiRules']);
 assert.equal(guide.aiRules.instructions,instructions);
 assert.equal(guide.review.total,14);
 assert.equal(guide.review.omitted,4);
 assert.equal(guide.review.items.length,10);
 assert.deepEqual(guide.review.items[0].headings,['API','依据','API']);
 const scope={base:'deny',pages:{task:'editor'}};
 const limited=editingGuide(visibleProject(after,scope),visibleProject(before,scope));
 assert.equal(limited.aiRules,undefined);
 assert.equal(limited.review,undefined);
 assert.doesNotMatch(JSON.stringify(limited),/最后一条|方案0/);
});
