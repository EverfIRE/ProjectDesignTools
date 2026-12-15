import {renderPlot,mountPlot} from './plot-view.js';
import {defaultPlot} from './core/plot.js';

/** For integration in the page editor's existing dialog or draft panel. */
export function mountPlotEditor(container,{plot=defaultPlot(),editable=true,onSave,onClose}={}){
  container.innerHTML=renderPlot(plot,{editable:editable===true,editor:true});
  const controller=mountPlot(container,{plot,editable:editable===true,editor:true,onSave});
  if(!controller)throw new Error('绘图配置无法打开');
  return {...controller,close(){controller.destroy();onClose?.();}};
}

/** Optional standalone editor. Consumers can use mountPlotEditor in their own modal. */
export function openPlotEditor(options={}){
  const document=options.container?.ownerDocument||globalThis.document;
  if(!document)throw new Error('绘图编辑器需要浏览器环境');
  const previousFocus=document.activeElement,dialog=document.createElement('dialog');
  dialog.className='formula-plot-dialog';
  dialog.innerHTML='<header class="formula-plot-dialog__header"><h2>编辑函数图</h2><button type="button" data-plot-dialog-close aria-label="关闭绘图编辑器">关闭</button></header><div class="formula-plot-dialog__body"></div>';
  document.body.append(dialog);
  const mounted=mountPlotEditor(dialog.querySelector('.formula-plot-dialog__body'),options);
  let closed=false;
  const close=()=>{if(closed)return;closed=true;mounted.destroy();dialog.close?.();dialog.remove();previousFocus?.focus?.();options.onClose?.();};
  const requestClose=()=>{if(mounted.isSaving())return false;if(mounted.isDirty()&&!document.defaultView.confirm('放弃尚未保存的公式配置并关闭？'))return false;close();return true;};
  dialog.querySelector('[data-plot-dialog-close]').addEventListener('click',requestClose);
  dialog.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
  if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
  options.bindPeers?.(dialog,{isDirty:mounted.isDirty,isBusy:mounted.isSaving,replace:mounted.replaceSaved,draft:mounted.getDraft});
  return {...mounted,dialog,close,requestClose,destroy:close};
}
