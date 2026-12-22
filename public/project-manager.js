import {startLocalAiChecks} from './project-ai-checks.js';
import {confirmedWpsIdentity,readWpsStatus,openWpsLogin,showProfileAvatar} from './wps-login.js';
import {createProjectImportTransport} from './project-import.js';
import {createLocalProject} from './wiki-demo.js';
import {activateLocalMedia,clearLocalMedia} from './local-media.js';
import {mountLocalDiscovery} from './local-discovery-ui.js';
import {prepareLocalBackup,readProjectBackup,fetchServerBackup,deleteServerProject,copyLocalToServer,migrateLocalToServer,migrateServerToLocal} from './project-transfer.js';
import {projectURL,projectShareURL} from './project-navigation.js';
import {accessSummary,passwordRequired,bindJoinAccess} from './project-access-ui.js';
import {projectAccessFields,bindProjectAccessFields,projectAccessValues} from './project-access-fields.js';
import {mountProjectAiAccess} from './project-ai-access-ui.js';
import {mountProjectPluginRules} from './project-plugin-rules-ui.js';
import {esc,fileName} from './wiki-ui.js';

const errorText=error=>error?.message||'操作未完成';
const operationError=(code,message)=>Object.assign(new Error(message),{code});
export function captureProjectSource(session){
 return {projectId:session.project?.id??null,localId:session.activeLocalProjectId??null,room:session.room?{...session.room}:null,
  project:session.project?{id:session.project.id,name:session.project.name,revision:session.project.revision}:null,
  localVersion:session.localRecordVersion??null,workspaceId:session.workspace?.workspaceId??null,repository:session.localRepository};
}
export function assertProjectSource(session,source,{allowRevisionChange=false}={}){
 if((session.project?.id??null)!==source.projectId||(session.activeLocalProjectId??null)!==source.localId||
  (session.room?.projectId??null)!==(source.room?.projectId??null)||(session.room?.token??null)!==(source.room?.token??null)||
  (session.room?.clientId??null)!==(source.room?.clientId??null)||(session.workspace?.workspaceId??null)!==source.workspaceId||session.localRepository!==source.repository)
  throw operationError('STALE_PROJECT','当前工程或会话已改变，请重新打开操作。');
 if(!allowRevisionChange&&(session.project?.revision!==source.project?.revision||session.project?.name!==source.project?.name||(session.localRecordVersion??null)!==source.localVersion))
  throw operationError('STALE_REVISION','工程已更新，请重新读取状态后操作。');
}
// The directory input supplies Files without writable or persistent handles.
// Present only the selected root to the repository's normal folder validator.
function selectedFolder(files){
 let root;
 const paths=new Map();
 for(const file of files){
  const [name,...parts]=(file.webkitRelativePath||'').split('/');
  const path=parts.join('/');
  if(!name||root&&name!==root||!parts.length||[name,...parts].some(part=>!part||part==='.'||part==='..'||part.includes('\\'))||paths.has(path))
   throw new Error('请选择一个完整的络简工程文件夹。');
  root=name;
  paths.set(path,file);
 }
 if(!paths.has('manifest.json'))throw new Error('请选择包含 manifest.json 的络简工程文件夹。');
 function directory(name,prefix=''){
  return {kind:'directory',name,
   async getDirectoryHandle(child){return directory(child,`${prefix}${child}/`);},
   async getFileHandle(child){
    const file=paths.get(prefix+child);
    if(!file)throw new DOMException('File not found','NotFoundError');
    return {getFile:async()=>file};
   },
  };
 }
 return directory(root);
}
/** The wiki and graph editor use the same project list, lifecycle and migration. */
export function createProjectManager({session,show,close,getDialog,onExportMarkdown,onImportMarkdown,toast=()=>{},beforeSwitch=()=>{},onOpen=()=>{},onEmpty=()=>{},onImportServer,getRecovery=()=>({}),canRefresh=()=>false}){
 const checks=startLocalAiChecks(session);
 let busy=false,folderHandle=null,checking=false;const $=selector=>getDialog().querySelector(selector);
 const canDeleteCurrent=()=>!session.isShared||session.room?.access?.mode!=='wps'&&session.room?.access?.canDeleteProject===true;
 const directoryAvailable=()=>globalThis.isSecureContext&&typeof globalThis.showDirectoryPicker==='function';
 const canManageCurrent=()=>session.room?.access?.mode!=='wps'||session.room.access.canManageAccess===true;
 const idle=()=>{if(busy)throw operationError('EDITOR_BUSY','工程操作正在进行，请等待完成。');};
 const guard=async()=>{await beforeSwitch();await session.flushLocalWrites?.();};
 // The owner acquires synchronously, including while the draft guard/picker is
 // awaiting. A rejected contender never enters this finally or releases it.
 async function run(task,{guarded=true}={}){idle();busy=true;try{if(guarded)await guard();return await task();}finally{busy=false;}}
 const formError=(error,form)=>{if(error.code==='DIALOG_CLOSED')return;const target=form?(form.isConnected?form.querySelector('[data-project-error]'):null):$('[data-project-error]');if(target)target.textContent=errorText(error);else toast(errorText(error),'error');};
 const canShow=()=>{try{idle();return true;}catch(error){formError(error);return false;}};
 const pickWritableFolder=()=>{
  if(!directoryAvailable())throw new Error('当前浏览器不支持写入文件夹，请使用 HTTPS 地址在 Chrome 或 Edge 中打开。');
  return showDirectoryPicker({mode:'readwrite'});
 };
 const assertForm=form=>{if(!form.isConnected||!getDialog().open||$('[data-project-form]')!==form)throw operationError('DIALOG_CLOSED','操作表单已关闭，请重新打开。');};
 function submit(form,task,{guarded=true,onSuccess}={}){
  form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('[type="submit"]');try{const result=await run(async()=>{
   assertForm(form);button.disabled=true;const data=new FormData(form),expectedWps=confirmedWpsIdentity(form);if(guarded)await guard();assertForm(form);return await task(data,expectedWps);
  },{guarded:false});return onSuccess?await onSuccess(result):result;}catch(error){formError(error,form);}finally{if(button.isConnected&&!busy)button.disabled=false;}};
 }
 function fields({name='',server=true,storageChoice=false}={}){return `${storageChoice?'<label class="field"><span>保存位置</span><select name="storage"><option value="local">本地工程</option><option value="server">服务器工程</option></select></label>':''}<label class="field"><span>工程名称</span><input name="name" required maxlength="120" value="${esc(name)}" autofocus></label><label class="field"><span>昵称</span><input name="nickname" required maxlength="48" value="${esc(session.ordinaryNickname||'本机用户')}" autocomplete="nickname"></label><div data-server-fields ${server?'':'hidden'}>${storageChoice?'<p class="modal-note">服务端会为工程分配独立目录。</p>':''}${projectAccessFields({allowLater:storageChoice})}</div><div data-local-fields ${server?'hidden':''}>${storageChoice&&!directoryAvailable()?`<p class="modal-note" data-browser-local>工程保存在当前浏览器的本机存储中。清除站点数据会删除本地副本，请定期下载完整 ZIP。${session.workspace?.secureOrigin&&!globalThis.isSecureContext?` <a href="${esc(session.workspace.secureOrigin)}/" target="_blank" rel="noopener noreferrer">打开 HTTPS 工作空间选择文件夹</a>`:''}</p>`:'<button type="button" class="button outline small" data-choose-folder>选择本地文件夹</button><span class="folder-state" data-folder-state>请选择可写的空文件夹</span>'}</div>`;}
 function folderButton(){const button=$('[data-choose-folder]'),form=$('[data-project-form]');if(!button)return;button.onclick=async()=>{try{await run(async()=>{
  assertForm(form);const handle=await pickWritableFolder();assertForm(form);folderHandle=handle;$('[data-folder-state]').textContent='文件夹：'+handle.name;
 },{guarded:false});}catch(error){if(error.name!=='AbortError')formError(error,form);}};}
 const bindClose=()=>{$('[data-manager-close]')?.addEventListener('click',()=>{if(!busy)close();});};
 function bindLifetime(binding,form){const dialog=getDialog();const ended=()=>{if(dialog.open&&form.isConnected)return;binding.dispose?.();dialog.removeEventListener?.('close',ended);};dialog.addEventListener?.('close',ended);return binding;}
 const bindAccess=(form,options={})=>bindLifetime(bindProjectAccessFields(form,{session,isCurrent:()=>{try{assertForm(form);return true;}catch{return false;}},...options}),form);
 async function activateMedia(){if(session.activeLocalProjectId)await activateLocalMedia(session.localRepository,session.activeLocalProjectId,{lazy:session.isDirectoryProject});else clearLocalMedia();}
 async function opened(){await activateMedia();close();await onOpen(session.project);}
 const exportBrowserButton=revision=>`<button type="button" class="button quiet small" data-browser-backup>导出浏览器副本 · 修订 ${esc(revision)}</button>`;
 function bindBrowserBackup(id,button=$('[data-browser-backup]')){
  if(!button)return;
  button.onclick=()=>run(async()=>{
   button.disabled=true;
   try{
    const bundle=await session.localRepository.exportBrowserBackup(id);
    const {blob}=await prepareLocalBackup(bundle);
    if(!button.isConnected)return;
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=fileName(bundle.project.name)+'_浏览器副本_'+bundle.project.revision+'.zip';
    link.className='button outline small';link.textContent=button.textContent.replace(/^导出/,'保存').replace(/ · 修订 .*/,' ZIP');
    button.replaceWith(link);setTimeout(()=>URL.revokeObjectURL(url),600000);
   }finally{button.disabled=false;}
  },{guarded:false}).catch(formError);
 }
 function folderProblem(error,id=error.localId){
  if(!id||!['LOCAL_FOLDER_DIVERGED','LOCAL_FOLDER_PERMISSION','LOCAL_FOLDER_INVALID','LOCAL_FOLDER_IDENTITY','LOCAL_FOLDER_WRITE_FAILED'].includes(error.code))return false;
  const choice=error.choice,permission=error.code==='LOCAL_FOLDER_PERMISSION';
  show(choice?'选择工程版本':permission?'需要文件夹授权':'无法读取工程文件夹','',`
   <p>${esc(error.message)}</p>
   ${choice?`<p class="modal-note">文件夹修订 ${esc(error.diskRevision)}，浏览器修订 ${esc(error.browserRevision)}。使用文件夹版本后，仍可从工作空间导出浏览器副本。</p>`:''}
   <div class="modal-actions project-manager-actions">
    ${Number.isSafeInteger(error.browserRevision)?exportBrowserButton(error.browserRevision):''}
    <button type="button" class="button quiet" data-folder-workspace>工作空间</button>
    ${!choice?'<button type="button" class="button outline" data-folder-select>重新选择原目录</button>':''}
    <button type="button" class="button primary" data-folder-retry>${choice?'使用文件夹版本':permission?'授权并打开':'重新读取'}</button>
   </div><p data-project-error class="form-error" role="alert"></p>`);
  bindBrowserBackup(id);
  $('[data-folder-workspace]').onclick=()=>manager.list();
  $('[data-folder-select]')?.addEventListener('click',event=>manager.openFolder(event.currentTarget,id));
  $('[data-folder-retry]').onclick=()=>openFromList(id,choice);
  return true;
 }
 function openFromList(id,choice){
  return manager.openLocal(id,{allowPrompt:true,choice}).catch(error=>{
   if(!folderProblem(error,id))formError(error);
  });
 }
 async function openedFolder(record){
  await session.openLocalProject(record.id);await opened();
  if(record.folderRecoveredFrom)toast('当前文件夹版本无法读取，已打开上一完整版本的本机副本。','warning');
  else if(record.reopened&&session.isDirectoryProject)toast('已读取文件夹版本 · 修订 '+session.project.revision);
 }
 async function fallback(){await session.openDemo();if(session.project)await opened();else {clearLocalMedia();close();await onEmpty();}}
 function folderImportForm(expectedId){
  if(!('webkitdirectory' in document.createElement('input'))){formError(new Error('当前浏览器无法选择工程文件夹。请使用“导入工程 ZIP”。'));return;}
  const source=captureProjectSource(session);
  show('导入工程文件夹','',`<form data-project-form><label class="field"><span>选择包含 manifest.json 的工程文件夹</span><input type="file" name="folder" webkitdirectory multiple required><small>当前环境只允许读取所选文件夹。已登记的工程可按工程 ID 打开。</small></label><p data-project-error class="form-error" role="status"></p><div class="modal-actions"><button class="button quiet" type="button" data-manager-close>取消</button><button class="button primary" type="submit">导入工程</button></div></form>`);
  bindClose();
  const form=$('[data-project-form]');
  submit(form,async data=>{
   assertProjectSource(session,source,{allowRevisionChange:true});
   form.querySelector('[data-project-error]').textContent='正在读取并校验工程文件…';
   const record=await source.repository.openFolder(selectedFolder(data.getAll('folder')),{bind:false,diskOnly:true,expectedId,preferredId:expectedId||source.localId});
   assertForm(form);
   assertProjectSource(session,source,{allowRevisionChange:true});
   await openedFolder(record);
  });
 }

 const aliasKey=(kind,record)=>session.storageKey('luojian:display-name:'+kind+':'+record.id);
 function displayName(kind,record){
  try{return localStorage.getItem(aliasKey(kind,record))||record.name;}catch{return record.name;}
 }
 function rowTitle(kind,record){
  const title=displayName(kind,record);
  return `<span class="workspace-title"><strong title="${esc(title)}">${esc(title)}</strong><button type="button" class="workspace-rename" data-rename-${kind}="${esc(record.id)}" title="修改显示名" aria-label="修改显示名 · ${esc(title)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5 4 4M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15z"/></svg></button></span>${title!==record.name?`<small>原名 · ${esc(record.name)}</small>`:''}`;
 }
 function rename(kind,record){
  if(!record||!canShow())return;
  const key=aliasKey(kind,record),title=displayName(kind,record);
  show('修改显示名','',`<form data-project-form><label class="field"><span>工作空间显示名</span><input name="displayName" maxlength="120" required autocomplete="off" value="${esc(title)}"></label>
   <p class="modal-note">仅在当前浏览器生效。工程原名为“${esc(record.name)}”，文件夹和工程内容保持不变。</p>
   <p data-project-error class="form-error" role="alert"></p><div class="modal-actions">
   ${title!==record.name?'<button class="button quiet" type="button" data-reset-name>恢复原名</button>':''}
   <button class="button quiet" type="button" data-alias-back>取消</button><button type="submit" class="button primary">保存</button></div></form>`);
  const form=$('[data-project-form]'),input=form.elements.displayName;
  input.focus();input.select();
  $('[data-alias-back]').onclick=()=>manager.list();
  $('[data-reset-name]')?.addEventListener('click',()=>{input.value=record.name;form.requestSubmit();});
  submit(form,async data=>{
   const value=data.get('displayName').trim();
   if(!value||value.length>120)throw Error('请输入 1 至 120 个字符的显示名。');
   if(key!==aliasKey(kind,record))throw Error('工作空间已切换，请重新打开。');
   try{if(value===record.name)localStorage.removeItem(key);else localStorage.setItem(key,value);}
   catch{throw Error('当前浏览器无法保存显示名，请检查站点存储权限。');}
   await listProjects();
  },{guarded:false});
 }
 async function listProjects(){
   show('工作空间','', '<p data-workspace-loading role="status">正在读取工程…</p>');const loading=$('[data-workspace-loading]');
   try{const [workspace,locals]=await Promise.all([session.refreshWorkspace(),session.listLocalProjects()]);if(!loading.isConnected||!getDialog().open)return {cancelled:true};
    const active=locals.find(item=>item.id===session.activeLocalProjectId);
    const projectRow=(kind,record)=>{
     const local=kind==='local',current=local?record===active:session.isShared&&session.room?.projectId===record.id;
     const id=esc(record.id),name=esc(displayName(kind,record));
     const detail=local?(record.kind==='demo'?'示例工程':record.directoryOnly?'本地文件夹':record.folderBound?'已绑定文件夹':'浏览器副本'):
      (record.access?.discoverable===false?'不公开':'公开')+' · '+id;
     const remove=local&&record.folderBound?'移除':'删除';
     return `<div class="project-row" data-storage="${kind}" ${local?'':'data-server-row="'+id+'"'} ${current?'data-current':''}>
      <span class="project-row-main">${rowTitle(kind,record)}<small>${local?'本地':'服务器'} · ${detail}${local&&current?' · 修订 '+esc(session.project.revision):''}</small></span>
      <button class="button quiet small" data-${kind}-open="${id}">${current?'当前':local?'打开':'加入'}</button>
      <details class="project-more"><summary aria-label="${name} 更多操作">•••</summary>
      <div>${local?'':'<small>'+esc(accessSummary(record.access))+'</small>'}
       ${local||(current?canDeleteCurrent():record.access?.mode!=='wps'&&record.access?.canDeleteProject===true)?`<button class="button danger small" data-${kind}-delete="${id}" aria-label="${remove} ${name}">${remove}</button>`:''}
      </div></details></div>`;
    };
    const servers=workspace.projects.filter(p=>p.access?.discoverable!==false);
    const hiddenCurrent=workspace.projects.find(p=>p.access?.discoverable===false&&session.isShared&&p.id===session.room?.projectId);
    const demo=session.workspace?.demoOnServer||!locals.some(p=>p.kind==='demo');
    show('工作空间','',`<div class="project-manager">
     <div class="workspace-actions">
      <button class="button primary" data-manager-create>新建工程</button>
      <button class="button outline" data-manager-join>加入工程</button>
      ${workspace.wpsSignIn&&workspace.secureOrigin?'<a class="button outline" data-secure-wps href="/api/auth/wps/workspace" target="_blank" rel="noopener noreferrer">在 HTTPS 登录 WPS 查看项目</a>':workspace.wpsSignIn?'<button class="button outline" data-workspace-wps>登录 WPS 查看项目</button>':''}
      <span data-workspace-account hidden></span>
      <details class="workspace-extra"><summary class="button quiet">导入与示例 ⌄</summary>
       <div><button class="button quiet" data-manager-open-folder>导入工程文件夹</button>
       <button class="button quiet" data-manager-import>导入工程 ZIP</button>
       ${demo?'<button class="button quiet" data-manager-demo>'+(session.workspace?.demoOnServer&&!session.demoRemoved?'打开示例工程':'恢复示例工程')+'</button>':''}</div>
      </details>
     </div>
     ${workspace.wpsSignInError?`<p class="form-error" role="status">${esc(workspace.wpsSignInError)}</p>`:''}
     <div class="workspace-filter"><div role="group" aria-label="按位置筛选">
      <button data-location="all" aria-pressed="true">全部</button>
      <button data-location="local" aria-pressed="false">本地</button>
      <button data-location="server" aria-pressed="false">服务器</button>
     </div><input data-discovery-query type="search" placeholder="搜索名称或编号" aria-label="搜索工程名称或编号"></div>
     <div class="workspace-projects">
      ${active?projectRow('local',active):''}${hiddenCurrent?projectRow('server',hiddenCurrent):''}
      ${locals.filter(p=>p!==active).map(p=>projectRow('local',p)).join('')}
      <div data-discovery-results>${servers.map(p=>projectRow('server',p)).join('')}</div>
      <p class="modal-note" data-discovery-empty hidden>没有匹配的工程。</p>
     </div>
     <section data-local-discovery aria-label="发现本地工程"></section>
     ${session.project?`<details class="workspace-tools"><summary>当前工程操作<span>${esc(active?displayName('local',active):displayName('server',session.project))}</span></summary>
      <div class="project-manager-actions">${canManageCurrent()&&session.writable?'<button class="button outline" data-manager-ai-rules>AI 写入规则</button>':''}${session.activeLocalProjectId?`<button class="button outline" data-manager-copy ${session.writable?'':'disabled'}>复制到服务器</button>`:''}<button class="button outline" data-manager-migrate ${session.writable&&canDeleteCurrent()?'':'disabled'}>${session.isShared?'迁移到本地':'迁移到服务器'}</button><button class="button outline" data-manager-download>${session.status==='expired'?'导出恢复副本':'下载完整 ZIP'}</button>${onExportMarkdown?'<button class="button outline" data-manager-export-md>导出工程 Markdown</button>':''}${onImportMarkdown&&session.writable?'<button class="button outline" data-manager-import-md>导入 Markdown</button>':''}${session.isShared&&canManageCurrent()?`<button class="button outline" data-manager-access ${session.writable?'':'disabled'}>访问设置</button>`:''}${!session.isShared?'<button class="button quiet" data-manager-folder>'+(session.isDirectoryProject?'从文件夹重新读取':'保存到本地文件夹')+'</button>':''}</div></details>`:''}
     <p data-project-error class="form-error" role="alert"></p></div>`);
    const account=$('[data-workspace-account]');
    // A workspace login is independent of an ordinary project's editable nickname.
    if(account&&!workspace.wpsSignIn&&!workspace.wpsSignInError)void readWpsStatus().then(status=>{
      if(!account.isConnected||!getDialog().open||!status.authenticated)return;
      account.textContent=status.identity.name||'WPS';
      account.title='当前 WPS 账号';
      showProfileAvatar(account,status.identity);
      account.hidden=false;
    }).catch(()=>{ /* An optional profile cannot block the local workspace. */ });
    const signIn=$('[data-workspace-wps]');
    if(signIn)signIn.onclick=async()=>{
     const current=()=>signIn.isConnected&&getDialog().open;
     signIn.disabled=true;
     try{await openWpsLogin({recoverLogin:true,isCurrent:current});if(current())await listProjects();}
     catch(error){if(current())formError(error);}
     finally{signIn.disabled=false;}
    };
    const priorEdits=session.priorEdits?.()||[];
    if(priorEdits.length) {
     const count=priorEdits.reduce((total,entry)=>total+entry.pending.length,0);
     const button=document.createElement('button');
     button.type='button';button.className='button outline';
     button.textContent=`导出原登录未确认的修改（${count} 项）`;
     button.onclick=()=>{
      const blob=new Blob([JSON.stringify({format:'linkweave-pending-edits',version:1,entries:priorEdits},null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download=priorEdits[0].projectId+'_未确认修改.json';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
     };
     ($('[data-manager-download]')||$('[data-manager-join]')).after(button);
    }
    if(active?.browserBackup){
     $('[data-manager-folder]').insertAdjacentHTML('afterend',exportBrowserButton(active.browserBackup.revision));
     bindBrowserBackup(active.id);
    }else if(active?.kind==='local'&&!active.folderBound){
     $('[data-manager-folder]').insertAdjacentHTML('afterend','<button type="button" class="button quiet" data-original-folder>关联原工程目录</button>');
     $('[data-original-folder]').onclick=event=>manager.openFolder(event.currentTarget,active.id);
    }
    const search=$('[data-discovery-query]');
    const managerNode=$('.project-manager');
    if(search&&managerNode){
     let location='all';
     const filters=[...managerNode.querySelectorAll('[data-location]')];
     const rows=[...managerNode.querySelectorAll('[data-storage]')];
     const filter=()=>{
      const query=search.value.trim().toLowerCase();
      for(const row of rows){
       const id=row.dataset.serverRow||row.querySelector('[data-local-open]').dataset.localOpen;
       row.hidden=(location!=='all'&&row.dataset.storage!==location)||
        !(row.querySelector('.project-row-main').textContent+' '+id).toLowerCase().includes(query);
      }
      const localDiscovery=$('[data-local-discovery]');
      localDiscovery.hidden=location==='server';
      const empty=$('[data-discovery-empty]');
      empty.hidden=rows.some(row=>!row.hidden);
      empty.textContent=query?'没有匹配的工程。':location==='local'?'尚未登记本地工程。':'暂无可见工程，可通过编号加入。';
     };
     for(const button of filters)button.onclick=()=>{
      location=button.dataset.location;
      for(const item of filters)item.setAttribute('aria-pressed',String(item===button));
      filter();
     };
     managerNode.addEventListener('click',event=>{
      for(const item of managerNode.querySelectorAll('details[open]'))if(!item.contains(event.target))item.open=false;
     });
     search.oninput=filter;filter();
    }
    for(const button of getDialog().querySelectorAll('[data-local-open]'))button.onclick=()=>openFromList(button.dataset.localOpen);
    for(const button of getDialog().querySelectorAll('[data-local-delete]'))button.onclick=()=>manager.remove('local',locals.find(p=>p.id===button.dataset.localDelete));
    for(const button of getDialog().querySelectorAll('[data-server-open]'))button.onclick=()=>{if(session.isShared&&session.ready&&!session.blocked&&button.dataset.serverOpen===session.room.projectId){run(opened).catch(formError);}else manager.join(button.dataset.serverOpen,{auto:true});};
    for(const button of getDialog().querySelectorAll('[data-server-delete]'))button.onclick=()=>manager.remove('server',workspace.projects.find(p=>p.id===button.dataset.serverDelete));
    $('[data-manager-create]').onclick=()=>manager.create();$('[data-manager-join]').onclick=()=>manager.join();$('[data-manager-import]').onclick=()=>manager.import();
    $('[data-manager-demo]')?.addEventListener('click',()=>manager.openDemo(!session.workspace?.demoOnServer||session.demoRemoved===true).catch(formError));
    if(session.room?.access?.canDownload===false){
     for(const key of ['download','export-md']){
      const action=$('[data-manager-'+key+']');
      if(action){action.disabled=true;action.title='完整导出需要所有页面都可下载。';}
     }
    }
    $('[data-manager-export-md]')?.addEventListener('click',()=>onExportMarkdown());
    $('[data-manager-import-md]')?.addEventListener('click',()=>onImportMarkdown());
    $('[data-manager-ai-rules]')?.addEventListener('click',async event=>{
      const button=event.currentTarget,source=captureProjectSource(session);
      const assertCurrent=()=>assertProjectSource(session,source,{allowRevisionChange:true});
      try{
        const {openProjectAiRules}=await import('./project-ai-rules-ui.js');
        if(!button.isConnected||!getDialog().open)return;
        assertCurrent();idle();
        openProjectAiRules({session,show,close,getDialog,assertCurrent,checks});
      }catch(error){formError(error);}
    });
    $('[data-manager-migrate]')?.addEventListener('click',()=>manager.migrate());$('[data-manager-download]')?.addEventListener('click',()=>manager.download());$('[data-manager-access]')?.addEventListener('click',()=>manager.access());$('[data-manager-folder]')?.addEventListener('click',()=>session.isDirectoryProject?openFromList(session.activeLocalProjectId):manager.saveFolder());$('[data-manager-copy]')?.addEventListener('click',()=>manager.migrate({copy:true}));
    const folderImportButton=$('[data-manager-open-folder]');folderImportButton.onclick=()=>manager.openFolder(folderImportButton);
    for(const el of getDialog().querySelectorAll('[data-rename-local]'))el.onclick=()=>rename('local',locals.find(p=>p.id===el.dataset.renameLocal));
    for(const el of getDialog().querySelectorAll('[data-rename-server]'))el.onclick=()=>rename('server',workspace.projects.find(p=>p.id===el.dataset.renameServer));
    const repository=session.localRepository;
    mountLocalDiscovery($('[data-local-discovery]'),{repository,
      isCurrent:()=>getDialog().open&&session.localRepository===repository,
      open:(button,found)=>manager.openFolder(button,undefined,found)});
    return {cancelled:false};
   }catch(error){if(loading.isConnected)loading.textContent=errorText(error);else formError(error);return {cancelled:!loading.isConnected};}
 }

 async function showLegacyProjects(){
   show('恢复旧版浏览器工程','', '<p data-recovery-loading role="status">正在检查当前服务对应的旧版工程…</p>');const loading=$('[data-recovery-loading]');
   try{const records=await session.localRepository.listLegacyProjects();if(!loading.isConnected||!getDialog().open)return;show('恢复旧版浏览器工程','',`${records.map((record,index)=>`<div class="project-row"><strong>${esc(record.name||record.project?.name||'旧版工程')}</strong><button class="button outline small" data-recover-index="${index}">恢复到文件夹</button></div>`).join('')||'<p>当前服务没有可恢复的旧版浏览器工程。</p>'}<p data-project-error role="alert"></p>`);for(const button of getDialog().querySelectorAll('[data-recover-index]'))button.onclick=async()=>{try{await run(async()=>{
    const source=captureProjectSource(session),folder=await pickWritableFolder();
    await guard();assertProjectSource(session,source,{allowRevisionChange:true});
    if(!button.isConnected||!getDialog().open)return;
    const record=await source.repository.recoverLegacyProject(records[Number(button.dataset.recoverIndex)].key,{folder,requireFolder:true});
    await session.openLocalProject(record.id);await opened();
   },{guarded:false});}catch(error){if(error.name!=='AbortError')formError(error);}};}catch(error){formError(error);}
 }

 async function importServerFile(file){
   show('导入服务器工程','', '<p data-project-error role="status">正在上传并校验备份…</p>');const loading=$('[data-project-error]'),transport=createProjectImportTransport();let job;
   try{job=await transport.upload(file,{onProgress:p=>{if(loading.isConnected)loading.textContent=p.stage==='checking'?'上传完成，正在校验备份…':`正在上传 ${Math.round(p.loaded/Math.max(1,p.total)*100)}%`;}});if(!loading.isConnected||!getDialog().open){await transport.remove(job);return;}
    show('恢复为服务器工程','',`<form data-project-form>${fields({name:job.summary?.name||'导入工程',server:true})}<p data-project-error class="form-error" role="status"></p><div class="modal-actions"><button type="button" class="button quiet" data-manager-close>取消</button><button class="button primary" type="submit">导入工程</button></div></form>`);bindClose();const form=$('[data-project-form]');bindAccess(form);submit(form,async (values,expectedWps)=>{const data=Object.fromEntries(values);let result;try{result=await transport.commit(job,{name:data.name,nickname:data.nickname,...projectAccessValues(values)},expectedWps);}catch(error){const status=await transport.status(job);if(status.state!=='complete')throw error;result=status.result;}session.enter(result);await opened();});
   }catch(error){formError(error);}
 }

 const manager={
  async permissions(pageId,versions=false){
   if(!canShow()||session.room?.access?.mode!=='wps')return;
   const token=session.room.token;
   try{
    const {showPermissions}=await import('./permissions/wps-permissions.js');
    if(token===session.room?.token)await showPermissions({session,show,close,getDialog,toast,guard,pageId,versions});
   }catch(error){toast(error.message,'error');}
  },
  get busy(){return busy;},
  perform:task=>run(task),
  async refreshPage(){
   const source=captureProjectSource(session),href=location.href;
   try{
    await run(async()=>{
     await beforeSwitch({refresh:true});
     await session.flushLocalWrites?.();
     assertProjectSource(session,source,{allowRevisionChange:true});
     if(session.pending?.length||session.inflight||['local-unsaved','local-saving'].includes(session.status))
      throw Error('当前修改尚未保存完成，请保存后再刷新。');
    },{guarded:false});
    // Release the project operation lock before the browser runs beforeunload.
    if(location.href===href)location.reload();
   }catch(error){toast(errorText(error),'error');}
  },
  opened,
  fallback,
  async openFirstLocal(){
   const found=await run(async()=>{const first=(await session.listLocalProjects()).find(record=>record.kind!=='demo');if(!first)return false;await session.openLocalProject(first.id);await opened();return true;});
   if(!found)manager.create();
  },
  // Read-only listings can be dismissed while pending. Their captured loading
  // element prevents late results from replacing a newer dialog; only project
  // operations hold the exclusive lock across their asynchronous work.
  async list(){try{idle();return await listProjects();}catch(error){formError(error);return {cancelled:true};}},
  openLocal:(id,options)=>run(async()=>{await session.openLocalProject(id,options);await opened();}),
  async checkFolder(){
   if(busy||checking||!session.isDirectoryProject||session.status!=='local'||document.hidden)return;
   const source=captureProjectSource(session);
   const ready=()=>session.status==='local'&&!getDialog().open&&!document.hidden&&canRefresh();
   checking=true;
   try{
    if(!await session.localFolderChanged()||busy)return;
    assertProjectSource(session,source);
    if(!ready())throw operationError('LOCAL_REFRESH_DEFERRED','文件夹已有修改，请在完成编辑后从工作空间重新读取。');
    await run(async()=>{
     await session.openLocalProject(source.localId,{beforeApply(){
      assertProjectSource(session,source);
      if(!ready())throw operationError('LOCAL_REFRESH_DEFERRED','文件夹已有修改，请在完成编辑后从工作空间重新读取。');
     }});
     await activateMedia();
     await onOpen(session.project);
     toast('已从文件夹更新 · 修订 '+session.project.revision);
    },{guarded:false});
   }catch(error){
    if(error.code!=='STALE_REVISION'&&error.code!=='STALE_PROJECT'&&session.activeLocalProjectId===source.localId)
     toast(errorText(error),'warning');
   }finally{checking=false;}
  },
  async recoverLegacy(){try{idle();return await showLegacyProjects();}catch(error){formError(error);}},
  openDemo:(reset=false)=>run(async()=>{await session.openDemo({reset});if(session.project)await opened();else {clearLocalMedia();close();await onEmpty();}}),
  create(){
   if(!canShow())return;folderHandle=null;show('新建工程','',`<form data-project-form>${fields({server:false,storageChoice:true})}<p data-project-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-manager-close>取消</button><button class="button primary" type="submit">创建</button></div></form>`);bindClose();folderButton();
   const form=$('[data-project-form]'),select=form.elements.storage,binding=bindAccess(form,{isServer:()=>select.value==='server'});
   select.onchange=()=>{const server=select.value==='server';$('[data-server-fields]').hidden=!server;$('[data-local-fields]').hidden=server;binding.refresh();};
   submit(form,async (data,expectedWps)=>{const name=String(data.get('name')||'').trim(),nickname=String(data.get('nickname')||'').trim(),wps=data.get('storage')==='server'&&data.get('accessMode')==='wps'&&!data.has('wpsLater'),handle=folderHandle;if(!name||!wps&&!nickname)throw new Error('请输入工程名称和昵称');const blank=createLocalProject();blank.name=name;
    if(data.get('storage')==='server')await session.create({name,...(!wps?{nickname}:{}),...projectAccessValues(data),documents:blank.documents,pages:[],home:blank.home},{expectedWps});
    else{
     const record=await session.createLocalProject({name,project:blank,kind:'local',folder:handle,...(!handle&&!directoryAvailable()&&{browserOnly:true})});
     if(record.folderSyncError)toast('工程已保存到浏览器，文件夹同步失败：'+record.folderSyncError,'error');
    }
    if(!wps&&nickname!==session.preferredNickname)await session.setNickname(nickname);
    await opened();
    if(data.has('wpsLater'))toast('工程已使用编辑密码保护。可在「访问设置」中绑定 WPS。');
   });
  },
  async join(id='',{role,nickname,auto=false}={}){
   if(!canShow())return;
   const initialRole=role==='reader'?'reader':'editor',initialNickname=nickname||session.ordinaryNickname||'访客';
   show('加入服务器工程','',`<form data-project-form><label class="field"><span>工程编号</span><input name="projectId" required maxlength="64" value="${esc(id)}"></label><label class="field"><span>访问身份</span><select name="role"><option value="editor" ${initialRole==='editor'?'selected':''}>编辑者</option><option value="reader" ${initialRole==='reader'?'selected':''}>阅读者</option></select></label><label class="field" data-password-field><span>密码</span><input name="password" type="password" required maxlength="128" autocomplete="current-password"></label><p data-access-status role="status"></p><p data-project-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-manager-close>取消</button><button class="button primary" type="submit"><span data-join-label>加入</span></button></div></form>`);
   bindClose();const form=$('[data-project-form]'),binding=bindLifetime(bindJoinAccess(form,{session,autoStart:false}),form);
   let roleChosen=!!role;form.elements.role.addEventListener('change',()=>{roleChosen=true;});
   submit(form,async (data,expectedWps)=>{await session.join({...Object.fromEntries(data),...(expectedWps?{}:{nickname:initialNickname})},{expectedWps,assertCurrent:()=>assertForm(form)});assertForm(form);await opened();});
   try{
    const access=await binding.refresh();assertForm(form);
    if(!access||form.elements.projectId.value.trim().toUpperCase()!==String(id).trim().toUpperCase())return;
    if(!roleChosen&&access.mode!=='wps'){form.elements.role.value=access.mode==='public-read'?'reader':'editor';form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));}
    if(auto&&access.mode==='wps'){
     if(binding.authenticated)form.requestSubmit();
     return;
    }
    if(auto&&!passwordRequired(access,form.elements.role.value))await run(async()=>{assertForm(form);await session.join({...Object.fromEntries(new FormData(form)),nickname:initialNickname},{assertCurrent:()=>assertForm(form)});assertForm(form);await opened();});
   }catch(error){formError(error,form);}
  },
  async access(){
   if(!canShow())return;
   if(!session.isShared||!session.writable){toast('请以编辑身份连接服务器工程后修改访问设置。','error');return;}
   if(!canManageCurrent()){toast('只有可管理成员可以调整项目权限。','error');return;}
   const source=captureProjectSource(session);
   const assertSource=()=>{if(session.project?.id!==source.projectId||session.room?.token!==source.room?.token||session.room?.clientId!==source.room?.clientId||session.workspace?.workspaceId!==source.workspaceId)throw operationError('STALE_PROJECT','当前工程或会话已改变，请重新打开访问设置。');if(!session.writable)throw operationError('READ_ONLY','当前工程不可编辑');};
   show('访问设置','', '<p data-access-loading role="status">正在读取访问设置…</p>');const loading=$('[data-access-loading]');
   try{
    const access=await session.getAccess(source.projectId);if(!loading.isConnected||!getDialog().open)return;assertSource();if(access.mode==='wps'&&access.canManageAccess!==true)throw new Error('只有可管理成员可以调整项目权限。');
    const managed=access.mode==='wps';
    const controls=managed?'<div class="modal-actions"><button type="button" class="button quiet" data-manager-close>关闭</button></div>':
     '<p class="hint-note">保存后，其他成员需按新设置重新加入；你的当前页面会保留。</p><p data-project-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-manager-close>取消</button><button type="submit" class="button primary">保存访问设置</button></div>';
    show('访问设置','',`<form data-project-form><p>${esc(source.project.name)} · ${esc(source.projectId)}</p>${projectAccessFields({existingAccess:access})}${controls}</form><section class="project-manager" data-project-ai-access hidden></section><section class="project-manager" data-project-plugin-rules hidden></section>`);
    bindClose();const form=$('[data-project-form]');
    if(managed&&access.permission==='manager'){
     const note=form.querySelector('[data-wps-managed]');
     note.innerHTML='<button type="button" class="button outline" data-members>管理成员权限</button>';
     note.querySelector('button').onclick=()=>manager.permissions();
     if(access.canDeleteProject===false&&!access.isOwner)return;
    }
    if(!managed){
     bindAccess(form,{existingAccess:access});
     submit(form,async (data,expectedWps)=>{
      assertSource();
      const fields=projectAccessValues(data,{existingAccess:access});
      await session.updateAccess(fields,{expectedWps});
      const active=form.isConnected&&getDialog().open&&$('[data-project-form]')===form;
      if(active)close();
      if(active&&fields.accessMode==='wps'&&access.mode!=='wps'){
       toast('已绑定 WPS，可在访问设置中分配成员权限。');
       return session.room;
      }
      toast('访问设置已保存，其他成员需按新设置重新加入。');
     },{onSuccess:room=>{if(room&&room===session.room&&room.projectId===source.projectId&&!getDialog().open)return manager.access();}});
    }
    const panels={
     projectId:source.projectId,
     isCurrent:()=>{try{assertForm(form);assertSource();return true;}catch{return false;}},
     request:(path,method,body)=>{assertSource();return session.request(path,body,{method,token:source.room.token});},
    };
    const aiPanel=$('[data-project-ai-access]'),rulePanel=$('[data-project-plugin-rules]');
    if(aiPanel)void mountProjectAiAccess(aiPanel,{...panels,projectLink:projectShareURL(session).href});
    if(rulePanel)void mountProjectPluginRules(rulePanel,panels);
   }catch(error){if(loading.isConnected&&getDialog().open)loading.textContent=errorText(error);}
  },
  remove(kind,record){
   if(!canShow())return;record={...record};const source=captureProjectSource(session);
   if(kind==='server'&&(record.access?.mode==='wps'||session.room?.projectId===record.id&&!canDeleteCurrent())){
    toast(record.access?.mode==='wps'||session.room?.access?.mode==='wps'?'WPS 工程只能由服务器管理员删除，项目所有者也不能删除。':'只有创建者或服务器管理员可以删除此工程。','error');return;
   }
   const current=kind==='server'&&session.isShared&&session.room.projectId===record.id&&session.role==='editor';
   const recordOnly=kind==='local'&&record.folderBound;
   const bindings=recordOnly?[record,...(record.linkedBindings||[])]:[];
   const backups=bindings.filter(item=>item.browserBackup||!item.directoryOnly);
   const exportButtons=backups.length?`<div class="modal-actions project-manager-actions">${backups.map((item,i)=>`<button type="button" class="button quiet small" data-copy-export="${i}">导出浏览器副本${backups.length>1?' '+(i+1):''} ZIP</button>`).join('')}</div>`:'';
   const description=recordOnly
    ?`从工作空间移除“${esc(record.name)}”的${bindings.length>1?' '+bindings.length+' 条合并':''}记录${backups.length?'及浏览器副本':''}。本地文件夹和其中的文件会保留。`
    :`删除“${esc(record.name)}”及其页面、图表和媒体。`;
   show(recordOnly?'移除工程记录':'删除工程','',`<form data-project-form><p>${description}</p>${exportButtons}${kind==='server'&&!current?`<input name="projectId" type="hidden" value="${esc(record.id)}"><input name="role" type="hidden" value="editor"><label class="field" data-password-field><span>编辑密码</span><input name="password" type="password" required autocomplete="current-password"></label><p data-access-status role="status"></p>`:''}<label class="field"><span>输入工程名称确认${recordOnly?'移除':'删除'}</span><input name="confirmName" required autocomplete="off"></label><p data-project-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button quiet" data-manager-close>取消</button><button class="button danger" type="submit">${recordOnly?(bindings.length>1?'移除 '+bindings.length+' 条记录':'移除记录'):'删除工程'}</button></div></form>`);bindClose();const form=$('[data-project-form]');if(kind==='server'&&!current)bindLifetime(bindJoinAccess(form,{session}),form);
   backups.forEach((item,i)=>bindBrowserBackup(item.id,form.querySelector('[data-copy-export="'+i+'"]')));
   submit(form,async data=>{
    if(data.get('confirmName')!==record.name)throw new Error('工程名称不一致');
    const wasActive=kind==='local'?record.id===source.localId:record.id===source.room?.projectId;
    // Forgetting an inactive bookmark never switches the active editor.
    const staysOpen=recordOnly&&!wasActive;
    if(!staysOpen)await guard();
    assertForm(form);assertProjectSource(session,source,{allowRevisionChange:staysOpen});
    if(kind==='local')await session.deleteLocalProject(record.id,{expectedVersion:record.version,...(recordOnly?{recordOnly:true,bindingId:record.bindingId,confirmName:record.name,storageWorkspaceId:record.storageWorkspaceId,linkedBindings:record.linkedBindings}:{})});else{let room=source.room,project=source.project;
     if(current&&!session.writable)throw operationError('READ_ONLY','当前工程不可编辑');
     if(!current){const joined=await session.request(`/api/projects/${encodeURIComponent(record.id)}/join`,{password:data.get('password'),nickname:session.ordinaryNickname||'本机用户',role:'editor'});assertForm(form);assertProjectSource(session,source);if(joined.access?.mode==='wps'||joined.access?.canDeleteProject!==true)throw new Error('你没有删除此工程的权限，请联系服务器管理员。');if(joined.project.id!==record.id||joined.project.name!==record.name||(record.revision!==undefined&&joined.project.revision!==record.revision))throw operationError('STALE_REVISION','工程已更新，请重新打开删除操作。');room={projectId:joined.project.id,token:joined.token};project=joined.project;}
     await deleteServerProject(room,project);if(wasActive)session.leave();
    }
    try{localStorage.removeItem(aliasKey(kind,record));}catch{}
    if(wasActive)await fallback();else await listProjects();toast(recordOnly?'已从工作空间移除工程记录':'工程已删除');
   },{guarded:false});
  },
  migrate({copy=false}={}){
   if(!canShow()||!session.project||!session.writable||copy&&!session.activeLocalProjectId)return;if(session.isShared&&!canDeleteCurrent()){toast('迁移会删除服务器源工程。你可以下载完整 ZIP 保留副本。','error');return;}folderHandle=null;const toLocal=session.isShared,source=captureProjectSource(session);
   const title=copy?'复制到服务器':toLocal?'迁移到本地':'迁移到服务器';
   const description=copy?'页面、资料和媒体将复制为独立的服务器工程。校验通过后会打开服务器副本，本地工程会保留。':'目标工程和媒体保存、校验完成后，再移除源工程。';
   show(title,'',`<form data-project-form>${fields({name:session.project.name,server:!toLocal})}<p class="modal-note">${description}</p><p data-project-error class="form-error" role="status"></p><div class="modal-actions"><button type="button" class="button quiet" data-manager-close>取消</button><button class="button primary" type="submit">${copy?'复制工程':'开始迁移'}</button></div></form>`);bindClose();folderButton();const form=$('[data-project-form]');bindAccess(form,{isServer:()=>!toLocal});submit(form,async (values,expectedWps)=>{
    assertProjectSource(session,source);const data=Object.fromEntries(values),handle=folderHandle,onProgress=message=>{assertProjectSource(session,source);assertForm(form);if(!session.writable)throw operationError('READ_ONLY','当前工程不可编辑');form.querySelector('[data-project-error]').textContent=message;};
    if(toLocal)await migrateServerToLocal({session,name:data.name,folderHandle:handle,onProgress});
    else await (copy?copyLocalToServer:migrateLocalToServer)({session,expectedWps,fields:{name:data.name,nickname:data.nickname,...projectAccessValues(values)},onProgress});
    await opened();toast(copy?'已打开服务器副本':'工程迁移完成');
   });
  },
  async download(){
   if(session.room?.access?.canDownload===false){toast('当前项目仅可阅读，无法下载工程。','error');return;}
   try{await run(async()=>{const emergency=['local-unsaved','deleted','workspace-changed','expired'].includes(session.status);if(!emergency)await guard();const id=session.project?.id;if(!id)throw new Error('请先打开工程');const title=session.project.name;show(emergency?'导出恢复副本':'下载完整工程','', '<p data-project-error role="status">正在准备备份…</p>');const onProgress=message=>{const el=$('[data-project-error]');if(el)el.textContent=message;};let blob,extension='zip';
    if(emergency&&!session.activeLocalProjectId){extension='json';blob=new Blob([JSON.stringify({format:'linkweave-project',project:session.project,recovery:{pending:session.pending,...getRecovery()}},null,2)],{type:'application/json'});}
    else if(session.isShared)blob=await fetchServerBackup({...session.room},{onProgress});
    else({blob}=await prepareLocalBackup(await session.exportLocalProject(undefined,{includeDraft:emergency}),{onProgress}));
    const url=URL.createObjectURL(blob);show(emergency?'导出恢复副本':'下载完整工程','',`<p>${esc(title)} · ${(blob.size/1024/1024).toFixed(2)} MiB</p>${extension==='json'?'<p class="modal-note">包含当前页面、图表和恢复草稿；不包含服务器上的媒体文件。</p>':''}<div class="modal-actions"><a class="button primary" href="${esc(url)}" download="${esc(fileName(title))}${emergency?'_恢复副本':''}.${extension}">保存 ${extension.toUpperCase()}</a>${session.status==='deleted'?'<button class="button outline" data-leave-deleted>保留恢复记录并离开</button>':''}</div>`);$('[data-leave-deleted]')?.addEventListener('click',()=>run(async()=>{if(session.project?.id!==id||session.status!=='deleted')throw operationError('STALE_PROJECT','当前工程已改变');session.leave();await fallback();},{guarded:false}).catch(formError));setTimeout(()=>URL.revokeObjectURL(url),600000);
   },{guarded:false});}catch(error){formError(error);}
  },
  localRecoveries(){
   if(!canShow())return;
   const source=captureProjectSource(session), drafts=session.listLocalRecoveries();
   const rows=drafts.map((draft,index)=>{
    const date=typeof draft.updatedAt==='string'?new Date(draft.updatedAt):null;
    const details=[date&&Number.isFinite(date.getTime())?date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'',`修订 ${draft.revision}`,draft.selected?'当前草稿':''].filter(Boolean).join(' · ');
    return `<div class="project-row"><span class="project-row-main"><strong>${esc(draft.name)}</strong><small>${esc(details)}</small></span><button class="button outline small" type="button" data-local-recovery-open="${index}">打开草稿</button><button class="button quiet small" type="button" data-local-recovery-export="${index}">导出 ZIP</button></div>`;
   }).join('');
   show('本地工程草稿','可打开草稿查看内容，或导出为工程备份。',`<form data-project-form>${rows||'<p>当前没有可恢复的工程草稿。</p>'}<p data-project-error class="form-error" role="status"></p><div class="modal-actions"><button class="button quiet" type="button" data-manager-close>关闭</button></div></form>`);
   bindClose();
   const form=$('[data-project-form]');
   for(const button of form.querySelectorAll('[data-local-recovery-open]'))button.onclick=()=>run(async()=>{
    assertForm(form);assertProjectSource(session,source);
    await beforeSwitch({localRecovery:true});
    assertForm(form);assertProjectSource(session,source);
    session.selectLocalRecovery(drafts[Number(button.dataset.localRecoveryOpen)].id);
    await opened();
   },{guarded:false}).catch(error=>formError(error,form));
   for(const button of form.querySelectorAll('[data-local-recovery-export]'))button.onclick=()=>run(async()=>{
    assertForm(form);assertProjectSource(session,source);
    const progress=form.querySelector('[data-project-error]');
    progress.textContent='正在准备备份…';
    const draft=drafts[Number(button.dataset.localRecoveryExport)];
    const bundle=await session.exportLocalRecovery(draft.id);
    const {blob}=await prepareLocalBackup(bundle,{onProgress:message=>{if(progress.isConnected)progress.textContent=message;}});
    assertForm(form);assertProjectSource(session,source);
    const url=URL.createObjectURL(blob);
    show('导出工程草稿','',`<p>${esc(draft.name)}</p><div class="modal-actions"><button class="button quiet" type="button" data-recovery-back>返回草稿</button><a class="button primary" href="${esc(url)}" download="${esc(fileName(draft.name))}_恢复副本.zip">保存 ZIP</a></div>`);
    $('[data-recovery-back]').onclick=()=>manager.localRecoveries();
    setTimeout(()=>URL.revokeObjectURL(url),600000);
   },{guarded:false}).catch(error=>formError(error,form));
  },
  import(selectedFile=null){
   if(!canShow())return;folderHandle=null;const preselected=selectedFile instanceof Blob&&selectedFile.size>0?selectedFile:null;
   show('导入工程 ZIP','',`<form data-project-form><label class="field"><span>保存位置</span><select name="storage"><option value="local" ${session.isShared?'':'selected'}>本地工程</option><option value="server" ${session.isShared?'selected':''}>服务器工程</option></select></label><label class="field"><span>工程备份</span>${preselected?`<small>已选择：${esc(preselected.name||'project.zip')}</small>`:''}<input name="file" type="file" ${preselected?'':'required'} accept=".zip,application/zip"><small>已有相同工程 ID 时直接打开。</small></label><div data-local-fields ${session.isShared?'hidden':''}><button type="button" class="button outline small" data-choose-folder>选择目标文件夹</button><span class="folder-state" data-folder-state>首次导入本地时需要空文件夹</span></div><p data-project-error class="form-error" role="status"></p><div class="modal-actions"><button class="button quiet" type="button" data-manager-close>取消</button><button class="button primary" type="submit">继续</button></div></form>`);bindClose();folderButton();const form=$('[data-project-form]');
   form.elements.storage.onchange=()=>{$('[data-local-fields]').hidden=form.elements.storage.value==='server';};
   submit(form,async data=>{
    const chosen=data.get('file'),file=chosen instanceof Blob&&chosen.size>0?chosen:preselected;if(!file)throw new Error('请选择项目 ZIP 备份。');if(data.get('storage')==='server'){
     // Both steps use the same dialog. Closing before replacing its content
     // queues a close event that would hide the newly opened upload wizard.
     if(onImportServer)await onImportServer(file);else await importServerFile(file);return;
    }
    const source=captureProjectSource(session);
    const bundle=await readProjectBackup(file,{onProgress:message=>{assertForm(form);form.querySelector('[data-project-error]').textContent=message;}});
    assertForm(form);assertProjectSource(session,source,{allowRevisionChange:true});
    const record=await source.repository.openBundle(bundle,{preferredId:source.localId,folder:folderHandle,requireFolder:true});
    assertForm(form);assertProjectSource(session,source,{allowRevisionChange:true});
    await session.openLocalProject(record.id);await opened();
    if(record.reopened)toast('已打开现有工程。');
   });
  },
  importServer:file=>run(()=>importServerFile(file),{guarded:false}).catch(formError),
  async saveFolder(){
   try{await run(async()=>{if(!globalThis.isSecureContext||!globalThis.showDirectoryPicker)throw new Error('当前环境不能直接写入文件夹。请使用“下载完整 ZIP”保存到本机。');const source=captureProjectSource(session),id=source.localId;if(!id)throw new Error('请先打开本地工程');const handle=await showDirectoryPicker({mode:'readwrite'});await guard();assertProjectSource(session,source);await session.localRepository.bindFolder(id,handle);await session.localRepository.flushFolder(id);await session.openLocalProject(id);await opened();toast('工程文件已保存至 '+handle.name);},{guarded:false});}catch(error){if(error.name!=='AbortError')formError(error);}
  },
  async openFolder(button,expectedId,discovered){
   if(!canShow())return;
   if(!globalThis.isSecureContext||!globalThis.showDirectoryPicker){folderImportForm(expectedId);return;}
   const source=captureProjectSource(session);
   const assertCurrent=()=>{
    if(button&&(!button.isConnected||!getDialog().open))throw operationError('DIALOG_CLOSED','文件夹导入已取消。');
    assertProjectSource(session,source,{allowRevisionChange:true});
   };
   try{await run(async()=>{
    const handle=discovered?.handle??await showDirectoryPicker({mode:'readwrite'});
    if(discovered&&handle.requestPermission&&await handle.requestPermission({mode:'readwrite'})!=='granted')
      throw new Error('未获得工程目录的读写权限，请授权后再打开。');
    assertCurrent();
    await guard();
    assertCurrent();
    const record=await source.repository.openFolder(handle,{preferredId:expectedId||source.localId,expectedId,diskOnly:true,discoveredId:discovered?.id});
    assertCurrent();
    await openedFolder(record);
   },{guarded:false});}catch(error){
    if(error.name==='AbortError')return;
    if(discovered)throw error;
    if(folderProblem(error,error.localId||expectedId))return;
    if(error.name==='SecurityError'||error.name==='NotAllowedError'||error.code==='LOCAL_FOLDER_PERMISSION'){
     try{assertCurrent();folderImportForm(expectedId);}catch(stale){formError(stale);}
    }else formError(error);
   }
  },
  start:demo=>run(async()=>{
   const fallback=session.workspace?.demoOnServer?undefined:typeof demo==='function'?demo():demo;
   await session.initializeLocalProjects(fallback);const query=new URLSearchParams(location.search),local=query.get('local'),shared=query.get('project');
   if(local){
    try{await session.openLocalProject(local);}catch(error){
     if(folderProblem(error,local))return {restored:false,folderIssue:true};
     if(error.code!=='LOCAL_NOT_FOUND')throw error;
     session.clearLocalProject();
     return {restored:false,missingLocalProjectId:local};
    }
    await activateMedia();return {restored:false};
   }
   if(shared && session.workspace?.demoOnServer && /^demo_[a-f0-9]{32}$/.test(shared)){
    // A personal example is excluded from the shared project directory.
    // Use this workspace's existing demo key across page and graph navigation.
    await session.openDemo();
    clearLocalMedia();
    return session.room?.projectId===shared ? {restored:true} : {restored:false,join:shared};
   }
   if(shared){
    const saved=session.currentSavedRoom?.();if(saved?.projectId===shared&&session.restore())return {restored:true};
    try{const access=await session.getAccess(shared),role=query.get('view')==='read'||access.mode==='public-read'?'reader':'editor';
     if(access.mode==='wps'){
      const status=await readWpsStatus();
      if(status.authenticated){
       await session.join({projectId:shared},{expectedWps:status.identity});
       clearLocalMedia();return {restored:true};
      }
     }else if(!passwordRequired(access,role)){const nickname=(session.ordinaryNickname!=='本机用户'&&session.ordinaryNickname)||'访客';await session.join({projectId:shared,nickname,role});clearLocalMedia();return {restored:true};}
    }catch{ /* Unknown policy and failed joins use the guarded join form. */ }
    // Keep the requested server project context intact after a failed join.
    // Opening the demo here silently changes the user's target and makes a
    // later page link appear to work against the wrong project.
    return {restored:false,join:shared};
   }
   await session.openDemo();await activateMedia();return {restored:false};
  },{guarded:false}),
  syncURL(){if(!session.project)return;const url=new URL(location.href);url.searchParams.delete('local');url.searchParams.delete('project');const context=new URL(projectURL(session),location.origin);for(const [key,value]of context.searchParams)url.searchParams.set(key,value);history.replaceState(history.state,'',url);},
 };
 globalThis.window?.addEventListener?.('focus',()=>void manager.checkFolder());
 globalThis.document?.addEventListener?.('visibilitychange',()=>void manager.checkFolder());
 return manager;
}

