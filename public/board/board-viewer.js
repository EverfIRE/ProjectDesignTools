import {parseBoardVideo} from '../core/board-video.js';
import {createVideoPreviews} from './board-video-preview.js';
import {mountDirectPlayer,mountPlatformPlayer,playbackProgress} from './board-video-player.js';
import {icon} from '../icons.js';
import {toast} from '../wiki-ui.js';
import {readBoardBlob} from './board-media.js';

export const playable = item => item?.kind === 'videoLink' || item?.kind === 'media' && (item.mime === 'image/gif' || item.mime.startsWith('video/'));

// Only one original is ever animated. Overview thumbnails stay still.
export function createBoardViewer({session, sameSession, stage, mark, resourceId}) {
  const previews=createVideoPreviews({stage,mark,sameSession});
  const lifetime=new AbortController();
  document.addEventListener('visibilitychange',mark,{signal:lifetime.signal});
  window.addEventListener('pagehide',close,{signal:lifetime.signal});
  const dialog = document.createElement('dialog');
  dialog.className = 'board-viewer';
  dialog.setAttribute('data-resource-library-disabled', '');
  dialog.setAttribute('aria-label', '查看白板媒体');
  dialog.innerHTML = `<header><strong></strong><span></span>
    <button type="button" title="按原始尺寸查看" class="board-original">原始尺寸</button>
    <a download aria-label="下载原件" title="下载原件">${icon('download',20)}</a>
    <button type="button" title="关闭" aria-label="关闭">${icon('close',22)}</button></header>
    <div class="board-display"></div>
    <button type="button" class="board-previous" aria-label="上一个">${icon('chevron',22)}</button>
    <button type="button" class="board-next" aria-label="下一个">${icon('chevron',22)}</button>`;
  const display = dialog.querySelector('.board-display');
  const original = dialog.querySelector('.board-original');
  const download = dialog.querySelector('a');
  let items = [], active = null;
  document.addEventListener('pointerdown',e=>{
    if (active?.wrapper && !stage.contains(e.target) && !e.target.closest?.('[data-board="stop"]')) close();
  },{capture:true,signal:lifetime.signal});
  stage.append(dialog);

  function stop() {
    if (!active) return;
    const {request, node, url, wrapper} = active;
    active = null;
    request.abort();
    node.onerror = null;
    node.remove(); wrapper?.remove();
    if (node.tagName === 'VIDEO') { node.pause(); node.removeAttribute('src'); node.load(); }
    if (url) URL.revokeObjectURL(url);
    download.removeAttribute('href');
    mark();
  }
  function close() {
    stop();
    if (dialog.open) dialog.close();
    items = [];
  }
  function error(message) {
    if (dialog.open) display.textContent = message;
    else { stop(); toast(message, 'error'); }
  }
  function showLink(item) {
    const source = parseBoardVideo(item.url);
    if (!source) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'board-playing board-video-link';
    const node = document.createElement(source.direct ? 'video' : 'iframe');
    active = {item, request:new AbortController(), node, wrapper, inline:true};
    const link = document.createElement('a'), button = document.createElement('button');
    link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = '原址打开';
    button.type = 'button'; button.title = '关闭播放'; button.setAttribute('aria-label',button.title);
    button.innerHTML = icon('close',18); button.onclick = close;
    const progress=playbackProgress(session,resourceId,item);
    const signal=active.request.signal;
    const onError=()=>toast('视频无法播放，请检查链接或在原址打开。','error');
    if (source.direct) {
      mountDirectPlayer(node,source,progress,signal);
      node.onerror=onError;
    } else mountPlatformPlayer(node,source,{signal,progress,onError});
    wrapper.append(node,link,button);
    if (progress.prior?.time>0) {
      const reset=document.createElement('button');
      reset.type='button';reset.className='board-play-reset';
      reset.textContent=progress.prior.estimated?'约 '+Math.floor(progress.prior.time)+' 秒 · 重播':'重播';
      reset.title=(progress.prior.estimated?'续播位置为估计值。':'')+(source.start?'从链接指定的时间重播':'从头播放');
      reset.onclick=()=>{stop();progress.update(0);progress.save();showLink(item);};
      wrapper.append(reset);
    }
    stage.append(wrapper); mark();
    // Browser autoplay policy can leave the native controls waiting for a second click.
    if (source.direct) node.play().catch(() => {});
  }
  async function show(item, inline) {
    stop();
    if (!sameSession()) return;
    if (item.kind === 'videoLink') return showLink(item);
    const video = item.mime.startsWith('video/');
    const node = document.createElement(video ? 'video' : 'img');
    const request = new AbortController();
    active = {item, request, node, inline};
    if (video) {
      node.playsInline = node.controls = true;
      node.muted = inline; node.autoplay = true;
      node.setAttribute('aria-label', item.name);
    } else node.alt = item.name;
    if (inline) {
      node.className = 'board-playing';
      stage.append(node); mark();
    } else {
      const index = items.indexOf(item);
      dialog.querySelector('strong').textContent = item.name;
      dialog.querySelector('span').textContent = (index + 1) + ' / ' + items.length;
      for (const btn of dialog.querySelectorAll(':scope > button')) btn.hidden = items.length <= 1;
      original.hidden = video; original.textContent = '原始尺寸';
      display.classList.remove('is-original');
      display.replaceChildren(node);
      if (!dialog.open) dialog.showModal();
    }
    try {
      // A shared video's authenticated URL supports range requests and seeking.
      let src;
      if (session.isShared) src = '/api/projects/' + encodeURIComponent(session.project.id) + '/assets/' + item.assetId;
      else {
        const blob = await readBoardBlob(session, item.assetId, {signal: request.signal, sameSession});
        if (request.signal.aborted || !sameSession()) return;
        src = active.url = URL.createObjectURL(blob);
      }
      node.onerror = () => error('无法播放或显示“' + item.name + '”，请检查原件是否可用或下载后查看。');
      node.src = src;
      if (!inline) { download.href = src; download.download = item.name; }
    } catch (problem) {
      if (!request.signal.aborted) error(problem.message);
    }
  }
  function step(by) {
    if (items.length > 1 && active) show(items[(items.indexOf(active.item) + by + items.length) % items.length], false);
  }
  dialog.querySelector('header button:last-child').onclick = close;
  dialog.querySelector('.board-previous').onclick = () => step(-1);
  dialog.querySelector('.board-next').onclick = () => step(1);
  original.onclick = () => {
    original.textContent = display.classList.toggle('is-original') ? '适应窗口' : '原始尺寸';
  };
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.target.tagName === 'VIDEO') return;
    if (['ArrowLeft','ArrowRight'].includes(e.key)) { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
  });
  return {
    open(item, elements) { items = elements.filter(el => el.kind === 'media'); show(item, false); },
    play(item) { if (playable(item)) show(item, true); },
    playing: () => active?.inline ? active.item.id : null,
    preview:previews.preview,
    place(index, camera, width, height) {
      previews.place(camera,width,height);
      if (!active?.inline) return;
      const item = index.get(active.item.id);
      if (!item || item.kind !== active.item.kind || item.url !== active.item.url || !sameSession()) { stop(); return; }
      const {zoom, x, y} = camera;
      const left = item.x * zoom + x, top = item.y * zoom + y, w = item.w * zoom, h = item.h * zoom;
      if (left >= width || top >= height || left + w < 0 || top + h < 0) { stop(); return; }
      Object.assign((active.wrapper || active.node).style, {left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px'});
    },
    close,
    destroy() { lifetime.abort();close();previews.destroy();dialog.remove(); },
  };
}
