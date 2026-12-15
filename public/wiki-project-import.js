import {confirmedWpsIdentity} from './wps-login.js';
import {projectAccessFields,bindProjectAccessFields} from './project-access-fields.js';
import {$,esc,icon,modal,closeModal} from './wiki-ui.js';

import { PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL } from './core/project-asset-types.js';

const bytes=value=>value>=1024*1024?`${(value/1024/1024).toFixed(1)} MiB`:`${Math.ceil(value/1024)} KiB`;
const busy=phase=>phase==='uploading'||phase==='checking';
export function importActionLabel(state){
 return ({uploading:'项目导入 · 上传中',checking:'项目导入 · 校验中',ready:'继续导入项目',committing:'项目导入 · 恢复中',uncertain:'查询导入结果',complete:'打开导入项目'})[state.phase]||'导入项目 ZIP';
}
function summaryHtml(summary){
 return `<div class="project-import-source"><strong>${esc(summary.name)}</strong><small>备份项目 ${esc(summary.sourceProjectId)} · 版本 ${Number(summary.sourceRevision)||0}</small></div><dl class="project-import-counts"><div><dt>页面</dt><dd>${Number(summary.pages)||0}<small>含回收站 ${Number(summary.archivedPages)||0}</small></dd></div><div><dt>图表</dt><dd>${Number(summary.documents)||0}</dd></div><div><dt>媒体文件</dt><dd>${Number(summary.assets)||0}<small>${bytes(Number(summary.mediaBytes)||0)}</small></dd></div><div><dt>首页模块</dt><dd>${Number(summary.homeModules)||0}</dd></div></dl>${summary.externalReferences?`<p class="hint-note">${Number(summary.externalReferences)} 处外部媒体引用将保留原网址，备份中没有对应文件。</p>`:''}`;
}

/** One presentation of the import controller. Closing this dialog never cancels a commit. */
export function createProjectImportWizard({controller,getNickname=()=>'',onOpen=()=>null,session}={}){
 let visible=false,phase='',fileName='',fields={},localError='',accessBinding=null;
 const root=()=>$('#project-import-root');
 function capture(){const form=$('#project-import-form');if(form&&root()?.contains(form))fields=Object.fromEntries(new FormData(form));}
 function clearPasswords(){const form=$('#project-import-form');for(const name of ['password','confirmPassword','readerPassword']){delete fields[name];if(form&&root()?.contains(form)&&form.elements[name])form.elements[name].value='';}}
 function render(value=controller.snapshot(),force=false){
  if(!visible||!root()||!$('#wiki-modal').open)return;
  if(value.fileName!==fileName){fields={};fileName=value.fileName;localError='';}
  if(!force&&busy(phase)&&busy(value.phase)){
   phase=value.phase;const progress=$('#project-import-progress');progress.max=value.total||1;progress.value=value.loaded||0;
   $('#project-import-progress-text').textContent=value.phase==='checking'?'正在校验备份内容…':`已上传 ${bytes(value.loaded)} / ${bytes(value.total)}`;
   progress.hidden=value.phase==='checking';return;
  }
  if(!force&&phase==='ready'&&value.phase==='ready'){
   $('#project-import-error').textContent=value.error||localError;return;
  }
  capture();accessBinding?.dispose();accessBinding=null;phase=value.phase;const error=value.error||localError;
  if(busy(phase)){
   root().innerHTML=`<div class="project-import-source"><strong>${esc(value.fileName)}</strong></div><div class="project-import-progress"><progress id="project-import-progress" max="${value.total||1}" value="${value.loaded||0}" aria-label="备份上传进度" ${phase==='checking'?'hidden':''}></progress><p id="project-import-progress-text" role="status">${phase==='checking'?'正在校验备份内容…':`已上传 ${bytes(value.loaded)} / ${bytes(value.total)}`}</p></div><div class="modal-actions"><button class="button quiet" type="button" data-import-cancel>取消导入</button></div>`;
  }else if(phase==='ready'){
   const s=value.summary;fields.name??=s.name;fields.nickname??=getNickname();fields.accessMode??='protected';
   root().innerHTML=`${summaryHtml(s)}<p class="hint-note">恢复为新的服务器工程，并选择访问方式。现有项目保留。</p><form id="project-import-form"><div class="field-grid"><label class="field"><span>新项目名称</span><input name="name" required maxlength="120" value="${esc(fields.name)}"></label><label class="field"><span>你的昵称</span><input name="nickname" required maxlength="48" autocomplete="nickname" value="${esc(fields.nickname)}"></label></div>${projectAccessFields({accessMode:fields.accessMode,confirmPassword:true})}<div id="project-import-error" class="form-error" role="alert">${esc(error)}</div><div class="modal-actions"><button type="button" class="button quiet" data-import-cancel>重新选择备份</button><button type="submit" class="button primary">导入为服务器工程 ${icon('arrow',14)}</button></div></form>`;
   for(const name of ['password','confirmPassword','readerPassword','wpsMembers'])if(fields[name])$('#project-import-form').elements[name].value=fields[name];
   accessBinding=bindProjectAccessFields($('#project-import-form'),{session});
  }else if(phase==='committing'){
   root().innerHTML=`<div class="project-import-state" role="status"><span class="spin"></span><h3>正在恢复项目…</h3><p>完成后可在此打开新项目。</p></div><div class="modal-actions"><button class="button quiet" type="button" data-import-close>关闭窗口</button></div>`;
  }else if(phase==='uncertain'){
   root().innerHTML=`<div class="project-import-state"><h3>${value.recovering?'正在查询导入结果…':'确认导入结果'}</h3><p role="status">${esc(error||'正在向服务器确认备份状态。')}</p></div><div class="modal-actions"><button class="button quiet" type="button" data-import-close>关闭窗口</button><button class="button primary" type="button" data-import-recheck ${value.recovering?'disabled':''}>查询结果</button></div>`;
  }else if(phase==='complete'){
   clearPasswords();root().innerHTML=`<div class="project-import-state"><span class="project-import-success">${icon('check',26)}</span><h3>项目已导入</h3><p><strong>${esc(value.projectName)}</strong></p><div class="project-code">${esc(value.projectId)}</div></div><div id="project-import-error" class="form-error" role="alert">${esc(localError)}</div><div class="modal-actions"><button class="button quiet" type="button" data-import-close>稍后打开</button><button class="button primary" type="button" data-import-open>打开项目 ${icon('arrow',14)}</button></div>`;
  }else{
   clearPasswords();root().innerHTML=`<label class="project-import-drop" id="project-import-drop" for="project-zip-file">${icon('upload',28)}<strong>选择或拖入项目 ZIP</strong><span>使用工作空间中“下载完整 ZIP”生成的备份，最大 ${PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL}</span><input type="file" id="project-zip-file" accept=".zip,application/zip,application/x-zip-compressed" aria-label="选择项目 ZIP 备份"></label><div class="form-error" role="alert">${esc(error)}</div>`;
  }
 }
 function open(file){
  capture();clearPasswords();accessBinding?.dispose();accessBinding=null;visible=true;phase='';localError='';
  const dialog=modal('导入项目 ZIP','', '<div id="project-import-root" class="project-import-root"></div>',{wide:true});
  const container=root();
  container.addEventListener('input',capture);
  container.addEventListener('change',event=>{if(event.target.id==='project-zip-file'&&event.target.files[0]){clearPasswords();controller.upload(event.target.files[0]);}});
  container.addEventListener('submit',event=>{if(event.target.id!=='project-import-form')return;event.preventDefault();capture();localError='';controller.commit(fields,confirmedWpsIdentity(event.target));});
  container.addEventListener('click',async event=>{
   const el=event.target.closest('button');if(!el)return;
   if(el.hasAttribute('data-import-cancel')){fields={};localError='';await controller.cancel();}
   else if(el.hasAttribute('data-import-close'))closeModal();
   else if(el.hasAttribute('data-import-recheck'))controller.recheck();
   else if(el.hasAttribute('data-import-open')){el.disabled=true;try{localError=await onOpen(controller.getResult())||'';}catch(error){localError=error.message;}if(root()){render(controller.snapshot(),true);el.disabled=false;}}
  });
  container.addEventListener('dragover',event=>{if(event.target.closest('#project-import-drop')){event.preventDefault();$('#project-import-drop').classList.add('drag-over');}});
  container.addEventListener('dragleave',event=>{if(!container.contains(event.relatedTarget))$('#project-import-drop')?.classList.remove('drag-over');});
  container.addEventListener('drop',event=>{if(!event.target.closest('#project-import-drop'))return;event.preventDefault();const file=event.dataTransfer.files[0];if(file){clearPasswords();controller.upload(file);}});
  // A close event can be queued by the preceding dialog step. It must not
  // mark this already reopened wizard invisible and freeze its progress UI.
  const onClose=()=>{if(dialog.open)return;capture();clearPasswords();accessBinding?.dispose();accessBinding=null;visible=false;dialog.removeEventListener?.('close',onClose);};
  dialog.addEventListener('close',onClose);
  render(controller.snapshot(),true);if(file)controller.upload(file);
 }
 return {open,update:render,isVisible:()=>visible&&!!root()&&$('#wiki-modal').open};
}
