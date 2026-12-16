import {VIDEO_PLAYER_ORIGINS} from '../core/board-video.js';
import {sha256Bytes} from '../core/portable-archive.js';
import {smartProjectActorContact} from '../core/smart-document-contact-actor.js';

const digest = value => sha256Bytes(new TextEncoder().encode(JSON.stringify(value)));
const validTime = n => Number.isFinite(n) && n >= 0 && n <= 604800;

// Progress is a private, local viewing preference. In particular, URLs may
// contain signed query strings and must not be copied into storage keys.
export function playbackProgress(session, resourceId, item, storage) {
  const user = smartProjectActorContact(session)?.id || session.nickname || session.room?.nickname || 'local';
  const scope = [session.workspace?.workspaceId,session.isShared?'server':'local',
    session.activeLocalProjectId || session.project?.id,resourceId,user];
  const key = 'linkweave:video-progress:v1:'+digest(scope);
  const id = digest([item.id,item.url]);
  const read = () => {
    try {
      const records=JSON.parse((storage || localStorage).getItem(key));
      if (Array.isArray(records)) return records.filter(r=>r&&typeof r.id==='string'&&validTime(r.time));
    } catch { /* Local storage may be disabled. Playback is still allowed. */ }
    return [];
  };
  const prior = read().find(row=>row.id===id);
  let dirty=false, time=prior?.time, estimated=prior?.estimated, written=0;
  function save() {
    if (!dirty) return;
    try {
      const records = read().filter(row=>row.id!==id);
      if (time>0) records.unshift({id,time,estimated});
      (storage || localStorage).setItem(key,JSON.stringify(records.slice(0,128)));
      dirty=false; written=performance.now();
    } catch { /* No project write is necessary or allowed. */ }
  }
  function update(seconds,approximate=false) {
    if (!validTime(seconds) || time===seconds&&estimated===approximate) return;
    time=seconds;estimated=approximate;dirty=true;
    if (!written || performance.now()-written>4000) save();
  }
  return {prior,update,save};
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
  let connected=false, timer, began, ended=false;
  function ready() {
    if (connected) return;
    connected=true;
    clearInterval(timer);
    if (provider==='youtube') {
      yt('addEventListener','onStateChange');
      if (preview && timed) {yt('mute');yt('seekTo',seconds,true);yt('pauseVideo');}
    } else if (provider==='vimeo') {
      if (progress) for(const value of ['timeupdate','ended','pause','seeked']) send({method:'addEventListener',value});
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
        if (preview && data.info===1) yt('pauseVideo');
      }
      if (state==='infoDelivery') time=data.info?.currentTime;
    } else if (provider==='vimeo') {
      if (state==='ready'||data.method==='ping') ready();
      if (state==='error') onError?.();
      if (state==='ended') ended=true;
      if (state==='timeupdate'||state==='seeked') {time=data.data?.seconds;ended=false;}
    } else if (provider==='bilibili') {
      if(state==='ended') ended=true;
      if(state==='timeupdate'||state==='currentTime') {
        time=data.currentTime??data.data?.currentTime??data.data;
        if (validTime(time)) {began=undefined;ended=false;}
      }
    }
    if (ended) progress?.update(0);
    else if (validTime(time) && time>0) progress?.update(time);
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
    else if (provider==='bilibili' && progress) began=performance.now();
  },{signal});
  function flush() {
    // Bilibili's external player supports t=, but does not guarantee
    // position events. Label this fallback as approximate in the player.
    if (began!==undefined && !ended) {
      const elapsed=(performance.now()-began)/1000;
      if (elapsed>=1) progress.update((seconds??0)+elapsed,true);
    }
    progress?.save();
  }
  if (progress) window.addEventListener('pagehide',flush,{signal});
  signal.addEventListener('abort',()=>{clearInterval(timer);flush();},{once:true});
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
  // An idle copy in another tab must not overwrite newer playback on teardown.
  let played = !node.paused;
  node.addEventListener('play',()=>{played=true;},{signal});
  function remember() {
    if (node.ended) progress.update(0);
    else if (played && node.readyState>=2 && !node.seeking) progress.update(node.currentTime);
  }
  node.addEventListener('seeked',()=>{
    if (!played && Math.abs(node.currentTime-(seconds??0))>.05) played=true;
    remember();
  },{signal});
  node.addEventListener('timeupdate',remember,{signal});
  node.addEventListener('pause',()=>{remember();progress.save();},{signal});
  node.addEventListener('ended',()=>{progress.update(0);progress.save();},{signal});
  signal.addEventListener('abort',()=>{remember();progress.save();},{once:true});
  if (node.getAttribute('src')!==source.src) node.src=source.src;
  else if (node.readyState>=1) resume();
}
