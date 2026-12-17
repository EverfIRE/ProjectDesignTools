import {VIDEO_PLAYER_ORIGINS} from '../core/board-video.js';
import {sha256Bytes} from '../core/portable-archive.js';
import {smartProjectActorContact} from '../core/smart-document-contact-actor.js';

const digest = value => sha256Bytes(new TextEncoder().encode(JSON.stringify(value)));
const validTime = n => Number.isFinite(n) && n >= 0 && n <= 604800;

// Progress is a private, local viewing preference. In particular, URLs may
// contain signed query strings and must not be copied into storage keys.
function assetProgress(session, resourceId, item) {
  const user = smartProjectActorContact(session)?.id || session.nickname || session.room?.nickname || 'local';
  const scope = [session.workspace?.workspaceId,session.isShared?'server':'local',
    session.activeLocalProjectId || session.project?.id,resourceId,user];
  const key = 'linkweave:video-progress:v1:'+digest(scope);
  const id = digest([item.id,item.url]);
  const read = () => {
    try {
      const records=JSON.parse(localStorage.getItem(key));
      if (Array.isArray(records)) return records.filter(r=>r&&typeof r.id==='string'&&validTime(r.time));
    } catch { /* Local storage may be disabled. Playback is still allowed. */ }
    return [];
  };
  const prior = read().find(row=>row.id===id);
  let dirty=false, time=prior?.time, written=0;
  function save() {
    if (!dirty) return;
    try {
      const records = read().filter(row=>row.id!==id);
      if (time>0) records.unshift({id,time});
      localStorage.setItem(key,JSON.stringify(records.slice(0,128)));
      dirty=false; written=performance.now();
    } catch { /* No project write is necessary or allowed. */ }
  }
  function update(seconds) {
    if (!validTime(seconds) || time===seconds) return;
    time=seconds;dirty=true;
    if (!written || performance.now()-written>4000) save();
  }
  return {prior,update,save,activate:clearVideoProgress,reset(){update(0);save();}};
}

// One active external video per page. A late pause/teardown from an older player
// must never replace the position of the video the user just selected.
let current;
export function clearVideoProgress() {
  current = undefined;
}
globalThis.window?.addEventListener?.('pagehide', clearVideoProgress);

export function playbackProgress(session, resourceId, item) {
  if (item.url.startsWith('/api/projects/')) return assetProgress(session,resourceId,item);
  const user = smartProjectActorContact(session)?.id || session.nickname || session.room?.nickname || 'local';
  const id = digest([session.workspace?.workspaceId,session.isShared?'server':'local',
    session.activeLocalProjectId || session.project?.id,resourceId,user,item.id,item.url]);
  let owner;
  function activate() {
    if (current === owner && owner) return;
    owner = current = {id, time:current?.id===id ? current.time : undefined};
  }
  function update(seconds) {
    if (!validTime(seconds)) return;
    if (!owner) activate();
    if (current === owner) owner.time = seconds;
  }
  return {
    activate, update,
    get prior() { return current?.id===id && validTime(current.time) ? {time:current.time} : undefined; },
    reset() { if (current === owner) clearVideoProgress(); },
  };
}

export function embeddedURL(source, {preview=false, seconds=source.start, origin=location.origin}={}) {
  const url=new URL(source.src), params=url.searchParams;
  const timed=validTime(seconds);
  params.set('autoplay',preview?'0':'1');
  if (source.provider==='youtube') {
    params.set('enablejsapi','1');
    params.set('origin',origin);
    params.set('playsinline','1');
    if (timed) params.set('start',Math.floor(seconds));
    if (preview) {params.set('mute','1');params.set('controls','0');}
  } else if (source.provider==='bilibili') {
    if (timed) params.set('t',seconds);
    if (params.has('page')) params.set('p',params.get('page'));
    if (preview) {params.set('poster',timed?'0':'1');params.set('muted','1');params.set('danmaku','0');}
  } else if (source.provider==='vimeo') {
    params.set('dnt','1');
    if (preview) {params.set('muted','1');params.set('controls','0');}
    if (timed) url.hash='t='+seconds+'s';
  }
  return url.href;
}

// Keep third-party code entirely inside the sandboxed platform player.
// Process only messages from this exact player and its known origin.
export function mountPlatformPlayer(node,source,{preview=false,progress,signal,onLoad,onError}={}) {
  const provider=source.provider, origin=VIDEO_PLAYER_ORIGINS[provider];
  const seconds=progress?.prior?.time ?? source.start;
  const timed=validTime(seconds);
  node.title=source.title+(preview?'预览':'播放器');
  node.referrerPolicy='strict-origin-when-cross-origin';
  node.allow=preview?"autoplay 'none'":'autoplay; fullscreen; picture-in-picture; encrypted-media';
  node.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
  const send=message=>node.contentWindow?.postMessage(provider==='youtube'?JSON.stringify(message):message,origin);
  const yt=(func,...args)=>send({event:'command',func,args});
  let connected=false, timer, ended=false, hasTime=false;
  progress?.activate?.();
  function ready() {
    if (connected) return;
    connected=true;
    clearInterval(timer);
    if (provider==='youtube') {
      yt('addEventListener','onStateChange');
      if (preview && timed) {yt('mute');yt('seekTo',seconds,true);yt('pauseVideo');}
      else if (progress?.prior && seconds%1) yt('seekTo',seconds,true);
    } else if (provider==='vimeo') {
      if (progress) for(const value of ['timeupdate','ended','pause','seeking','seeked','play']) send({method:'addEventListener',value});
      if (preview && timed) {send({method:'setCurrentTime',value:seconds});send({method:'pause'});}
    }
  }
  function receive(event) {
    if (event.origin!==origin || !node.contentWindow || event.source!==node.contentWindow) return;
    let data=event.data;
    if (typeof data==='string') {
      if (data.length>65536) return;
      try {data=JSON.parse(data);} catch {return;}
    }
    if (!data || typeof data!=='object') return;
    const state=data.event??data.type;
    let time;
    if (provider==='youtube') {
      if (state==='onReady'||state==='initialDelivery') ready();
      if (state==='onError') onError?.();
      if (state==='onStateChange') {
        ended=data.info===0;
        if (data.info===1) progress?.activate?.();
        if (preview && data.info===1) yt('pauseVideo');
      }
      if (state==='infoDelivery') {
        time=data.info?.currentTime;
        if (data.info?.playerState===1) ended=false;
      }
    } else if (provider==='vimeo') {
      if (state==='ready'||data.method==='ping') ready();
      if (state==='error') onError?.();
      if (state==='ended') ended=true;
      if (['timeupdate','seeked','pause','seeking','play'].includes(state)) {
        time=data.data?.seconds;
        if (state!=='pause') ended=false;
        if (state==='play') progress?.activate?.();
      }
    } else if (provider==='bilibili') {
      if(state==='ended') ended=true;
      if(['timeupdate','currentTime','seeking','seeked','pause','play'].includes(state)) {
        time=data.currentTime??data.data?.currentTime??data.detail?.currentTime??data.data;
        if (state==='play') progress?.activate?.();
        if (state!=='pause' && validTime(time)) ended=false;
      }
    }
    if (ended) {
      progress?.update(0);
      progress?.reset?.();
    } else if (validTime(time) && (time>0 || hasTime || state==='seeked')) {
      hasTime=true;
      progress?.update(time);
    }
  }
  window.addEventListener('message',receive,{signal});
  node.addEventListener('load',()=>{
    onLoad?.();
    if (provider==='youtube') {
      clearInterval(timer);
      let attempts=0;
      const listen=()=>send({event:'listening',id:1,channel:'widget'});
      listen();
      if (!connected) timer=setInterval(()=>{if (++attempts>=12) clearInterval(timer);listen();},250);
    } else if (provider==='vimeo') send({method:'ping'});
  },{signal});
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
  node.src=embeddedURL(source,{preview,seconds});
}

export function mountDirectPlayer(node,source,progress,signal) {
  const seconds=progress.prior?.time ?? source.start;
  node.playsInline=node.controls=true;
  node.setAttribute('aria-label',source.title);
  function resume() {
    if (seconds>0 && seconds<node.duration) node.currentTime=seconds;
  }
  node.addEventListener('loadedmetadata',resume,{signal});
  let played = !node.paused, frameTime, frameRequest;
  // mediaTime is the timestamp of the decoded frame presented by the browser.
  // While dragging, the native seek target takes precedence over an older frame.
  function presented(_, frame) {
    if (signal.aborted) return;
    if (!node.seeking && validTime(frame.mediaTime)) frameTime=frame.mediaTime;
    frameRequest=node.requestVideoFrameCallback(presented);
  }
  if (node.requestVideoFrameCallback && !progress.save) {
    frameRequest=node.requestVideoFrameCallback(presented);
    signal.addEventListener('abort',()=>node.cancelVideoFrameCallback?.(frameRequest),{once:true});
  }
  function activate() { played=true; progress.activate(); }
  function remember() {
    if (!played) return;
    if (node.ended) {progress.reset();played=false;}
    else if (node.readyState>=1) {
      const time=node.currentTime;
      progress.update(!node.seeking && Math.abs(frameTime-time)<.05 ? frameTime : time);
    }
  }
  function seek() {
    frameTime=undefined;
    if (!played && Math.abs(node.currentTime-(seconds??0))>.001) activate();
    remember();
  }
  node.addEventListener('play',activate,{signal});
  node.addEventListener('seeking',seek,{signal});
  node.addEventListener('seeked',seek,{signal});
  for (const event of ['timeupdate','ended']) node.addEventListener(event,remember,{signal});
  const flush=()=>{
    if (!played && node.seeking && Math.abs(node.currentTime-(seconds??0))>.001) activate();
    remember();
    progress.save?.();
  };
  node.addEventListener('pause',flush,{signal});
  signal.addEventListener('abort',flush,{once:true});
  if (progress.save) window.addEventListener('pagehide',flush,{signal});
  if (node.getAttribute('src')!==source.src) node.src=source.src;
  else if (node.readyState>=1) resume();
}
