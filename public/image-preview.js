import { safeUrl } from './core/wiki-url.js';
import { renderedMediaURL } from './local-media.js';
import { bindAttachmentImageZoom } from './document-preview-zoom.js';

let active;
export function refreshImagePreview(){
  if(active && !active.isCurrent())active.close();
}

const symbol = path => '<svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';

// Keep the originating library or editor mounted, including its selection and scroll position.
export function showImagePreview({url,title,alt,isCurrent=()=>true,onDetails}){
  const source=safeUrl(url,{image:true});
  if(!source||!isCurrent())throw Error('图片已移除或地址不可用，请重新选择。');
  active?.close();
  const dialog=document.createElement('dialog');
  dialog.className='image-preview';
  dialog.setAttribute('aria-label','图片预览');
  dialog.setAttribute('data-resource-library-disabled','');
  dialog.innerHTML=`<header>
    <strong></strong><span class="image-preview__dimensions"></span>
    <span class="image-preview__space"></span>
    ${onDetails?'<button type="button" data-image-details>资料详情</button>':''}
    <button type="button" data-image-close aria-label="关闭图片预览" title="关闭（Esc）">${symbol('M6 6l12 12M18 6L6 18')}</button>
  </header>
  <div class="image-preview__viewport" tabindex="0" autofocus aria-label="图片，可滚轮缩放、拖动查看、双击切换大小">
    <div class="image-preview__stage"><img class="lightbox-media" draggable="false" decoding="async"></div>
  </div>
  <div class="image-preview__message" role="status"><span>正在加载图片…</span><button type="button" data-image-retry hidden>重试</button></div>
  <footer>
    <span class="image-preview__hint">滚轮缩放 · 拖动查看 · 双击切换</span>
    <div role="group" aria-label="图片缩放" class="image-preview__tools">
      <button type="button" data-image-out aria-label="缩小" title="缩小（−）">${symbol('M5 12h14')}</button>
      <output aria-label="缩放比例">—</output>
      <button type="button" data-image-in aria-label="放大" title="放大（+）">${symbol('M5 12h14M12 5v14')}</button>
      <span></span>
      <button type="button" data-image-actual aria-label="实际大小" title="实际大小（1）">1:1</button>
      <button type="button" data-image-fit title="适应窗口（0）">${symbol('M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M8 9h8v6H8z')}适应窗口</button>
    </div>
  </footer>`;
  const get=selector=>dialog.querySelector(selector);
  const image=get('img'),viewport=get('.image-preview__viewport'),stage=image.parentElement;
  const message=get('.image-preview__message'),retry=get('[data-image-retry]');
  const label=title||alt||'图片预览';
  get('strong').textContent=label;
  get('strong').title=label;
  image.alt=alt||label;
  document.body.append(dialog);
  dialog.showModal();
  const zoom=bindAttachmentImageZoom(stage,viewport,image,{
    interactive:true,isSideways:()=>false,position:()=>{},canRead:()=>dialog.open,
    onChange:({percent,canZoomIn,canZoomOut})=>{
      get('[data-image-out]').disabled=!canZoomOut;
      get('[data-image-in]').disabled=!canZoomIn;
      get('output').textContent=image.naturalWidth?percent+'%':'—';
      get('[data-image-fit]').disabled=get('[data-image-actual]').disabled=!image.naturalWidth;
    }
  });
  const close=()=>{if(dialog.open)dialog.close();};
  const view=active={close,isCurrent};
  const failed=()=>{
    if(!dialog.open||image.getAttribute('src')?.startsWith('about:blank#'))return;
    message.hidden=false;
    message.firstElementChild.textContent='图片加载失败，请检查文件是否可用或访问权限。';
    retry.hidden=false;
  };
  // The directory loader removes src if the backing file cannot be read.
  const observer=new MutationObserver(()=>{if(!image.hasAttribute('src'))failed();});
  observer.observe(image,{attributes:true,attributeFilter:['src']});
  function load(){
    if(!isCurrent()){close();return;}
    retry.hidden=true;
    message.firstElementChild.textContent='正在加载图片…';
    const src=renderedMediaURL(source);
    if(src)image.src=src;else failed();
  }
  image.onload=()=>{
    if(!dialog.open)return;
    if(!isCurrent()){close();return;}
    message.hidden=true;
    get('.image-preview__dimensions').textContent=image.naturalWidth+' × '+image.naturalHeight;
    zoom.fit();
  };
  image.onerror=failed;
  retry.onclick=load;
  get('[data-image-close]').onclick=close;
  get('[data-image-in]').onclick=()=>zoom.zoomByStep(1);
  get('[data-image-out]').onclick=()=>zoom.zoomByStep(-1);
  get('[data-image-fit]').onclick=zoom.fit;
  get('[data-image-actual]').onclick=zoom.actual;
  if(onDetails)get('[data-image-details]').onclick=()=>{close();if(isCurrent())onDetails();};
  dialog.addEventListener('click',event=>{
    event.stopPropagation();
    if(event.target===stage||event.target===viewport)close();
  });
  dialog.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.altKey||event.metaKey||event.ctrlKey||event.isComposing)return;
    const key=event.key;
    if(key==='+'||key==='=')zoom.zoomByStep(1);
    else if(key==='-'||key==='_')zoom.zoomByStep(-1);
    else if(key==='0')zoom.fit();
    else if(key==='1')zoom.actual();
    else if(key==='Escape')close();
    else return;
    event.preventDefault();
  });
  window.addEventListener('hashchange',close);
  dialog.addEventListener('close',()=>{
    window.removeEventListener('hashchange',close);
    if(active===view)active=undefined;
    zoom.dispose();
    observer.disconnect();
    image.onload=image.onerror=null;
    dialog.remove();
  },{once:true});
  load();
  return close;
}
