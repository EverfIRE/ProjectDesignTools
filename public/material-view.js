import {esc} from './wiki-ui.js';
import {readMaterialResource} from './core/material-resource.js';
import {PROJECT_ASSET_MIME_EXTENSIONS} from './core/project-asset-types.js';
import {downloadMaterialFile,materialAssets,materialAvailable} from './material-assets.js';
import {legacyArchiveKinds} from './core/render-archive.js';

const archiveNames={draft:'当前源码与资产',published:'发布版原包'};

function legacyControls(record){
  const kinds=legacyArchiveKinds(record);
  const archives=kinds.length?kinds.map(kind=>`<button class="button quiet small" data-material-action="archive-${kind}">下载${archiveNames[kind]}</button>`).join(''):
    '<button class="button quiet small" data-material-action="archive-json">下载原件</button>';
  const recording=record?.published?.recordingAssetId?'<button class="button quiet small" data-material-action="record">播放录屏</button>'+
    '<button class="button quiet small" data-material-action="record-download">下载录屏</button>':'';
  return recording+archives;
}

export function renderMaterialBlock(block,{editable=false}={}) {
  const legacy=block.language!=='material';
  let published, raw, message='';
  try {
    if(legacy){raw=JSON.parse(block.content||'{}');message='归档渲染资料';}
    else {published=readMaterialResource(block.content).published;message=published?'正在加载已发布材质':'此材质尚未发布';}
  } catch{message='此资料的预览数据无法读取';}
  const buttons=legacy?legacyControls(raw):
    (published?'<button class="button quiet small" data-material-action="pause" disabled>暂停</button>':'');
  const title=block.caption||(legacy?raw?.title||'历史渲染案例':'材质预览');
  return '<section class="webgl-view" data-webgl-block="'+esc(block.id)+'" data-material-view="'+esc(JSON.stringify(legacy?{legacy:true,raw,content:block.content,title}:{published}))+'">'+
    '<div class="webgl-toolbar"><strong>'+esc(title)+'</strong><span class="webgl-buttons">'+buttons+
    (editable?'<button class="button quiet small" data-edit-rich-block="'+esc(block.id)+'">'+(legacy?'查看案例原件':'编辑材质')+'</button>':'')+
    '</span></div><div class="webgl-stage material-stage"></div><p class="webgl-status" role="status">'+esc(message)+'</p></section>';
}

export function mountMaterialBlocks(root,{getAssetSession,autoplay=true}={}) {
  const cleanups=[];
  for(const host of root.querySelectorAll('[data-material-view]')) {
    const model=JSON.parse(host.dataset.materialView),pub=model.published;
    const stage=host.querySelector('.material-stage'),status=host.querySelector('.webgl-status');
    const access=materialAssets(getAssetSession),cancel=new AbortController(),opts={signal:cancel.signal};
    const urls=[],objectURL=blob=>{cancel.signal.throwIfAborted();const url=URL.createObjectURL(blob);urls.push(url);return url;};
    let preview, controls, paused=false,visible=!globalThis.IntersectionObserver,started=false,observer;
    const pause=host.querySelector('[data-material-action=pause]');
    async function start(){
      if(started||!pub||!visible||document.hidden)return;
      started=true;
      const cover=document.createElement('img');cover.alt='材质发布封面';
      if(pub.coverAssetId){
        try {cover.src=objectURL(await access.loadAsset(pub.coverAssetId,opts));stage.append(cover);}
        catch(error){if(cancel.signal.aborted)return;status.textContent=error.message;}
      }
      const showCover=error=>{
        if(cancel.signal.aborted)return;
        preview?.dispose();preview=null;
        stage.querySelector('canvas')?.remove();controls?.remove();
        if(pause)pause.disabled=true;
        if(cover.src&&!cover.isConnected)stage.append(cover);
        status.textContent=error?.message||String(error);
      };
      try {
        if(!await materialAvailable())throw Error('材质插件已停用或未安装');
        if(!navigator.gpu)throw Error(window.isSecureContext?'此浏览器未提供 WebGPU':'实时预览需要 HTTPS');
        const {createMaterialPreview}=await import('./material-preview.js');
        const artifact=JSON.parse(await (await access.loadAsset(pub.artifactAssetId,opts)).text());
        cancel.signal.throwIfAborted();
        const canvas=document.createElement('canvas');canvas.setAttribute('aria-label','已发布材质的实时预览');stage.append(canvas);
        preview=createMaterialPreview(canvas,{loadAsset:id=>access.loadAsset(pub.bindings?.[id]||id,opts),onError:showCover});
        const rendered=await preview.setCompiled(artifact);
        if(!rendered||!preview)return;
        cancel.signal.throwIfAborted();cover.remove();pause.disabled=false;
        preview.pause(paused||document.hidden||!visible);
        status.textContent='已发布 · 版本 '+pub.revision;
        const components={float:1,scalar:1,vec2:2,vec3:3,vec4:4};
        const params=(artifact.parameters||[]).filter(p=>Object.hasOwn(components,p.type));
        if(params.length){controls=document.createElement('details');controls.className='material-reader-inputs';
          const heading=document.createElement('summary');heading.textContent='预览参数';controls.append(heading);
          const overrides=Object.create(null);
          for(const param of params){
            const count=components[param.type];
            const values=Array.from({length:count},(_,index)=>Array.isArray(param.value)?param.value[index]??0:param.value??0);
            for(let index=0;index<count;index++){
              const label=document.createElement('label'),input=document.createElement('input');
              label.append(document.createTextNode(count===1?param.name:param.name+' · '+'XYZW'[index]));
              input.type='number';input.step='any';input.value=String(values[index]);
              input.addEventListener('input',()=>{
                if(!Number.isFinite(input.valueAsNumber))return;
                values[index]=input.valueAsNumber;
                overrides[param.name]=count===1?values[0]:[...values];
                preview?.setParameters(overrides).catch(error=>{if(!cancel.signal.aborted)status.textContent=error.message;});
              });
              label.append(input);controls.append(label);
            }
          }
          status.before(controls);
        }
      } catch(error){
        showCover(error);
      }
    }
    const sync=()=>{if(preview)preview.pause(paused||!visible||document.hidden);else void start();};
    if(pub){
      if(globalThis.IntersectionObserver){
        observer=new IntersectionObserver(events=>{visible=events.at(-1)?.isIntersecting;sync();});observer.observe(host);
      } else void start();
      document.addEventListener('visibilitychange',sync);
    }
    const click=async event=>{
      const action=event.target.closest('[data-material-action]')?.dataset.materialAction;
      if(!action)return;
      try{
        if(action==='pause'&&preview){paused=!paused;sync();pause.textContent=paused?'播放':'暂停';}
        if(action==='record'||action==='record-download'){
          const blob=await access.loadAsset(model.raw.published.recordingAssetId,opts);
          cancel.signal.throwIfAborted();
          if(action==='record-download'){
            const extension=PROJECT_ASSET_MIME_EXTENSIONS[blob.type]||'bin';
            downloadMaterialFile(blob,model.title+'-录屏.'+extension);
          }else{
            const video=document.createElement('video');video.src=objectURL(blob);video.controls=true;stage.replaceChildren(video);await video.play();
          }
        }
        if(action==='archive-json')downloadMaterialFile(new Blob([model.content],{type:'application/json'}),model.title+'.json');
        if(action==='archive-draft'||action==='archive-published'){
          const kind=action.slice('archive-'.length);
          const {legacyArchive}=await import('./material-workspace.js');
          const blob=await legacyArchive(model.raw,access,{kind,...opts});
          cancel.signal.throwIfAborted();downloadMaterialFile(blob,model.title+'-'+archiveNames[kind]+'.zip');
        }
      }catch(error){if(!cancel.signal.aborted)status.textContent=error.message;}
    };
    host.addEventListener('click',click);
    cleanups.push(()=>{cancel.abort();observer?.disconnect();document.removeEventListener('visibilitychange',sync);preview?.dispose();host.removeEventListener('click',click);urls.forEach(url=>URL.revokeObjectURL(url));});
  }
  return ()=>cleanups.forEach(dispose=>dispose());
}
