import {isArchivedRendering} from './core/render-archive.js';
import {startGpuLiveInput} from './gpu-live-input.js';
import {prepareGpuMedia} from './gpu-case-media.js';
import {esc,icon} from './wiki-ui.js';
import {detectGpuSourceLanguage,normalizeGpuCase,unwrapGpuCode} from './core/gpu-case.js';
import { renderMaterialBlock, mountMaterialBlocks } from './material-view.js';

const pausedSources = new Set();
function fingerprint(model){
 let hash=2166136261;
 for(let i=0;i<model.source.length;i++)hash=Math.imul(hash^model.source.charCodeAt(i),16777619);
 return 'wenshu:gpu:'+model.language+':'+model.source.length+':'+(hash>>>0).toString(36);
}
function automaticPause(key){
 if(pausedSources.has(key))return true;
 try{return sessionStorage.getItem(key)==='paused';}catch{return false;}
}
function rememberPause(key){
 pausedSources.add(key);
 if(pausedSources.size>128)pausedSources.delete(pausedSources.values().next().value);
 try{sessionStorage.setItem(key,'paused');}catch{}
}

export function renderWebGL(block,{editable=false}={}){
 const original=block.content||'';
 const language=detectGpuSourceLanguage(original,block.language);
 if(language==='material'||isArchivedRendering(language))return renderMaterialBlock({...block,language},{editable});
 const model=JSON.stringify({source:unwrapGpuCode(original).code,language});
 return `<section class="webgl-view" data-webgl-block="${esc(block.id)}" data-webgl-model="${esc(model)}"><div class="webgl-toolbar"><strong>${icon('code',15)} ${esc(block.caption||'渲染预览')}</strong><span class="webgl-buttons"><button class="button outline small" data-webgl-action="run">运行</button><button class="button quiet small" data-webgl-action="stop" disabled>停止</button><button class="button quiet small" data-webgl-action="fullscreen">全屏</button><button class="button quiet small" data-webgl-action="capture" hidden>启用采集</button>${editable?`<button class="button quiet small" data-edit-rich-block="${esc(block.id)}">编辑渲染预览</button>`:''}</span></div><div class="webgl-stage"><p class="webgl-placeholder">点击运行查看动态内容</p></div><p class="webgl-status" role="status">尚未运行</p></section>`;
}

export function mountWebGLViews(root,{autoplay=true,getAssetSession}={}){
 const cleanups=[mountMaterialBlocks(root,{getAssetSession,autoplay})];
 for(const host of root.querySelectorAll('[data-webgl-model]')){
  const model=JSON.parse(host.dataset.webglModel),key=fingerprint(model);
  const stage=host.querySelector('.webgl-stage'),status=host.querySelector('.webgl-status');
  const runButton=host.querySelector('[data-webgl-action=run]'),stopButton=host.querySelector('[data-webgl-action=stop]');
  const captureButton=host.querySelector('[data-webgl-action=capture]');
  let capture=null,live=null;
  let frame=null,timer=null,token='',lastBeat=0,automatic=false,visible=false,manual=false,attempt=0,starting=false,compiler=null;
  function stop(message){
   attempt++;capture?.abort();capture=null;live=null;captureButton.hidden=true;captureButton.disabled=false;
   compiler?.abort();compiler=null;starting=false;clearInterval(timer);timer=null;frame?.remove();frame=null;
   stage.querySelector('video')?.remove();
   stopButton.disabled=true;runButton.textContent='运行';
   if(!message)return;
   const placeholder=document.createElement('p');placeholder.className='webgl-placeholder';
   placeholder.textContent=message;stage.replaceChildren(placeholder);status.textContent=message;
  }
  function fail(message){
   if(automatic)manual=true;
   stop('点击运行以重试');status.textContent=message;status.dataset.error='true';
  }
  function receive(event){
   if(!frame||event.source!==frame.contentWindow)return;
   if(event.origin!=='null'||event.data?.type!=='wenshu-webgl'||event.data.token!==token)return;
   const {kind,message,low}=event.data;
   if(kind==='input-ack'){live?.inFlight.delete(message);return;}
   lastBeat=Date.now();
   if(kind==='error'){fail('运行错误：'+String(message).slice(0,3000));return;}
   if(kind==='running'){
    status.textContent='运行中 · 点击窗口后使用键盘和鼠标';
    if(live?.camera||live?.microphone){captureButton.hidden=false;captureButton.textContent=live.label;}
   }
   if(kind==='fps'&&low===true&&automatic&&visible&&!document.hidden&&Number.isFinite(Number(message))){
    rememberPause(key);stop(`帧率约 ${Number(message)} FPS，已停止自动运行，可手动重试`);
   }
  }
  async function run({auto=false}={}){
   stop();const runAttempt=attempt;automatic=auto;starting=true;stopButton.disabled=false;
   status.dataset.error='false';status.textContent='正在启动…';
   try{
    let shader;
    if(!['javascript','html'].includes(model.language)){
     shader=normalizeGpuCase(model.source,model.language);
     const startup=new AbortController();compiler=startup;
     if(shader.language==='hlsl'||shader.cpp){
      const {compileGpuCase}=await import('./gpu-case-compiler.js');
      if(attempt!==runAttempt||!host.isConnected)return;
      shader=await compileGpuCase(shader,{signal:startup.signal});
     }
     shader=await prepareGpuMedia(shader,startup.signal);
     if(compiler===startup)compiler=null;
    }
    if(attempt!==runAttempt||!host.isConnected)return;
    starting=false;stage.replaceChildren();
    token=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
    frame=document.createElement('iframe');frame.title='图形案例运行窗口';
    frame.setAttribute('sandbox','allow-scripts allow-pointer-lock');frame.setAttribute('allow','fullscreen; webgpu *');
    frame.referrerPolicy='no-referrer';frame.src='/webgl-runtime.html';
    const runningFrame=frame,runToken=token;
    runningFrame.addEventListener('load',()=>{
     if(frame===runningFrame)runningFrame.contentWindow.postMessage({type:'wenshu-webgl-start',token:runToken,
      source:shader?'':model.source,language:model.language,shader},'*');
    },{once:true});
    const channels=shader?.passes.flatMap(pass=>pass.channels)??[];
   const camera=channels.some(ch=>ch?.type==='webcam'),microphone=channels.some(ch=>ch?.type==='mic');
   live={camera,microphone,inFlight:new Set(),label:camera&&microphone?'启用摄像头和麦克风':camera?'启用摄像头':'启用麦克风'};
   stage.append(frame);runButton.textContent='重新运行';lastBeat=Date.now();
    timer=setInterval(()=>{
     if(document.hidden||!frame||Date.now()-lastBeat<=9000)return;
     if(automatic){rememberPause(key);stop('运行窗口长时间无响应，已停止自动运行');}
     else status.textContent='运行窗口未响应，可停止后重试';
    },1500);
   }catch(error){if(attempt===runAttempt)fail(error.message);}
  }
  function considerAutoplay(){
   if(!autoplay||manual||!model.source.trim())return;
   if(!visible||document.hidden){
    if(automatic&&(frame||starting)&&document.fullscreenElement!==stage)stop('进入视口后自动运行');
    return;
   }
   if(automaticPause(key)){
    if(!frame)stop('此前运行帧率过低或无响应，可手动运行');
   }else if(!frame&&!starting)void run({auto:true});
  }
  const observer=autoplay&&typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
   visible=entries.some(entry=>entry.isIntersecting);considerAutoplay();
  },{threshold:0.05}):null;
  async function toggleCapture(){
   if(capture){
    capture.abort();capture=null;live.inFlight.clear();
    frame.contentWindow.postMessage({type:'wenshu-webgl-input',token,kind:'clear'},'*');
    captureButton.textContent=live.label;return;
   }
   if(!live||!frame)return;
   const activeFrame=frame,activeToken=token,controller=new AbortController();capture=controller;
   captureButton.disabled=true;
   try{
    await startGpuLiveInput({...live,signal:controller.signal,publish:(payload,transfers)=>{
     if(frame!==activeFrame||live.inFlight.has(payload.kind)){payload.image?.close();return;}
     live.inFlight.add(payload.kind);
     frame.contentWindow.postMessage({type:'wenshu-webgl-input',token:activeToken,...payload},'*',transfers);
    }});
    if(capture===controller)captureButton.textContent='停止采集';
   }catch(error){
    if(capture===controller){capture=null;status.textContent='采集未开启：'+error.message;}
   }finally{if(frame===activeFrame)captureButton.disabled=false;}
  }
  const click=async event=>{
   const action=event.target.closest('[data-webgl-action]')?.dataset.webglAction;
   if(!action)return;
   event.preventDefault();
   if(action==='run'){manual=true;void run();}
   if(action==='stop'){manual=true;stop('已停止');status.dataset.error='false';}
   if(action==='capture')void toggleCapture();
   if(action==='fullscreen'){
    try{if(document.fullscreenElement===stage)await document.exitFullscreen();else await stage.requestFullscreen();}
    catch(error){status.textContent='无法进入全屏：'+error.message;}
   }
  };
  if(observer)observer.observe(stage);
  else if(autoplay){visible=true;queueMicrotask(()=>{if(host.isConnected)considerAutoplay();});}
  host.addEventListener('click',click);window.addEventListener('message',receive);document.addEventListener('visibilitychange',considerAutoplay);
  cleanups.push(()=>{observer?.disconnect();stop();host.removeEventListener('click',click);window.removeEventListener('message',receive);document.removeEventListener('visibilitychange',considerAutoplay);});
 }
 return ()=>cleanups.forEach(cleanup=>cleanup());
}
