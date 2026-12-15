import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMindmapImport } from '../public/mindmap-operations.js';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { createNode, emptyGraph } from '../public/core/graph.js';

const now='2026-11-04T12:00:00.000Z';
function original(){return validateProject({id:'TEST',name:'已有项目',revision:2,createdAt:now,updatedAt:now,pages:[],documents:[{
 id:'doc_existing',name:'当前图',mode:'graph',source:'',graph:{...emptyGraph(),nodes:[createNode('已有甲',0,0,{id:'n_a'}),createNode('已有乙',300,0,{id:'n_b'})],edges:[{id:'e_existing',source:'n_a',target:'n_b',sourcePort:'bottom',targetPort:'top',label:'手动连线',direction:'forward',style:'solid'}]}
}]});}
function parsed(){return{documents:[{id:'doc_existing',name:'导入脑图',mode:'graph',source:'',graph:{...emptyGraph(),nodes:[createNode('中心主题',0,0,{id:'n_a'}),createNode('分支',300,0,{id:'n_b'})],edges:[{id:'e_existing',source:'n_a',target:'n_b',sourcePort:'right',targetPort:'left',label:'',direction:'forward',style:'solid'}],groups:[{id:'g',label:'分组',color:'blue',nodeIds:['n_a','n_b']}]}}],warnings:[{code:'STYLE_OMITTED',message:'原软件样式没有转换。'}]};}

test('mindmap file import adds distinct documents atomically and preserves original project and warnings',()=>{
 const project=original(),before=structuredClone(project),incoming=parsed();
 incoming.documents.push({...structuredClone(incoming.documents[0]),id:'sheet_b',name:'第二张脑图'});
 const plan=prepareMindmapImport(project,incoming),next=applyOperations(project,plan.ops);
 assert.deepEqual(project,before);assert.deepEqual(next.documents[0],before.documents[0]);
 assert.equal(plan.documents.length,2);assert.equal(next.documents.length,3);
 assert.equal(new Set(next.documents.map(d=>d.id)).size,3);
 assert.equal(plan.result.documentIds.length,2);assert.deepEqual(plan.result.warnings,incoming.warnings);
 assert.equal(next.documents[1].graph.nodes[0].label,'中心主题');
});

test('pasting a mindmap remaps identities and positions while preserving existing nodes and fixed pins',()=>{
 const project=original(),old=structuredClone(project.documents[0].graph);
 const plan=prepareMindmapImport(project,parsed(),{targetDocumentId:'doc_existing',position:{x:900,y:450}});
 assert.equal(plan.ops.length,1);assert.equal(plan.ops[0].kind,'graph:replace');
 const next=applyOperations(project,plan.ops).documents[0].graph;
 assert.deepEqual(next.nodes.slice(0,2),old.nodes);assert.deepEqual(next.edges[0],old.edges[0]);
 assert.equal(next.nodes.length,4);assert.equal(next.edges.length,2);
 assert.ok(plan.result.nodeIds.every(id=>!old.nodes.some(n=>n.id===id)));
 const added=next.nodes.filter(n=>plan.result.nodeIds.includes(n.id));
 const x1=Math.min(...added.map(n=>n.x)),x2=Math.max(...added.map(n=>n.x+n.width));
 const y1=Math.min(...added.map(n=>n.y)),y2=Math.max(...added.map(n=>n.y+n.height));
 assert.equal((x1+x2)/2,900);assert.equal((y1+y2)/2,450);
 assert.ok(plan.result.nodeIds.includes(next.edges[1].source));assert.ok(plan.result.nodeIds.includes(next.edges[1].target));
 assert.equal(next.edges[1].sourcePort,'right');assert.deepEqual(next.groups[0].nodeIds,plan.result.nodeIds);
 plan.ops[0].graph.nodes[0].label='调用方调整试运行结果';
 assert.equal(project.documents[0].graph.nodes[0].label,old.nodes[0].label,'a planned graph must not alias the live project');
});

test('wiki mindmap import can add a readable page whose diagram blocks point to the new documents',()=>{
 const project=original(),plan=prepareMindmapImport(project,parsed(),{pageTitle:'项目脑图'}),next=applyOperations(project,plan.ops,{actor:'导入员'});
 assert.equal(next.pages.length,1);assert.equal(next.pages[0].title,'项目脑图');assert.equal(next.pages[0].updatedBy,'导入员');
 assert.equal(next.pages[0].blocks.find(b=>b.type==='diagram').docId,plan.result.documentIds[0]);
 assert.deepEqual(plan.result.pageIds,[next.pages[0].id]);
 assert.throws(()=>prepareMindmapImport(project,parsed(),{targetDocumentId:'doc_existing',pageTitle:'不明确的导入'}),/页面|新图表/);
});

test('invalid target, oversized graph and multi-sheet paste fail before changing any project data',()=>{
 const project=original(),before=structuredClone(project),two=parsed();two.documents.push({...structuredClone(two.documents[0]),id:'second'});
 assert.throws(()=>prepareMindmapImport(project,two,{targetDocumentId:'doc_existing'}),/一张|单张/);
 assert.throws(()=>prepareMindmapImport(project,parsed(),{targetDocumentId:'missing'}),/不存在/);
 const overflow=parsed();overflow.documents[0].graph.nodes=Array.from({length:2000},(_,i)=>createNode(String(i),i,0,{id:`large_${i}`}));overflow.documents[0].graph.edges=[];overflow.documents[0].graph.groups=[];
 assert.throws(()=>prepareMindmapImport(project,overflow,{targetDocumentId:'doc_existing'}),/节点|数量/);
 assert.throws(()=>prepareMindmapImport(project,parsed(),{targetDocumentId:'doc_existing',position:{x:Infinity,y:0}}),/位置|坐标/);
 const text=structuredClone(project);text.documents[0].mode='text';text.documents[0].source='sequenceDiagram\nA->>B: Hi';
 assert.throws(()=>prepareMindmapImport(text,parsed(),{targetDocumentId:'doc_existing'}),/源码|图形/);
 assert.deepEqual(project,before);
});
