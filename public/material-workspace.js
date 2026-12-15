import {createPortableZip,openPortableZip} from './core/portable-archive.js';
import {legacyArchiveKinds} from './core/render-archive.js';
import {materialIds,readMaterialResource} from './core/material-resource.js';
import {normalizeMaterialGraph} from './core/material-graph.js';
import {materialAssets,materialAvailable} from './material-assets.js';

const defaultGraph = title => normalizeMaterialGraph({title,nodes:[],outputs:{}});
const imageTypes = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
const bytesFrom64 = value => Uint8Array.from(atob(value),char=>char.charCodeAt(0));

export async function exportMaterialBundle(resource,getSession) {
  const access=materialAssets(getSession),record=readMaterialResource(resource.content);
  const entries=[],assets=[];
  for(const id of materialIds(record)) {
    const blob=await access.loadAsset(id),path='assets/'+id;
    assets.push({id,path,mime:blob.type});entries.push({path,blob});
  }
  entries.push({path:'material.json',blob:JSON.stringify({format:'luojian-material',version:1,name:resource.name,record,assets})});
  return (await createPortableZip(entries)).blob;
}

export async function importMaterialBundle(zip,getSession) {
  const {format,version,record,name,assets}=JSON.parse(await (await zip.read('material.json')).text());
  if(format!=='luojian-material'||version!==1||!Array.isArray(assets)) throw Error('不支持此材质资料包');
  readMaterialResource(JSON.stringify(record));
  const access=materialAssets(getSession),ids=materialIds(record);
  const mapping=new Map(),types={...imageTypes,'text/plain':'txt','application/zip':'zip'};
  const declared=new Set();
  for(const item of assets){
    const mime=String(item.mime).split(';')[0];
    if(!ids.has(item.id)||declared.has(item.id)||item.path!=='assets/'+item.id||!zip.entries.has(item.path)||!Object.hasOwn(types,mime)) throw Error('材质附件清单无效');
    declared.add(item.id);
  }
  if(declared.size!==ids.size) throw Error('材质资料包缺少引用的附件');
  for(const item of assets){
    const mime=String(item.mime).split(';')[0];
    const blob=await zip.read(item.path);
    mapping.set(item.id,await access.storeBlob(blob,types[mime],mime));
  }
  const entry={type:'webgl',language:'material',content:JSON.stringify(record)};
  const {rewriteMaterialResourceIds}=await import('./core/material-resource.js');
  rewriteMaterialResourceIds({resources:[entry]},mapping);
  return {name, ...entry};
}

export async function openMaterialWorkspace(options) {
  const {webgl,editable,onSave,onSaveAs,onClose,getAssetSession,saveAs}=options;
  if(!await materialAvailable()) throw Error('材质编辑插件已停用或未安装');
  const {mountMaterialEditor}=await import('./material-editor.js');
  let record=readMaterialResource(webgl.content);
  record.graph??=defaultGraph(webgl.caption||'新材质');
  const access=materialAssets(getAssetSession);
  const textureLibrary=editable?await access.listTextures().catch(()=>[]):[];
  if(getAssetSession && !getAssetSession()) throw Error('工程会话已改变');
  if(!document.querySelector('link[href="/material-editor.css"]')) {
    const link=document.createElement('link');link.rel='stylesheet';link.href='/material-editor.css';document.head.append(link);
  }
  const dialog=document.createElement('dialog');dialog.className='material-editor-dialog';
  const root=document.createElement('div');dialog.append(root);document.body.append(dialog);dialog.showModal();
  let editor;
  function close(){
    if(editor?.isBusy() || editor?.hasUnsavedChanges()&&!confirm('放弃材质的未保存修改？'))return;
    editor?.dispose();dialog.close();dialog.remove();onClose?.();
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  const buildRecord=(graph,{source,report})=>({...record,graph,source,report,draftRevision:(record.draftRevision||0)+1});
  const valueOf=next=>({content:JSON.stringify(next),language:'material',caption:webgl.caption || next.graph.title});
  try {
    editor=mountMaterialEditor(root,{entry:{...record,unsaved:false,publishedCurrent:Number.isInteger(record.published?.draftRevision) && record.draftRevision===record.published.draftRevision},canEdit:editable,loadAsset:access.loadAsset,textures:()=>textureLibrary,onClose:close,
      openSaveAs:saveAs,
      uploadTexture:async(file,{signal}={})=>{
        if(!imageTypes[file.type]) throw Error('请选择 PNG、JPEG 或 WebP 贴图');
        const id=await access.storeBlob(file,imageTypes[file.type],file.type,{signal});
        if(!textureLibrary.some(texture=>texture.id===id))textureLibrary.push({id,name:file.name});
        return id;
      },
      saveDraft:async(graph,meta)=>{const next=buildRecord(graph,meta);await onSave(valueOf(next));record=next;},
      saveAs:onSaveAs && (async(graph,meta)=>{
        const {published,...copy}=buildRecord(graph,meta);
        return onSaveAs({...valueOf(copy),name:meta.name});
      }),
      publish:async(graph,meta)=>{
        if(!meta.artifact || !meta.cover) throw Error('成功绘制预览后才能发布材质');
        const artifactAssetId=await access.storeBlob(new Blob([JSON.stringify(meta.artifact)]),'txt','text/plain',meta);
        const coverAssetId=await access.storeBlob(meta.cover,'png','image/png',meta);
        const bindings=Object.fromEntries([...materialIds(meta.artifact)].map(id=>[id,id]));
        const next={...buildRecord(graph,meta),published:{revision:(record.published?.revision||0)+1,draftRevision:(record.draftRevision||0)+1,artifactAssetId,coverAssetId,bindings}};
        await onSave(valueOf(next));record=next;
      }});
  } catch(error){dialog.remove();throw error;}
  options.bindPeers?.(dialog,{isDirty:editor.hasUnsavedChanges,isBusy:editor.isBusy});
  return {close};
}

async function legacyDraftArchive(record,access,signal) {
  const entries=new Map();
  for(const [path,blob] of Object.entries(record.files||{}))entries.set(path.toLowerCase(),{path,blob});
  for(const [path,data] of Object.entries(record.assets||{}))entries.set(path.toLowerCase(),{path,blob:bytesFrom64(data)});
  if(record.assetBundle?.assetId){
    const bundle=await access.loadAsset(record.assetBundle.assetId,{signal});
    if(!entries.size)return bundle;
    const zip=await openPortableZip(bundle,{signal,allowDirectories:true});
    for(const path of zip.entries.keys()){
      const key=path.toLowerCase();
      if(!path.endsWith('/')&&!entries.has(key))entries.set(key,{path,blob:await zip.read(path)});
    }
  }
  return (await createPortableZip([...entries.values()],{signal})).blob;
}

export async function legacyArchive(record,access,{kind,signal}={}) {
  const kinds=legacyArchiveKinds(record);
  if(!kind&&kinds.length===2){
    const [draft,published]=await Promise.all([legacyDraftArchive(record,access,signal),access.loadAsset(record.published.assetId,{signal})]);
    return (await createPortableZip([{path:'draft.zip',blob:draft},{path:'published.zip',blob:published}],{signal})).blob;
  }
  const selected=kind||kinds[0];
  if(!kinds.includes(selected))throw Error('此历史案例没有保存所选原件');
  return selected==='draft'?legacyDraftArchive(record,access,signal):access.loadAsset(record.published.assetId,{signal});
}
