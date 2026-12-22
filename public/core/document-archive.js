// Long-term storage is independent of the legacy archived (trash) flag.
// A compact page only contains references to shared originals. Never copy them.
import {deflateSync,inflateSync} from './archive-codec.js';
import {validateDeflate} from './mindmap-deflate.js';
import {sha256Bytes} from './portable-archive.js';

const limit=8*1024*1024;
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
function check(ok){
  if(!ok)throw new Error('文档归档损坏或超出大小限制，无法读取。请使用完整备份恢复。');
}
function encode(bytes){
  let binary='';
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  return btoa(binary);
}

export function packPage(page,at){
  const {summary,tags,blocks,paragraphAuthors}=page;
  const raw=encoder.encode(JSON.stringify({summary,tags,blocks,paragraphAuthors}));
  check(raw.length<=limit);
  const bytes=deflateSync(raw,{level:9});
  page.vault={format:'deflate-v1',at,size:raw.length,bytes:bytes.length,checksum:sha256Bytes(raw),data:encode(bytes)};
  delete page.paragraphAuthors;
  Object.assign(page,{archived:true,summary:'',tags:[],blocks:[]});
}

export function unpackPage(page){
  const v=page.vault;
  check(page.archived && v?.format==='deflate-v1' && Number.isSafeInteger(v.size) && v.size>0 && v.size<=limit &&
    Number.isSafeInteger(v.bytes) && v.bytes>0 && v.bytes<=limit && typeof v.data==='string' && v.data.length===4*Math.ceil(v.bytes/3));
  let body;
  try{
    const bytes=Uint8Array.from(atob(v.data),char=>char.charCodeAt(0));
    check(bytes.length===v.bytes);
    validateDeflate(bytes,v.size);
    const raw=inflateSync(bytes,{out:new Uint8Array(v.size)});
    check(sha256Bytes(raw)===v.checksum);
    body=JSON.parse(decoder.decode(raw));
  }catch{check(false);}
  check(typeof body?.summary==='string'&&Array.isArray(body.tags)&&Array.isArray(body.blocks));
  const {vault,...metadata}=page;
  return {...metadata,archived:false,summary:body.summary,tags:body.tags,blocks:body.blocks,
    ...(body.paragraphAuthors!==undefined?{paragraphAuthors:body.paragraphAuthors}:{})};
}

export function archiveInfo({format,at,size,bytes}){return {format,at,size,bytes};}
export function archiveDirectory(project,before){
  // A restore preview must not return the body before the restore commits.
  const pending=new Map(before?.pages?.filter(p=>p.vault).map(p=>[p.id,p]));
  if(!pending.size&&!project.pages?.some(page=>page.vault))return project;
  return {...project,pages:project.pages.map(current=>{
    const page=pending.get(current.id)??current;
    return page.vault?{...page,vault:archiveInfo(page.vault)}:page;
  })};
}

// Only storage/transfer code uses these temporary bodies. They never enter
// reading, search, export-to-Markdown or AI projections.
export function withArchivedBodies(project){
  if(!project.pages?.some(page=>page.vault))return project;
  return {...project,pages:project.pages.map(page=>page.vault?unpackPage(page):page)};
}
export function repackArchives(source,changed){
  for(const [i,page] of (source.pages??[]).entries())if(page.vault)packPage(changed.pages[i],page.vault.at);
  return changed;
}

// All transports use the same metadata-only result, after permission filtering.
export const ARCHIVE_QUERY_SCHEMA={type:'object',additionalProperties:false,properties:{
  query:{type:'string',maxLength:160},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100},
}};
export function listArchives(project,{query='',offset=0,limit=30}={}){
  if(typeof query!=='string'||query.length>160||!Number.isSafeInteger(offset)||offset<0||
     !Number.isSafeInteger(limit)||limit<1||limit>100)throw Object.assign(Error('归档查询参数无效'),{code:'INVALID_ARGUMENT'});
  const match=query.trim().toLowerCase();
  const pages=project.pages.filter(page=>page.vault&&page.title.toLowerCase().includes(match))
    .sort((a,b)=>Date.parse(b.vault.at)-Date.parse(a.vault.at)||a.id.localeCompare(b.id));
  const items=pages.slice(offset,offset+limit).map(({id,title,parentId,kind,vault})=>({
    id,title,parentId,kind:kind??'document',at:vault.at,bytes:vault.bytes,size:vault.size,
  }));
  return {items,total:pages.length,nextOffset:offset+items.length<pages.length?offset+items.length:null};
}
