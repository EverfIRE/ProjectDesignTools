import {createLocalProject} from './wiki-demo.js';
import {deleteServerProject,migrateLocalToServer,migrateServerToLocal,prepareLocalBackup,readProjectBackup,fetchServerBackup} from './project-transfer.js';
import {createProjectImportTransport} from './project-import.js';
import {normalizePlot,evaluatePlot} from './core/plot.js';
import {captureProjectSource,assertProjectSource} from './project-manager.js';
import {ACCESS_MODES} from './project-access.js';
import {projectAccessValues} from './project-access-fields.js';

const object=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
import { definitions, revisionActions, getProjectAutomationCatalog } from './core/project-automation.js';
export { getProjectAutomationCatalog };
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
function serverFields(args,name=args.name){
 const access=projectAccessValues(args);
 if(!args.nickname&&access.accessMode!=='wps')fail('INVALID_ARGUMENT','服务器工程需要昵称');
 if(!['open','wps'].includes(access.accessMode)&&!access.password)fail('INVALID_ARGUMENT','当前访问方式需要编辑密码');
 return {name,...(access.accessMode==='wps'?{}:{nickname:args.nickname}),...access};
}
function validate(args,schema){
 if(!args||typeof args!=='object'||Array.isArray(args))fail('INVALID_ARGUMENT','参数必须为对象');
 for(const key of schema.required||[])if(!Object.hasOwn(args,key))fail('INVALID_ARGUMENT',`${key} 必填`);
 for(const [key,value]of Object.entries(args)){
  const part=schema.properties[key];if(!part)fail('INVALID_ARGUMENT','不支持参数 '+key);
  if(part.enum&&!part.enum.includes(value))fail('INVALID_ARGUMENT',`${key} 超出范围`);
  if(part.type&&(part.type==='array'?!Array.isArray(value):typeof value!==part.type||value===null||Array.isArray(value)))fail('INVALID_ARGUMENT',`${key} 类型无效`);
  if(part.type==='string'&&(value.length<(part.minLength||0)||value.length>part.maxLength||!value.trim()))fail('INVALID_ARGUMENT',`${key} 长度无效`);
 }
}

/** Extend both existing bridges without exposing session tokens or accepting arbitrary code. */
export function withProjectAutomation(base,{session,manager,isBusy=()=>false,setSection}){
 const state=()=>({...base.state(),localProjectId:session.activeLocalProjectId,folderStatus:session.localFolderStatus,projectOperationBusy:manager.busy});
 async function call(action,args={},options={}){
  if(!Object.hasOwn(definitions,action))return base.call(action,args,options);
  validate(args,definitions[action][1]);
  if(definitions[action][1].properties.nickname && !args.nickname){
    const nickname=session.preferredNickname||(session.room?.authProvider!=='wps'&&session.nickname);
    if(nickname)args={...args,nickname};
  }
  if(!options||typeof options!=='object'||Array.isArray(options))fail('INVALID_ARGUMENT','options 必须为对象');
  if(options.dryRun!==undefined)fail('UNSUPPORTED_OPTION','工程切换及临时计算不支持 dryRun');
  if(action==='ui.projects.list'){
   const [workspace,local]=await Promise.all([session.refreshWorkspace(),session.listLocalProjects()]);
   return {workspaceId:workspace.workspaceId,local,server:workspace.projects};
  }
  if(action==='plot.evaluate'){
   const block=session.project?.pages.find(p=>p.id===args.pageId)?.blocks.find(b=>b.id===args.blockId);
   if(block?.type!=='plot')fail('ENTITY_NOT_FOUND','公式绘图不存在');let plot=normalizePlot(block.plot);
   for(const [name,value]of Object.entries(args.parameters||{})){const parameter=plot.parameters.find(p=>p.name===name);if(!parameter)fail('UNKNOWN_PARAMETER','参数不存在：'+name);parameter.value=value;}
   plot=normalizePlot(plot);return {result:evaluatePlot(plot),persisted:false,projectId:session.project.id,revision:session.project.revision};
  }
  if(isBusy()||manager.busy)fail('EDITOR_BUSY','请先完成输入、拖动或当前操作表单');
  if(action==='ui.navigation.section.set'){setSection(args.section,args.collapsed);return state();}
  let source;
  if(revisionActions.has(action)){
   if(!session.project||!session.writable)fail('READ_ONLY','当前工程不可编辑');
   if(!Number.isSafeInteger(options.expectedRevision))fail('REVISION_REQUIRED','请提供 options.expectedRevision');
   if(options.expectedRevision!==session.project.revision)fail('STALE_REVISION','工程已更新，请重新读取状态');
   if(args.confirmName!==session.project.name)fail('CONFIRM_REQUIRED','confirmName 必须等于当前工程名称');
   source=captureProjectSource(session);
  }
  if(action==='ui.projects.open'){await manager.openLocal(args.projectId);return state();}
  if(action==='ui.projects.demo'){await manager.openDemo(args.restore===true);return state();}
  return manager.perform(async()=>{
   const assertSource=()=>{assertProjectSource(session,source);if(!session.writable)fail('READ_ONLY','当前工程不可编辑');};
   if(source)assertSource();
   if(action==='ui.projects.create'){
    const blank=createLocalProject();blank.name=args.name;
    if(args.storage==='server')await session.create({...serverFields(args),documents:blank.documents,pages:[]});
    else{
     if(!args.nickname)fail('INVALID_ARGUMENT','创建本地工程需要昵称');
     await session.createLocalProject({name:args.name,project:blank,kind:'local',folder:args.folder});
     if(args.nickname!==session.preferredNickname)await session.setNickname(args.nickname);
    }
    await manager.opened();return state();
   }
   if(action==='ui.projects.join'){await session.join({...args});await manager.opened();return state();}
   if(action==='ui.projects.delete'){
    if(source.room?.access?.mode==='wps'&&(source.room.access.canDeleteProject??source.room.access.canManageAccess)!==true)fail('READ_ONLY','只有 WPS 项目所有者可以永久删除工程');
    const projectId=source.projectId;
    if(source.room){await deleteServerProject(source.room,source.project);session.leave();}
    else {
     const item=(await session.listLocalProjects()).find(record=>record.id===source.localId);
     assertSource();
     if(!item||item.name!==args.confirmName||item.version!==source.localVersion)fail('STALE_REVISION','工程已更新，请重新读取状态');
     if(item.linkedBindings?.length)fail('CONFIRM_REQUIRED','存在多个旧版浏览器副本，请在工作空间核对后移除。');
     await session.deleteLocalProject(source.localId,{expectedVersion:source.localVersion,...(item.folderBound?{
      recordOnly:true,bindingId:item.bindingId,storageWorkspaceId:item.storageWorkspaceId,confirmName:args.confirmName
     }:{})});
    }
    await manager.fallback();return {deleted:true,projectId,...state()};
   }
   if(action==='ui.projects.migrate'){
    if((args.target==='local')!==!!source.room)fail('INVALID_ARGUMENT','迁移目标必须与当前位置不同');
    if(args.target==='local')await migrateServerToLocal({session,name:args.name||source.project.name,folderHandle:args.folder,onProgress:assertSource});
    else await migrateLocalToServer({session,fields:serverFields(args,args.name||source.project.name),onProgress:assertSource});
    await manager.opened();return state();
   }
   if(action==='ui.projects.export'){
    if(!session.project)fail('NOT_READY','请先打开工程');const blob=session.isShared?await fetchServerBackup(session.room):(await prepareLocalBackup(await session.exportLocalProject())).blob;
    return {blob,name:session.project.name+'.zip',mime:'application/zip',bytes:blob.size};
   }
   if(action==='ui.projects.import'){
    if(!(args.file instanceof Blob))fail('INVALID_ARGUMENT','file 必须为 ZIP Blob 或 File');
    if(args.storage==='local'){const bundle=await readProjectBackup(args.file),record=await session.localRepository.openBundle(bundle,{name:args.name,preferredId:session.activeLocalProjectId,folder:args.folder,requireFolder:true});await session.openLocalProject(record.id);}
    else{const fields=serverFields(args),transport=createProjectImportTransport(),job=await transport.upload(args.file);let result;try{result=await transport.commit(job,{...fields,name:args.name||job.summary.name});}catch(error){const status=await transport.status(job);if(status.state!=='complete')throw error;result=status.result;}session.enter(result);}
    await manager.opened();return state();
   }
   fail('ACTION_NOT_FOUND','没有这个工程操作');
  });
 }
 return Object.freeze({...base,state,call,list:()=>[...base.list(),...getProjectAutomationCatalog()]});
}

