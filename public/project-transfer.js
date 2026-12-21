import {withArchivedBodies,repackArchives} from './core/document-archive.js';
import {AI_RULES_FILE, aiRulesFileText} from './core/ai-rules.js';
import {modelNoteMedia} from './core/model-notes.js';
import {rewriteFolderImages} from './local-project-images.js';
import { APP_VERSION } from './core/app-version.js';
import {validateProject} from './core/operations.js';
import {compactProject} from './core/resources.js';
import {extensionAssetIds,rewriteExtensionAssetIds} from './core/extension-resource.js';
import {bundledAssetPath} from './core/wiki-url.js';
import {serializeMermaid} from './core/graph.js';
import {pageToMarkdown} from './wiki-render.js';
import {markdownDestinations,rewriteMarkdownDestinations} from './core/media-markdown.js';
import {createPortableZip,openPortableZip,sha256Bytes} from './core/portable-archive.js';
import {createProjectImportTransport} from './project-import.js';
import {LARGE_TRANSFER_RESULT_MS} from './core/project-transfer-deadlines.js';
import {smartTableMediaReferences, portableMediaReference, rewriteSmartTableMedia} from './core/smart-document-media.js';
import {archivedRenderingAssetIds, rewriteArchivedRenderingIds} from './core/render-archive.js';
import {materialResourceAssetIds, rewriteMaterialResourceIds} from './core/material-resource.js';
import {boardAssetError, rewriteBoardAssetIds} from './core/visual-board.js';
import {PROJECT_ASSET_MIME_EXTENSIONS, PROJECT_MEDIA_BYTES, PROJECT_MEDIA_LIMIT_LABEL, PROJECT_BACKUP_ARCHIVE_BYTES, isProjectAssetMime, isProjectAssetSize, projectAssetFileLimit, projectAssetMime, verifyProjectAssetBlob} from './core/project-asset-types.js';

const TYPES=PROJECT_ASSET_MIME_EXTENSIONS;
const ASSET=/^a_[a-f0-9]{32}$/;
const bad=message=>{throw new Error(message);};
const backupEntryLimit=path=>path===AI_RULES_FILE?32768:path.startsWith('media/')?projectAssetFileLimit(projectAssetMime(path)).bytes:undefined;
const assetId=()=>{const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return 'a_'+[...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');};
export function* contentBlocks(project){for(const page of project.pages||[])yield* page.blocks||[];for(const module of project.home?.modules||[])if(module.block)yield module.block;}
function collectProjectMedia(project) {
 project=withArchivedBodies(project);
 const rich = new Set(smartTableMediaReferences(project)), urls = new Set(rich);
 for (const block of contentBlocks(project)) {
  if (block.url) urls.add(block.url);
  for (const file of modelNoteMedia(block)) urls.add(file.url);
  if (['markdown', 'callout'].includes(block.type)) for (const url of markdownDestinations(block.content)) urls.add(url);
 }
 return { rich, urls };
}
export function mediaReferences(project){return [...collectProjectMedia(project).urls];}
export function rewriteProjectMedia(project,mapping,ids=new Map(),{richText=true}={}){
 const next=structuredClone(withArchivedBodies(project));
 rewriteExtensionAssetIds(next,ids);
 if (richText) rewriteSmartTableMedia(next,mapping);
 rewriteArchivedRenderingIds(next,ids);
 rewriteMaterialResourceIds(next,ids);
 rewriteBoardAssetIds(next,ids);
 for(const block of contentBlocks(next)){
  if (mapping.has(block.url)) block.url = mapping.get(block.url);
  for (const file of modelNoteMedia(block)) if (mapping.has(file.url)) file.url = mapping.get(file.url);
  if (['markdown','callout'].includes(block.type)) block.content=rewriteMarkdownDestinations(block.content,mapping);
  if (ids.has(block.assetId)) block.assetId=ids.get(block.assetId);
 }
 return repackArchives(project,next);
}
function checkAsset(asset){if(!ASSET.test(asset.id)||!isProjectAssetMime(asset.mime)||!(asset.blob instanceof Blob)||!isProjectAssetSize(asset.mime,asset.blob.size)||asset.size!==asset.blob.size)bad('媒体名称、格式或大小无效');if(typeof asset.name!=='string'||!asset.name.trim()||asset.name.length>255||/[/\\\x00-\x1f\x7f]/.test(asset.name))bad('媒体文件名无效');}
async function checkSignature(blob, mime) {
 if (!await verifyProjectAssetBlob(blob, mime)) bad('媒体内容与文件格式不一致');
}

/** Produce exactly the existing server backup format, including its SHA-256 manifest. */
export async function prepareLocalBackup(bundle,{fetchImpl=fetch,onProgress=()=>{},signal}={}){
 const original=validateProject(bundle.project),assets=(bundle.assets||[]).map(a=>({...a})),mapping=new Map(),ids=new Map();let total=0;
 const byId=new Map();for(const asset of assets){checkAsset(asset);if(byId.has(asset.id))bad('媒体 ID 重复');byId.set(asset.id,asset);mapping.set('local-asset:'+asset.id,`/api/projects/${original.id}/assets/${asset.id}`);}
 for(const id of archivedRenderingAssetIds(original))if(!byId.has(id))bad('本地工程缺少引用的 归档渲染附件');
 for(const id of materialResourceAssetIds(original))if(!byId.has(id))bad('本地工程缺少引用的 材质原件、贴图或预览');
 const boardError=boardAssetError(original,id=>byId.get(id));
 if(boardError)bad('本地工程'+boardError);
 for(const id of extensionAssetIds(original))if(!byId.has(id))bad('本地工程缺少扩展资料的附件原件');
 const references = collectProjectMedia(original);
 for(const ref of references.urls){
  signal?.throwIfAborted();if(ref.startsWith('local-asset:')){const base=ref.split(/[?#]/,1)[0];if(!byId.has(base.slice(12)))bad('本地工程缺少引用的媒体，原工程未更改');mapping.set(ref,mapping.get(base)+ref.slice(base.length));continue;}
  const target = portableMediaReference(ref,{rich:references.rich.has(ref)});
  const path = target?.pathname ?? ref.split(/[?#]/, 1)[0], suffix = target?.suffix ?? ref.slice(path.length);
  if(target?.projectId)bad('本地工程仍引用服务器媒体，请先完整下载该服务器工程再迁移');
  if(!path.startsWith('/assets/'))continue;if(mapping.has(path)){mapping.set(ref,mapping.get(path)+suffix);continue;}
  const canonicalPath=bundledAssetPath(path);if(!canonicalPath)bad('内置媒体路径无效');
  if(mapping.has(canonicalPath)){mapping.set(ref,mapping.get(canonicalPath)+suffix);continue;}
  const mime=projectAssetMime(canonicalPath);if(!mime)bad('内置媒体格式不受支持');onProgress('正在收集工程媒体');
  const response=await fetchImpl(canonicalPath,{signal});if(!response.ok)bad('无法读取工程媒体：'+canonicalPath);const blob=await response.blob(),id=assetId(),name=canonicalPath.split('/').at(-1);const asset={id,name,mime,size:blob.size,blob};checkAsset(asset);assets.push(asset);byId.set(id,asset);mapping.set(canonicalPath,`/api/projects/${original.id}/assets/${id}`);mapping.set(ref,mapping.get(canonicalPath)+suffix);
 }
 const project=validateProject(rewriteProjectMedia(original,mapping,ids));const manifestAssets=[],entries=[];
 for(const asset of assets){total+=asset.size;if(total>PROJECT_MEDIA_BYTES)bad(`工程媒体超过 ${PROJECT_MEDIA_LIMIT_LABEL}`);await checkSignature(asset.blob,asset.mime);const path=`media/${asset.id}.${TYPES[asset.mime]}`;manifestAssets.push({id:asset.id,kind:'project',name:asset.name.trim(),mime:asset.mime,size:asset.size,sourceUrl:`/api/projects/${project.id}/assets/${asset.id}`,path});entries.push({path,blob:asset.blob});}
 const portable=new Map(manifestAssets.map(a=>[a.sourceUrl,'../'+a.path]));for(const ref of mediaReferences(project)){const path=ref.split(/[?#]/,1)[0];if(portable.has(path))portable.set(ref,portable.get(path)+ref.slice(path.length));}
 // The Markdown mirror's structured source still uses the canonical addresses in project.json.
 for(const page of project.pages)portable.set('#/page/'+page.id,page.id+'.md');
 entries.unshift({path:'project.json',blob:new Blob([JSON.stringify(compactProject(project))+'\n'])},{path:'README.md',blob:new Blob([`# 络简工程备份\n\n${project.name}\n\n在络简的“导入工程 ZIP”中恢复。project.json 与 manifest.json 保留完整页面、图表、表格、公式及媒体；密码不在备份中。\n`])});
 if(project.aiRules)entries.push({path:AI_RULES_FILE,blob:new Blob([aiRulesFileText(project.aiRules)],{type:'application/json'})});
 for(const page of project.pages)entries.push({path:`pages/${page.id}.md`,blob:new Blob([pageToMarkdown(page,project,
  {archive:true,rewriteLinks:body=>rewriteMarkdownDestinations(body,portable)})])});
 for(const doc of project.documents)entries.push({path:`diagrams/${doc.id}.mmd`,blob:new Blob([doc.mode==='text'?doc.source:serializeMermaid(doc.graph,{metadata:true})])});
 return createPortableZip(entries,{signal,maxBytes:PROJECT_BACKUP_ARCHIVE_BYTES,entryLimit:backupEntryLimit,onProgress:status=>onProgress(`正在打包 ${status.files} 个文件`),manifest:files=>({format:'linkweave-project-backup',version:1,appVersion:APP_VERSION,exportedAt:new Date().toISOString(),projectId:project.id,revision:project.revision,files,assets:manifestAssets,externalReferences:mediaReferences(project).filter(url=>/^https?:/i.test(url)).map(url=>({url,reason:'external-http'}))})});
}

export async function readProjectBackup(blob,{onProgress=()=>{},signal}={}){
 const zip=await openPortableZip(blob,{signal,maxBytes:PROJECT_BACKUP_ARCHIVE_BYTES,entryLimit:backupEntryLimit}),manifestEntry=zip.entries.get('manifest.json');if(!manifestEntry||manifestEntry.size>32*1024*1024)bad('缺少有效的备份清单');
 const manifest=JSON.parse(await (await zip.read('manifest.json')).text());if(manifest.format!=='linkweave-project-backup'||manifest.version!==1||!Array.isArray(manifest.files)||!Array.isArray(manifest.assets))bad('不是络简工程备份');
 const paths=new Map();for(const item of manifest.files){if(!item||typeof item.path!=='string'||paths.has(item.path)||!Number.isSafeInteger(item.size)||item.size<0||!/^[a-f0-9]{64}$/.test(item.sha256||''))bad('文件清单无效');paths.set(item.path,item);}
 if(zip.entries.size!==paths.size+1||[...zip.entries.keys()].some(p=>p!=='manifest.json'&&!paths.has(p)))bad('ZIP 包含未声明文件');
 if(!paths.has('project.json')||paths.get('project.json').size>8*1024*1024+1)bad('工程数据缺失或超过上限');
 const files=new Map();for(const [path,item] of paths){signal?.throwIfAborted();onProgress('正在校验 '+path);files.set(path,await zip.read(path,item));}
 const project=validateProject(JSON.parse(await files.get('project.json').text()));if(project.id!==manifest.projectId||project.revision!==manifest.revision)bad('备份清单与工程版本不一致');
 const expected=new Set(['project.json','README.md',...project.pages.map(p=>`pages/${p.id}.md`),...project.documents.map(d=>`diagrams/${d.id}.mmd`)]),mapping=new Map(),ids=new Map(),assets=[],used=new Set(),localIds=new Set();let total=0;
 if(project.aiRules){
  expected.add(AI_RULES_FILE);
  const digest=sha256Bytes(new TextEncoder().encode(aiRulesFileText(project.aiRules)));
  if(paths.get(AI_RULES_FILE)?.sha256!==digest)bad('AI_RULES.json 与工程规则不一致');
 }
 for(const item of manifest.assets){
  if(!item||!isProjectAssetMime(item.mime)||!['project','bundled'].includes(item.kind)||typeof item.id!=='string'||!(/^(a_|bundle_)[a-f0-9]{32}$/.test(item.id))||used.has(item.id)||item.path!==`media/${item.id}.${TYPES[item.mime]}`||paths.get(item.path)?.size!==item.size)bad('媒体清单无效');used.add(item.id);expected.add(item.path);
  if(item.kind==='project'&&item.sourceUrl!==`/api/projects/${project.id}/assets/${item.id}`||item.kind==='bundled'&&(!/^\/assets\/[\p{L}\p{N}_./-]+$/u.test(item.sourceUrl||'')||item.sourceUrl.split('/').some(p=>p==='.'||p==='..')))bad('媒体来源不属于该工程');
  let id=ASSET.test(item.id)?item.id:assetId();while(localIds.has(id))id=assetId();localIds.add(id);
  const asset={id,name:item.name,mime:item.mime,size:item.size,sha256:paths.get(item.path).sha256,blob:new Blob([files.get(item.path)],{type:item.mime})};checkAsset(asset);await checkSignature(asset.blob,item.mime);total+=asset.size;if(total>PROJECT_MEDIA_BYTES)bad(`媒体总量超过 ${PROJECT_MEDIA_LIMIT_LABEL}`);assets.push(asset);mapping.set(item.sourceUrl,'local-asset:'+id);ids.set(item.id,id);
 }
 if(expected.size!==paths.size||[...paths.keys()].some(p=>!expected.has(p)))bad('备份文件与工程目录不一致');
 for(const id of archivedRenderingAssetIds(project))if(!ids.has(id))bad('备份缺少引用的 归档渲染附件');
 for(const id of materialResourceAssetIds(project))if(!ids.has(id))bad('备份缺少引用的 材质原件、贴图或预览');
 const byId=new Map(manifest.assets.filter(asset=>asset.kind==='project').map(asset=>[asset.id,asset]));
 const boardError=boardAssetError(project,id=>byId.get(id));
 if(boardError)bad('备份'+boardError);
 for(const id of extensionAssetIds(project))if(!ids.has(id))bad('备份缺少扩展资料的附件原件');
 const references = collectProjectMedia(project);
 for (const ref of references.urls) {
  const target = portableMediaReference(ref,{rich:references.rich.has(ref)});
  if (!target) continue;
  if (target.localAssetId) bad('备份仍引用浏览器本地媒体，无法安全恢复');
  if (!mapping.has(target.pathname)) bad('备份缺少页面或智能表格引用的媒体');
  mapping.set(ref,mapping.get(target.pathname)+target.suffix);
 }
 return {project:validateProject(rewriteProjectMedia(project,mapping,ids)),assets,manifest};
}

async function jsonRequest(url,{method='GET',body,token,fetchImpl=fetch,timeout=300000}={}){
 const response=await fetchImpl(url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(timeout)});const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.message||result.error||'工程请求失败'),{code:result.code,status:response.status});return result;
}
export async function fetchServerBackup(room,{fetchImpl=fetch,onProgress=()=>{}}={}){
 const projectId=room.projectId;onProgress('正在打包服务器工程');const ticket=await jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/export-ticket`,{method:'POST',body:{},token:room.token,fetchImpl,timeout:LARGE_TRANSFER_RESULT_MS});
 const base=globalThis.location?.origin||'http://localhost',url=new URL(ticket.url,base);if(url.origin!==base||url.pathname!==`/api/projects/${projectId}/export`)bad('备份下载地址无效');
 const response=await fetchImpl(url.pathname+url.search,{signal:AbortSignal.timeout(LARGE_TRANSFER_RESULT_MS)});if(!response.ok)bad('下载服务器备份失败');return response.blob();
}
export async function deleteServerProject(room,project,{fetchImpl=fetch,requestId,expectedAssetIds}={}){
 return jsonRequest(`/api/projects/${encodeURIComponent(room.projectId)}`,{method:'DELETE',token:room.token,fetchImpl,body:{expectedRevision:project.revision,confirmName:project.name,requestId:requestId||'delete_'+assetId().slice(2),...(expectedAssetIds?{expectedAssetIds}:{})}});
}
async function verifyLocal(repository,id,source){const saved=await repository.exportBundle(id);if(JSON.stringify(saved.project.aiRules)!==JSON.stringify(source.project.aiRules)||JSON.stringify(saved.project.pages)!==JSON.stringify(source.project.pages)||JSON.stringify(saved.project.documents)!==JSON.stringify(source.project.documents)||JSON.stringify(saved.project.home)!==JSON.stringify(source.project.home)||JSON.stringify(saved.project.resources||[])!==JSON.stringify(source.project.resources||[])||saved.assets.length!==source.assets.length)bad('目标本地工程校验失败，源工程仍保留');for(const asset of source.assets){const target=saved.assets.find(a=>a.id===asset.id);if(!target||target.size!==asset.size||target.sha256!==asset.sha256)bad('目标媒体校验失败，源工程仍保留');}return saved;}
async function bundleContent(bundle){
 const mapping=new Map(),ids=new Map(),assets=[];
 for(const asset of bundle.assets){const hash=asset.sha256,key='sha256:'+hash;mapping.set('local-asset:'+asset.id,key);ids.set(asset.id,key);assets.push([hash,asset.mime,asset.size,asset.name]);}
 for(const ref of mediaReferences(bundle.project)){const base=ref.split(/[?#]/,1)[0];if(mapping.has(base))mapping.set(ref,mapping.get(base)+ref.slice(base.length));}
 assets.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));const project=rewriteProjectMedia(bundle.project,mapping,ids);
 // The server importer fills this redundant cache from the media URL. Compare
 // the referenced bytes, including for bundled demo media that had no assetId.
 for(const block of contentBlocks(project))if(['image','video','pdf','model'].includes(block.type)&&block.url.startsWith('sha256:'))block.assetId=block.url.split(/[?#]/,1)[0];
 return JSON.stringify({pages:project.pages,documents:project.documents,home:project.home,aiRules:project.aiRules,resources:project.resources||[],assets});
}

export async function migrateServerToLocal({session,name,folderHandle,onProgress=()=>{},fetchImpl=fetch}){
 if(!session.isShared||!session.writable)bad('迁移服务器工程需要编辑权限');if(session.pending.length)bad('请等待修改保存完成');
 if(session.room?.access?.mode==='wps'||session.room?.access?.canDeleteProject===false)bad('迁移会删除服务器源工程，请改为下载完整 ZIP');
 const repo=session.localRepository;
 if(repo.createDirectory&&!folderHandle)bad('请选择可写的本地文件夹后再迁移');
 const room={...session.room},blob=await fetchServerBackup(room,{fetchImpl,onProgress}),bundle=await readProjectBackup(blob,{onProgress});
 const record=repo.createDirectory
  ? await repo.createDirectory({...bundle,name:name||bundle.project.name,folder:folderHandle,sourceProjectId:bundle.project.id})
  : await repo.importBundle(bundle,{name:name||bundle.project.name,kind:'local'});
 try{
  // Compare the source plus localised images with the files read back from
  // the destination before requesting deletion of the source.
  const copies=record.imageCopies;
  const expected=copies?{project:rewriteFolderImages(bundle.project,copies.mapping),assets:[...bundle.assets,...copies.additions]}:bundle;
  await verifyLocal(repo,record.id,expected);if(folderHandle&&!record.directoryOnly){await repo.bindFolder(record.id,folderHandle);await repo.flushFolder(record.id);}
  if(record.pendingImages)bad(`仍有 ${record.pendingImages} 张图片未存入文件夹，请先核对来源和下载权限`);
  onProgress('目标已校验，正在移除服务器源工程');await deleteServerProject(room,{...bundle.project,name:bundle.manifest.name||bundle.project.name,revision:bundle.manifest.revision},{fetchImpl,expectedAssetIds:bundle.manifest.assets.filter(a=>a.kind==='project').map(a=>a.id)});
 }catch(error){error.destinationId=record.id;error.message+='；目标副本已保留，源工程未确认删除。';throw error;}
 await session.openLocalProject(record.id);return record;
}

async function transferLocalToServer({session,fields,expectedWps,onProgress=()=>{},transport=createProjectImportTransport(),fetchImpl=fetch},removeSource){
 const repo=session.localRepository,id=session.activeLocalProjectId;
 const assertSource=()=>{
  if(session.isShared||session.activeLocalProjectId!==id||session.localRepository!==repo)bad('当前工程已改变，请重新操作');
 };
 if(session.isShared||!id)bad('请先打开本地工程');
 await session.flushLocalWrites?.();assertSource();
 if(session.status==='local-unsaved')bad('本地修改尚未保存，请先完成保存');
 const source=await repo.read(id),bundle=await repo.exportBundle(id);
 if(!source||(await repo.read(id))?.version!==source.version)bad('工程正在被修改，请重试');
 const {blob}=await prepareLocalBackup(bundle,{onProgress,fetchImpl});const file=new File([blob],'project.zip',{type:'application/zip'});onProgress('正在上传并校验工程');
 const job=await transport.upload(file,{onProgress:p=>onProgress(p.stage==='checking'?'上传完成，正在校验备份':`正在上传 ${Math.round(p.loaded/Math.max(1,p.total)*100)}%`)});let result;
 try{result=await transport.commit(job,fields,expectedWps);}catch(error){try{const status=await transport.status(job);if(status.state==='complete')result=status.result;}catch{}if(!result)throw error;}
 if(!result?.project?.id||!result.token)bad('服务器保存结果尚未确认，原本地工程仍保留');
 try{onProgress('正在回读并校验服务器工程和媒体');const sourceCopy=await readProjectBackup(blob),targetCopy=await readProjectBackup(await fetchServerBackup({projectId:result.project.id,token:result.token},{fetchImpl,onProgress}));if(await bundleContent(sourceCopy)!==await bundleContent(targetCopy))bad('目标工程或媒体校验失败');
  assertSource();
  if(removeSource){
   onProgress('目标已保存，正在移除本地源工程');await repo.remove(id,{expectedVersion:source.version});
  }else onProgress('服务器副本已保存并校验');
 }catch(error){error.destinationId=result.project.id;error.message+='；服务器副本已保留，原本地工程仍保留。';throw error;}
 session.enter(result);return result;
}

export function migrateLocalToServer(options){return transferLocalToServer(options,true);}
export function copyLocalToServer(options){return transferLocalToServer(options,false);}

