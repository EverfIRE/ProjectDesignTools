/**
 * Write explicit plain text to the system clipboard, including LAN HTTP pages.
 * Resolves only after a successful native write; callers own success/failure UI.
 */
export async function writeClipboardText(value,{document:doc=globalThis.document}={}){
 const text=String(value??'');
 if(!doc)throw new Error('当前环境无法访问剪贴板。');
 const view=doc.defaultView??globalThis.window;
 const clipboard=view?.navigator?.clipboard??globalThis.navigator?.clipboard;
 if(view?.isSecureContext&&typeof clipboard?.writeText==='function'){
  try{await clipboard.writeText(text);return true;}catch{/* A denied API may still allow the user-triggered legacy copy. */}
 }
 return copyThroughSelection({'text/plain':text},doc);
}

/** Write text and custom formats during the same user-initiated copy. */
export function writeClipboardFormats(formats,{document:doc=globalThis.document}={}){
 if(!doc)throw new Error('当前环境无法访问剪贴板。');
 return copyThroughSelection(formats,doc);
}

function copyHost(doc,activeElement){
 // A textarea outside a modal dialog is inert and cannot become the copy target.
 const activeDialog=activeElement?.closest?.('dialog[open]');
 if(activeDialog)return activeDialog;
 try{
  const modalDialogs=doc.querySelectorAll('dialog:modal');
  if(modalDialogs.length)return modalDialogs[modalDialogs.length-1];
 }catch{/* Older browsers may not support :modal. */}
 const dialogs=doc.querySelectorAll('dialog[open]');
 return dialogs[dialogs.length-1]??doc.body;
}

function copyThroughSelection(formats,doc){
 const previousFocus=doc.activeElement;
 let previousInputSelection=null,previousRanges=null;
 try{
  if(typeof previousFocus?.selectionStart==='number')previousInputSelection={start:previousFocus.selectionStart,end:previousFocus.selectionEnd,direction:previousFocus.selectionDirection};
  const selection=doc.getSelection?.();
  if(selection)previousRanges=Array.from({length:selection.rangeCount},(_,index)=>selection.getRangeAt(index).cloneRange());
 }catch{/* Some input types and detached ranges do not expose a selection. */}
 const area=doc.createElement('textarea');
 area.value=formats['text/plain']||' '; // Ensure a copy event for the empty-string case, too.
 area.readOnly=true;
 area.tabIndex=-1;
 area.style.cssText='position:fixed;top:0;left:0;width:2px;height:2px;opacity:0;pointer-events:none;padding:0;border:0;font-size:16px';
 let written=false,writeError=null;
 const onCopy=event=>{
  // Keep the graph's document-level copy shortcut from replacing this payload.
  event.preventDefault();
  event.stopImmediatePropagation();
  try{
   if(!event.clipboardData)throw new Error('浏览器未提供剪贴板写入事件。');
   event.clipboardData.clearData?.();
   for(const [type,value] of Object.entries(formats))event.clipboardData.setData(type,value);
   written=true;
  }catch(error){writeError=error;}
 };
 try{
  copyHost(doc,previousFocus).append(area);
  area.focus({preventScroll:true});
  area.select();
  area.setSelectionRange(0,area.value.length);
  if(doc.activeElement!==area)throw new Error('无法选中待复制文本。');
  doc.addEventListener('copy',onCopy,true);
  const accepted=doc.execCommand('copy');
  if(!accepted||!written||writeError)throw writeError??new Error('浏览器未确认剪贴板写入。');
  return true;
 }finally{
  doc.removeEventListener('copy',onCopy,true);
  area.remove();
  try{if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});}catch{}
  try{
   if(previousRanges){const selection=doc.getSelection?.();selection?.removeAllRanges();for(const range of previousRanges)selection?.addRange(range);}
   if(previousInputSelection&&previousFocus?.isConnected)previousFocus.setSelectionRange(previousInputSelection.start,previousInputSelection.end,previousInputSelection.direction);
  }catch{/* A removed input or invalidated range must not turn a successful copy into a failure. */}
 }
}
