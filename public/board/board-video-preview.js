import {parseBoardVideo} from '../core/board-video.js';
import {mountPlatformPlayer} from './board-video-player.js';

// The display layer stays behind the transparent board. A separate thumbnail
// canvas keeps even cross-origin frames out of the shared canvas and PNG export.
const WIDTH=640, HEIGHT=360, MAX_FRAMES=8, MAX_IMAGES=64, MAX_DECODERS=2;

function decodeThumbnail(source,container,signal,finish) {
  const video=document.createElement('video');
  video.muted=video.playsInline=true;
  video.preload='auto';
  const release=()=>{
    video.removeAttribute('src');
    video.load();
  };
  signal.addEventListener('abort',release,{once:true});
  video.addEventListener('loadedmetadata',()=>{
    if (source.start>0 && source.start<video.duration) {
      video.currentTime=source.start;
    }
  },{signal});
  const capture=()=>{
    if (!video.videoWidth || video.seeking || video.readyState<2) return;
    // Some servers expose only a sequential stream. Retain the available
    // poster, but never label it as a successfully decoded timestamp.
    const fallback=source.start>0 && Math.abs(video.currentTime-source.start)>.1;
    const frame=document.createElement('canvas');
    const ratio=Math.min(WIDTH/video.videoWidth,HEIGHT/video.videoHeight,1);
    frame.width=Math.max(1,Math.round(video.videoWidth*ratio));
    frame.height=Math.max(1,Math.round(video.videoHeight*ratio));
    try { frame.getContext('2d').drawImage(video,0,0,frame.width,frame.height); }
    catch { finish('error'); return; }
    container.replaceChildren(frame);
    finish(fallback?'poster':'ready');
  };
  for(const event of ['loadeddata','seeked','canplay']) video.addEventListener(event,capture,{signal});
  video.addEventListener('error',()=>finish('error'),{signal});
  video.src=source.src;
}

export function createVideoPreviews({stage,mark,sameSession}) {
  const layer=document.createElement('div');
  layer.className='board-video-previews';
  layer.inert=true;
  layer.setAttribute('aria-hidden','true');
  stage.prepend(layer);
  const entries=new Map(), requested=[];
  let decoders=0;
  function preview(item) {
    requested.push(item);
    const entry=entries.get(item.id);
    return entry?.url===item.url ? entry.status : 'waiting';
  }
  function load(entry) {
    const {source,container,controller}=entry, signal=controller.signal;
    entry.status='loading';
    const timeout=setTimeout(()=>finish('error'),16000);
    signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true});
    function finish(status) {
      if (signal.aborted) return;
      clearTimeout(timeout);
      entry.status=status;
      container.dataset.status=status;
      if (status==='error') container.replaceChildren();
      if (status==='error' || source.direct) controller.abort();
      mark();
    }
    if (source.direct) {
      decoders++;
      signal.addEventListener('abort',()=>{decoders--;},{once:true});
      decodeThumbnail(source,container,signal,finish);
    } else if (source.provider==='youtube' && source.start===undefined) {
      const image=document.createElement('img');
      image.referrerPolicy='no-referrer';image.alt='';
      image.onload=()=>finish('ready');
      image.onerror=()=>finish('error');
      image.src='https://i.ytimg.com/vi/'+source.id+'/mqdefault.jpg';
      container.replaceChildren(image);
    } else {
      const node=document.createElement('iframe');
      node.tabIndex=-1;
      mountPlatformPlayer(node,source,{preview:true,signal,onLoad:()=>finish('ready'),onError:()=>finish('error')});
      container.replaceChildren(node);
    }
  }
  function release(entry) {
    entry.controller.abort();
    entry.container.remove();
    entries.delete(entry.id);
  }
  function place({zoom,x,y},width,height) {
    if (!requested.length&&!entries.size) return;
    const active=new Set();
    let frames=0,images=0,order=0;
    if (!document.hidden&&sameSession()) for(const item of requested) {
      const left=x+item.x*zoom, top=y+item.y*zoom, w=item.w*zoom, h=item.h*zoom;
      if (left>=width || top>=height || left+w<0 || top+h<0 || w<48 || h<27) continue;
      let entry=entries.get(item.id);
      if (entry && entry.url!==item.url) {release(entry);entry=null;}
      const source=entry?.source || parseBoardVideo(item.url);
      if (!source) continue;
      const framed=!source.direct && (source.provider!=='youtube'||source.start!==undefined);
      if (framed?++frames>MAX_FRAMES:++images>MAX_IMAGES) continue;
      if (!entry) {
        const container=document.createElement('div');
        container.className='board-video-preview';
        container.dataset.item=item.id;
        layer.append(container);
        entry={id:item.id,url:item.url,source,container,controller:new AbortController(),status:'waiting'};
        entries.set(item.id,entry);
      }
      active.add(item.id);
      if (entry.status==='waiting'&&(!source.direct||decoders<MAX_DECODERS)) load(entry);
      // Resize the composited surface, never the player viewport on each wheel tick.
      const style=entry.container.style;
      const transform='translate('+left+'px,'+top+'px) scale('+(w/WIDTH)+','+(h/HEIGHT)+')';
      if (entry.transform!==transform) style.transform=entry.transform=transform;
      order++;
      if (entry.order!==order) style.zIndex=String(entry.order=order);
    }
    requested.length=0;
    let removed=false;
    for(const entry of entries.values()) if (!active.has(entry.id)) {release(entry);removed=true;}
    if (removed) mark();
  }
  function destroy() {
    for(const entry of entries.values()) release(entry);
    layer.remove();
  }
  return {preview,place,destroy};
}
