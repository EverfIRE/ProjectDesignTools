import {esc,icon} from './wiki-ui.js';
import {projectAssetDownloadName,projectAssetDownloadUrl} from './core/project-asset-types.js';

export function renderPdfBlock(block,{editable,caption}){
 if(!block.url)return `<div class="media-placeholder">${icon('pdf',28)}<strong>尚未添加 PDF</strong>${editable?`<button class="button outline small" data-media-block="${esc(block.id)}">上传或选择 PDF</button>`:''}</div>`;
 const title=block.alt||block.caption||'PDF 文档';
 return `<figure class="media-figure pdf-figure">
   <div class="pdf-block" data-component-interactive data-pdf-url="${esc(block.url)}" data-pdf-title="${esc(title)}">
    <p class="pdf-block-status" role="status">${icon('pdf',20)} ${esc(title)}</p>
   </div>${caption}</figure>`;
}

// A dialog reuses the live canvas, outline and zoom instead of opening a second file.
function enableReadingMode(host,viewer,signal){
 const button=viewer.querySelector('[data-pdf-enlarge]');
 const dialog=host.ownerDocument.createElement('dialog');
 dialog.className='pdf-reading-dialog';
 dialog.setAttribute('aria-label',host.dataset.pdfTitle);
 host.append(dialog);
 const label=()=>{button.textContent=dialog.open?'退出放大':'放大阅读';};
 button.addEventListener('click',()=>{
  if(dialog.open){dialog.close();return;}
  dialog.append(viewer);
  dialog.showModal();
  label();
  button.focus({preventScroll:true});
 },{signal});
 dialog.addEventListener('close',()=>{
  if(dialog.open||signal.aborted)return;
  host.prepend(viewer);
  label();
  button.focus({preventScroll:true});
 },{signal});
 host.addEventListener('keydown',event=>{
  if(event.key==='Escape' || event.key==='Delete' || event.key==='Backspace')event.stopPropagation();
 },{signal});
 signal.addEventListener('abort',()=>dialog.remove(),{once:true});
}

function watchBlock(host,source){
 let events,assertAccess,downloadable,started=false;
 const file={url:host.dataset.pdfUrl,name:host.dataset.pdfTitle,mime:'application/pdf'};
 const reset=message=>{
  events?.abort();
  events=assertAccess=undefined;
  const status=host.ownerDocument.createElement('p');
  status.className='pdf-block-status';
  status.setAttribute('role','status');
  status.textContent=message;
  const retry=host.ownerDocument.createElement('button');
  retry.type='button';
  retry.className='button outline small';
  retry.textContent='重试';
  retry.onclick=()=>{retry.disabled=true;void load();};
  status.append(retry);
  host.replaceChildren(status);
 };
 const valid=()=>{
  if(!assertAccess||!host.isConnected)return false;
  try{assertAccess();return true;}catch{return false;}
 };
 async function load(){
  if(!host.isConnected || events)return;
  started=true;
  events=new AbortController();
  const {signal}=events;
  const canRead=()=>!signal.aborted&&valid();
  try{
   assertAccess=source?.captureAccess();
   if(!canRead())throw Error('当前工程暂时无法读取此 PDF。');
   downloadable=source.canDownload();
   let localBlob;
   const [{pdfReaderHTML,bindPdfReader},input]=await Promise.all([
    import('./pdf-reader.js'),source.pdfInput(file,{signal,onLocalBlob:blob=>{localBlob=blob;}}),
   ]);
   if(!canRead())throw Error('当前工程暂时无法读取此 PDF。');
   // Directory projects load assets on demand. A download needs a real URL
   // for the very same file the reader verified, even after a page reload.
   const url=downloadable&&(localBlob?URL.createObjectURL(localBlob):projectAssetDownloadUrl(file.url));
   if(url&&localBlob)signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true});
   const download=url?`<a class="pdf-download" download="${esc(projectAssetDownloadName(file.name,file.mime))}" href="${esc(url)}">下载</a>`:'';
   host.innerHTML=pdfReaderHTML({title:file.name,actions:download+'<button type="button" data-pdf-enlarge>放大阅读</button>'});
   const viewer=host.firstElementChild;
   enableReadingMode(host,viewer,signal);
   await bindPdfReader(viewer,input,{signal,canRead,canDownload:downloadable});
  }catch(error){
   if(!signal.aborted&&host.isConnected)reset(error.message||'无法读取 PDF，请检查工程附件。');
  }
 }
 return {
  load,
  refresh(){
   if(!started || valid()&&source.canDownload()===downloadable)return;
   reset('PDF 访问权限已变化。');
   void load();
  },
  dispose(){events?.abort();},
 };
}

export function mountPdfBlocks(root,source){
 const blocks=new Map();
 const observer=typeof IntersectionObserver!=='undefined'?new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries)if(isIntersecting){
   observer.unobserve(target);
   void blocks.get(target)?.load();
  }
 },{rootMargin:'180px'}):null;
 for(const host of root.querySelectorAll('[data-pdf-url]')){
  const block=watchBlock(host,source);
  blocks.set(host,block);
  if(observer)observer.observe(host);
  else void block.load();
 }
 return {
  refresh(){for(const block of blocks.values())block.refresh();},
  dispose(){observer?.disconnect();for(const block of blocks.values())block.dispose();blocks.clear();},
 };
}
