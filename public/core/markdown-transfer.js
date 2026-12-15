import {createPage, createBlock} from './wiki.js';
import {emptyGraph, makeId} from './graph.js';
import {previewStamp, MARKDOWN_MEDIA_WARNING} from './wiki-markdown.js';
import {validateProject, LIMITS} from './operations.js';
import {withResourcePayload} from './resource-references.js';

const transferHeader=/^# ([^\n]*)\n\n<!-- linkweave:transfer (\{[^\n]*\}) -->/;
export const isTransfer = source=>transferHeader.test(source);
const check=(ok,message='Markdown 资料快照不完整或格式无效，导入已取消。')=>{if(!ok)throw new Error(message);};
function parse(raw){
  const value=JSON.parse(raw);
  function visit(entry,depth){
    check(depth<=80,'Markdown 元数据嵌套过深。');
    for(const key in entry){
      if(!Object.hasOwn(entry,key))continue;
      check(!['__proto__','prototype','constructor'].includes(key),'Markdown 元数据含有不安全的字段。');
      if(entry[key] && typeof entry[key]==='object')visit(entry[key],depth+1);
    }
  }
  visit(value,0);
  return value;
}

export function transferProjectId(source){
  const id=parse(transferHeader.exec(source)[2]).projectId;
  check(id===undefined || typeof id==='string' && /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(id));
  return id;
}

function read(source,{exportedText,headingText,readEditedBlock,warnings}){
  const [line,heading,json]=transferHeader.exec(source);
  const header=parse(json);
  const {key,mode,title}=header;
  check(header.projectId===undefined || typeof header.projectId==='string' && /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(header.projectId));
  check([header.sources,header.pages,header.blocks].every(n=>Number.isInteger(n)&&n>=0) &&
    header.sources<=LIMITS.resources+LIMITS.documents && header.pages<=LIMITS.pages && header.blocks<=header.pages*LIMITS.blocks);
  check(header.version===2 && ['page','resource','project'].includes(mode) && typeof title==='string' &&
    typeof key==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(key));
  const sections=[];
  // Recognize only the per-export boundary. Even a Markdown sample containing
  // a complete earlier export or an unclosed fence remains ordinary content.
  const marker=new RegExp('^<!-- linkweave:(source|page|block|home) ({"key":"'+key+'",[^\\n]*}) -->$','gm');
  for(const match of source.matchAll(marker)){
    check(sections.length<header.sources+header.pages+header.blocks+(header.home?1:0));
    sections.push({kind:match[1],metadata:parse(match[2]),start:match.index,end:match.index+match[0].length});
  }
  check(sections.length);
  const preamble=source.slice(line.length,sections[0].start).trim();
  const warning=header.media?MARKDOWN_MEDIA_WARNING:'';
  if(header.description){
    const suffix=warning?'\n\n'+warning:'';
    check(preamble.endsWith(suffix) && previewStamp(preamble.slice(0,preamble.length-suffix.length))===header.description,
      '来源记录已被修改，请保留导出时的记录。');
  }else check(preamble===warning);
  if(header.media)warnings.add(MARKDOWN_MEDIA_WARNING.slice(2));
  const pages=[],resources=[],documents=[];
  let count=0,page,home;
  for(const [i,{kind,metadata,end}] of sections.entries()){
    if(Object.hasOwn(metadata,'snapshot')){
      const {snapshot,...stored}=metadata;
      check(snapshot===previewStamp(JSON.stringify(stored)),'Markdown 结构化快照已被修改，导入已取消。请保留原始格式注释或单独导入可见正文。');
    }
    const last=i===sections.length-1;
    const body=source.slice(end,last?source.length:sections[i+1].start).replace(/^\n\n/,'').replace(last?/\n$/:/\n\n$/,'');
    const changed=previewStamp(body)!==metadata.preview;
    if(kind==='source'){
      check(!page && !home && !!metadata.resource!==!!metadata.document);
      check(!changed,'资料预览在外部已修改，未使用旧快照。请将修改部分单独保存为普通 Markdown 导入。');
      if(metadata.resource)resources.push(metadata.resource);
      else documents.push(metadata.document);
    }else if(kind==='home'){
      check(mode==='project' && metadata.home && !page && !home);
      check(!changed,'首页内容在外部已修改，未使用旧快照。请先单独保存修改的正文。');
      home=metadata.home;
    }else if(kind==='page'){
      check(metadata.page && !Object.hasOwn(metadata.page,'blocks') && pages.length<header.pages);
      const item=metadata.page;
      page=createPage(item.title,{...item,blocks:[]});
      if(changed){
        check(mode==='page' && (!item.kind || item.kind==='document') && !body.includes('\n') && body.length<=1000,
          '页面摘要或资料预览在外部已修改，未使用旧快照。请将修改部分单独保存为普通 Markdown 导入。');
        page.summary=body ? headingText(body) : '';
      }
      pages.push(page);
    }else{
      check(page && metadata.block && ++count<=LIMITS.blocks*LIMITS.pages && page.blocks.length<LIMITS.blocks);
      const block=metadata.block;
      check(typeof block.type==='string');
      if(!block.resourceId && !block.unconfigured && ['spreadsheet','plot','smartTable'].includes(block.type))
        check(block[block.type==='spreadsheet'?'workbook':block.type],'内容块缺少完整资料快照。');
      if(block.type==='markdown'){
        const caption=block.caption?'_'+exportedText(block.caption)+'_':'';
        const content=caption && body===caption?'':caption && body.endsWith('\n\n'+caption)?body.slice(0,-caption.length-2):body;
        // Only restore original CRLFs if they describe the same visible text.
        if(typeof block.content!=='string' || block.content.replace(/\r\n?/g,'\n')!==content)block.content=content;
        if(changed && caption && body!==caption && !body.endsWith('\n\n'+caption))block.caption='';
      }else if(changed){
        check(['heading','code','callout'].includes(block.type) && !block.resourceId,
          '内容块预览在外部已修改，未使用旧快照。请将修改部分单独保存为普通 Markdown 导入。');
        Object.assign(block,readEditedBlock(block,body));
      }
      // Do not hydrate references until the entire batch has passed validation.
      page.blocks.push(block.resourceId ? block : createBlock(block.type,block));
    }
  }
  check(resources.length+documents.length===header.sources,'资料快照缺失或重复，请检查表格、图表和扩展资料快照。');
  check(!!home===!!header.home);
  check(count===header.blocks && pages.length===header.pages);
  if(mode==='page'){
    check(pages.length===1);
    const links=[pages[0],...pages[0].blocks];
    check(resources.every(r=>links.some(link=>link.resourceId===r.id)) &&
      documents.every(d=>links.some(link=>link.docId===d.id)),'单页文件中含有未引用的资料快照。');
  }
  if(mode==='resource')check(!pages.length && header.sources===1);
  if(heading!==exportedText(title)){
    check(mode!=='project','导出标题已修改，无法将其用于现有项目。');
    const newTitle=headingText(heading);
    if(mode==='page')pages[0].title=newTitle;
    else (resources[0]||documents[0]).name=newTitle;
    warnings.add('已采用外部修改后的标题。');
  }
  return {mode,projectId:header.projectId,pages,resources,documents,home};
}

/** Normalize the transfer using the same validators as a saved project. The
 * temporary empty canvas is needed only by the validator, never imported. */
export function readTransfers(sources,current,helpers){
  const pages=[],resources=new Map(),documents=new Map();
  const inputs=sources.map(source=>read(source,helpers));
  check(new Set(inputs.map(input=>input.projectId)).size===1,'不同项目的资料请分批导入，避免同名引用错误关联。');
  function merge(map,list){
    for(const item of list){
      const previous=map.get(item.id);
      check(!previous || JSON.stringify(previous)===JSON.stringify(item),'同一资料有不同版本，请分别导入。');
      map.set(item.id,item);
    }
  }
  for(const input of inputs){
    merge(resources,input.resources);
    merge(documents,input.documents);
    pages.push(...input.pages);
  }
  const homes=inputs.map(input=>input.home).filter(Boolean);
  const home=homes.length===1 ? homes[0] : undefined;
  if(homes.length>1)helpers.warnings.add('包含多个首页，已跳过首页替换。');
  const ids=new Set(pages.map(item=>item.id));
  for(const page of pages){
    if(page.parentId && !ids.has(page.parentId)){
      page.parentId=null;
      helpers.warnings.add('未包含上级页面，已将页面放到项目根目录。');
    }
  }
  const placeholder={id:makeId('doc'),name:'空白',graph:emptyGraph(),source:'',mode:'graph'};
  const clean=validateProject({id:current.id,name:current.name,createdAt:current.createdAt,updatedAt:current.updatedAt,revision:0,
    home,pages,resources:[...resources.values()],documents:documents.size?[...documents.values()]:[placeholder]},{compact:true});
  clean.hasHome=!!home;
  if(!documents.size)clean.documents=[];
  // Keep the historical detached single-embedding behavior. Repeated references
  // and grouped exports instead share a single newly allocated canonical source.
  if(inputs.length===1 && inputs[0].mode==='page' && !clean.pages[0].resourceId){
    const blocks=clean.pages[0].blocks;
    clean.resources=clean.resources.filter(resource=>{
      const refs=blocks.filter(block=>block.resourceId===resource.id);
      if(refs.length!==1 || resource.type==='extension')return true;
      Object.assign(refs[0],withResourcePayload(refs[0],resource));
      delete refs[0].resourceId;
      return false;
    });
  }
  for(const resource of clean.resources){
    if(resource.extension?.assetIds.length)helpers.warnings.add('Markdown 只保留扩展资料附件的引用，完整迁移请使用工程 ZIP。');
    if(resource.board?.elements.some(e=>e.kind==='media'))helpers.warnings.add('Markdown 只保留白板媒体的引用，完整迁移请使用工程 ZIP。');
  }
  return clean;
}
