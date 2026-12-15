import {isArchivedRendering} from './core/render-archive.js';
import {renderMaterialBlock,mountMaterialBlocks} from './material-view.js';

export async function openRenderingEditor(options) {
  const language=options.webgl?.language;
  if(language==='material'){
    const {openMaterialWorkspace}=await import('./material-workspace.js');
    return openMaterialWorkspace(options);
  }
  if(!isArchivedRendering(language)){
    const {openWebGLEditor}=await import('./webgl-editor.js');
    return openWebGLEditor(options);
  }
  const {webgl,getAssetSession,onClose}=options;
  const dialog=document.createElement('dialog');dialog.className='wiki-modal';
  const source={...webgl,id:'legacy'};
  dialog.innerHTML='<div class="modal-body">'+renderMaterialBlock(source)+'<div class="modal-actions">'+
    '<button class="button primary" data-close>关闭</button></div></div>';
  document.body.append(dialog);dialog.showModal();
  const dispose=mountMaterialBlocks(dialog,{getAssetSession});
  function close(){dispose();dialog.close();dialog.remove();onClose?.();}
  dialog.querySelector('[data-close]').onclick=close;
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  options.bindPeers?.(dialog);
  return {close};
}
