import {parseBoardVideo} from './core/board-video.js';
import {mountDirectPlayer, mountPlatformPlayer, playbackProgress} from './board/board-video-player.js';
import {renderedMediaURL} from './local-media.js';
import {esc} from './wiki-ui.js';
import {safeUrl} from './core/wiki-url.js';

export function inlineVideo({id,url,caption}, inert=false) {
  const safe = safeUrl(url,{image:true});
  const src = renderedMediaURL(safe);
  if (!src) return '';
  const source = parseBoardVideo(safe);
  const label = esc(caption || source?.title || '视频');
  const player = source?.provider
    ? '<button type="button" class="button outline" data-play-platform>播放 '+label+'</button>'
    : '<video src="'+esc(src)+'" controls preload="metadata" playsinline aria-label="'+label+'"></video>';
  const external = /^https?:/i.test(safe)
    ? '<a href="'+esc(safe)+'" target="_blank" rel="noopener noreferrer">打开原视频</a>' : '';
  return '<section class="inline-video" data-component-interactive data-video-id="'+esc(id)+
    '" data-video-url="'+esc(safe)+'"'+(inert?' inert':'')+'>'+player+
    '<footer><small role="status"></small>'+external+'</footer></section>';
}

export function mountInlineVideos(root, resolveContext) {
  const controller = new AbortController();
  const {signal} = controller;
  for (const host of root.querySelectorAll('.inline-video[data-video-id]')) {
    const {videoId:id,videoUrl:url} = host.dataset;
    const context = resolveContext?.(id);
    const session = context?.session;
    const scope = context?.videoScope || (context?.homeModuleId ? 'home/'+context.homeModuleId : 'page/'+context?.pageId);
    const source = parseBoardVideo(url);
    const status = host.querySelector('small');
    const error = () => { status.textContent='无法播放，请检查视频地址、访问权限或格式。'; };
    const progress = playbackProgress(session ?? {},scope,{id,url});
    const play = host.querySelector('[data-play-platform]');
    if (source?.provider && play) {
      if (progress.prior) {
        const seconds = Math.floor(progress.prior.time);
        play.textContent='继续播放 · '+(progress.prior.estimated?'约 ':'')+
          Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      }
      play.addEventListener('click',()=>{
        const frame = document.createElement('iframe');
        play.replaceWith(frame);
        mountPlatformPlayer(frame,source,{progress,signal,onError:error});
      },{signal,once:true});
    } else {
      const video = host.querySelector('video');
      if (!video) continue;
      video.addEventListener('error',()=>{
        if (!video.getAttribute('src')?.startsWith('about:blank')) error();
      },{signal});
      if (video.error) error();
      mountDirectPlayer(video,{...source,src:video.getAttribute('src'),title:video.getAttribute('aria-label')},progress,signal);
      window.addEventListener('pagehide',progress.save,{signal});
    }
  }
  return () => controller.abort();
}
