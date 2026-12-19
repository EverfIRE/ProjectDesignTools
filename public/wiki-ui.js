import {icon as graphIcon} from './icons.js';
import {writeClipboardText} from './clipboard.js';
export const $=selector=>document.querySelector(selector);
import {esc} from './core/escape-html.js';
export {esc};
const paths={
 chart:'<path d="M3 3v18h18M4 14c3-12 6 10 9-2s5-1 7-7"/>',
 home:'<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',edit:'<path d="m15 4 5 5M4 20l5-1L21 7l-5-5L4 14z"/>',
 star:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>',
 cube:'<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>',
 pdf:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5"/>',
 image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-7 5 7"/>',video:'<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-4v12l-6-4"/>',
 grip:'<circle cx="8" cy="5" r="1"/><circle cx="16" cy="5" r="1"/><circle cx="8" cy="12" r="1"/><circle cx="16" cy="12" r="1"/><circle cx="8" cy="19" r="1"/><circle cx="16" cy="19" r="1"/>',
 text:'<path d="M4 5h16M12 5v15M8 20h8"/>',heading:'<path d="M5 4v16M19 4v16M5 12h14"/>',callout:'<path d="M4 4h16v13H9l-5 4zM8 8h8M8 12h5"/>',
 columns:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M12 4v16"/>',tag:'<path d="M3 3h8l10 10-8 8L3 11z"/><circle cx="7.5" cy="7.5" r="1"/>',
 menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',up:'<path d="m6 15 6-6 6 6"/>',chevrons:'<path d="m8 6-5 6 5 6m8-12 5 6-5 6"/>',quote:'<path d="M4 5h6v8H5c0 4 1 5 4 6M14 5h6v8h-5c0 4 1 5 4 6"/>',
 external:'<path d="M14 3h7v7m-1-6-9 9M10 5H3v16h16v-7"/>',undo:'<path d="m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12"/>',play:'<path d="m8 4 13 8-13 8z"/>',shield:'<path d="m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6"/>'
};
export function icon(name,size=18){return paths[name]?`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`:graphIcon(name,size);}
export function toast(message,type='info'){
 const region=$('#toast-region');
 if(type==='error'&&[...region.querySelectorAll('.toast.error span')].some(label=>label.textContent===message))return;
 const item=document.createElement('div');item.className=`toast ${type}`;
 item.innerHTML=icon(type==='error'?'help':'check',17)+`<span>${esc(message)}</span>`;
 region.append(item);setTimeout(()=>item.remove(),type==='error'?8500:4200);
}
export function modal(title,description,body,{wide=false}={}){const dialog=$('#wiki-modal');dialog.classList.toggle('wide',wide);$('#modal-content').innerHTML=`<header class="modal-head"><div><h2>${esc(title)}</h2>${description?`<p>${esc(description)}</p>`:''}</div><button class="icon-btn" data-modal-close aria-label="关闭弹窗">${icon('close')}</button></header><div class="modal-content">${body}</div>`;if(!dialog.open)dialog.showModal();dialog.querySelectorAll('[data-modal-close]').forEach(b=>b.onclick=()=>dialog.close());return dialog;}
export function closeModal(){$('#wiki-modal').close();}
export async function copyText(value,message='已复制'){
 const sourceDialog=$('#wiki-modal'),sourceOpen=sourceDialog?.open,sourceContent=$('#modal-content'),sourceHead=sourceContent?.firstElementChild;
 try{await writeClipboardText(value);toast(message);return true;}catch{
  // Clipboard permission can resolve after the shared dialog has been closed or reused.
  if($('#wiki-modal')!==sourceDialog||sourceDialog?.open!==sourceOpen||$('#modal-content')!==sourceContent||sourceContent?.firstElementChild!==sourceHead){toast('自动复制失败，请重新复制。','error');return false;}
  const dialog=modal('复制文本','当前浏览器限制了剪贴板，请选中文字后手动复制。',`<textarea class="copy-area" readonly aria-label="待复制文本">${esc(value)}</textarea>`);const input=dialog.querySelector('textarea.copy-area');input?.focus({preventScroll:true});input?.select();return false;
 }
}
export function downloadFile(name,text,type='text/plain;charset=utf-8'){const blob=new Blob([text],{type}),url=URL.createObjectURL(blob);modal('文件已准备好','点击保存文件，或直接复制文件文本。',`<div class="download-file">${icon('file',30)}<div><strong>${esc(name)}</strong><small>${(blob.size/1024).toFixed(1)} KB</small></div></div><div class="modal-actions"><button class="button quiet" id="copy-export">${icon('copy',16)} 复制文件文本</button><a class="button primary" href="${url}" download="${esc(name)}">${icon('download',16)} 保存文件</a></div><details><summary>查看文件内容</summary><textarea class="copy-area" readonly aria-label="导出文件内容">${esc(text)}</textarea></details>`);$('#copy-export').onclick=()=>copyText(text);setTimeout(()=>URL.revokeObjectURL(url),600000);}
export const fileName=name=>String(name||'项目页面').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,100);
export function dateText(value){try{return new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',timeZone:'Asia/Shanghai'}).format(new Date(value));}catch{return '';}}
export function readStore(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
export function writeStore(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{toast('浏览器存储空间不足，请先导出备份。','error');return false;}}
export function button(label,action,iconName='plus',classes='button quiet'){return `<button class="${classes}" data-action="${action}">${icon(iconName,16)}<span>${esc(label)}</span></button>`;}
