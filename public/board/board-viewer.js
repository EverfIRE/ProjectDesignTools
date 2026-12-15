import {icon} from '../icons.js';
import {toast} from '../wiki-ui.js';
import {readBoardBlob} from './board-media.js';

export const playable = item => item?.kind === 'media' && (item.mime === 'image/gif' || item.mime.startsWith('video/'));

// Only one original is ever animated. Overview thumbnails stay still.
export function createBoardViewer({session, sameSession, stage, mark}) {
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
  stage.append(dialog);

  function stop() {
    if (!active) return;
    const {request, node, url} = active;
    active = null;
    request.abort();
    node.onerror = null;
    node.remove();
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
  async function show(item, inline) {
    stop();
    if (!sameSession()) return;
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
    place(index, camera, width, height) {
      if (!active?.inline) return;
      const item = index.get(active.item.id);
      if (!item || !sameSession()) { stop(); return; }
      const {zoom, x, y} = camera;
      const left = item.x * zoom + x, top = item.y * zoom + y, w = item.w * zoom, h = item.h * zoom;
      if (left >= width || top >= height || left + w < 0 || top + h < 0) { stop(); return; }
      Object.assign(active.node.style, {left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px'});
    },
    close,
    destroy() { close(); dialog.remove(); },
  };
}
