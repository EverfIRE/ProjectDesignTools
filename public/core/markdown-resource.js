import {sha256Bytes} from './portable-archive.js';
import {applyOperations,LIMITS} from './operations.js';
import {createBlock} from './wiki.js';
import {importMarkdown,importMarkdownGroup} from './wiki-import.js';
import {isTransfer} from './markdown-transfer.js';

const key=name=>name.normalize('NFKC').trim().toLowerCase();
const clean=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');

// The hash identifies the imported file, never a second editable copy.
// Re-opening the same source keeps the project's more recent changes.
export function planMarkdownResources(files,project,{targetPageId,afterId,layoutGeneratedGraphs=false}={}){
  if(!Array.isArray(files)||!files.length||files.length>LIMITS.pages)throw Error('请选择 1 到 500 个 Markdown 文件。');
  if(files.some(file=>typeof file?.text!=='string'||typeof file.name!=='string'||!file.name.trim()))
    throw Error('请提供 Markdown 文件名和文本内容。');
  if(afterId&&!targetPageId)throw Error('指定插入位置时请选择目标页面。');
  const target=targetPageId&&project.pages.find(p=>p.id===targetPageId&&!p.archived);
  if(targetPageId&&(!target||target.kind&&target.kind!=='document'||afterId&&!target.blocks.some(b=>b.id===afterId)))
    throw Error('请选择可用的普通页面和插入位置。');
  // Project and dedicated-page snapshots have their own identity and ID remapping.
  const snapshots=files.filter(f=>isTransfer(clean(f.text)));
  if(snapshots.length&&snapshots.length!==files.length)
    throw Error('请选择同一类文件。络简导出的快照和普通 Markdown 请分批导入。');
  if(snapshots.length){
    const imported=importMarkdownGroup(files,project);
    if(targetPageId)throw Error('络简导出的快照请先从项目资料导入，再从资料库引用。');
    return imported;
  }
  const ops=[],pages=[],documents=[],resources=[],warnings=new Set(),conflicts=new Set(),references=new Map();
  const conflictDetails=new Map(),byName=new Map();
  function index(page){
    if(!page.markdownFile)return;
    const name=key(page.markdownFile.name);
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(page);
  }
  project.pages.forEach(index);
  project.documents.forEach(index);
  const remember=item=>references.set((item.graph?'doc:':'page:')+item.id,item);
  let current=project,bytes=0;
  for(const file of files){
    const name=file.name,source=clean(file.text);
    const encoded=new TextEncoder().encode(source);
    if((bytes+=encoded.length)>LIMITS.projectBytes)throw Error('Markdown 文件合计不能超过 8 MiB。');
    const sha256=sha256Bytes(encoded);
    const same=byName.get(key(name))??[];
    const existing=same.find(p=>!p.archived&&p.markdownFile.sha256===sha256);
    if(existing){remember(existing);continue;}
    if(same.length)conflicts.add(name);
    const plan=importMarkdown(source,name,current,{layoutGeneratedGraphs});
    const pageOp=plan.ops.find(op=>op.kind==='page:add');
    if(!pageOp||pageOp.page.kind&&pageOp.page.kind!=='document')
      throw Error('专用页面请使用页面导入。');
    // A single diagram needs only its canvas. Keep any accompanying text or
    // ordered collection of diagrams on a normal editable page.
    const {page:article}=pageOp;
    const graphOnly=plan.documents.length===1&&article.blocks.length===1&&article.blocks[0].type==='diagram'
      &&article.blocks[0].docId===plan.documents[0].id&&!article.blocks[0].caption&&!article.summary&&!article.tags?.length;
    if(graphOnly){
      const graph=plan.documents[0];
      graph.name=article.title.slice(0,120);
      graph.markdownFile={name,sha256};
      plan.ops=plan.ops.filter(op=>op!==pageOp);
    }else article.markdownFile={name,sha256};
    current=applyOperations(current,plan.ops);
    const item=graphOnly?current.documents.find(d=>d.id===plan.documents[0].id):current.pages.find(p=>p.id===article.id);
    if(same.length)conflictDetails.set(item.id,same.map(p=>({id:p.id,title:p.title??p.name,archived:p.archived,vault:!!p.vault})));
    index(item);
    remember(item);
    if(!graphOnly)pages.push(item);
    ops.push(...plan.ops);
    documents.push(...plan.documents);resources.push(...plan.resources);
    plan.warnings.forEach(w=>warnings.add(w));
  }
  if(target){
    for(const item of references.values()){
      if(!item.graph&&item.id===targetPageId)throw Error('无法将 Markdown 文档引用到自身。');
      const block=item.graph?createBlock('diagram',{docId:item.id}):createBlock('pageLink',{pageId:item.id});
      ops.push({kind:'block:add',pageId:targetPageId,block,...(afterId?{afterId}:{})});
      afterId=block.id;
    }
  }
  applyOperations(project,ops);
  const graphIds=new Set(current.documents.map(d=>d.id));
  const graphsFor=item=>item.graph?[item.id]:item.blocks.filter(b=>b.type==='diagram'&&graphIds.has(b.docId)).map(b=>b.docId);
  const documentIds=[...new Set([...references.values()].flatMap(graphsFor))];
  const firstDocumentId=graphsFor(references.values().next().value)[0];
  return {ops,pages,documents,resources,conflicts:[...conflicts],conflictDetails,warnings:[...warnings],references:[...references.values()],
    targetPageId,documentIds,firstDocumentId,revision:project.revision};
}
