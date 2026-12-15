import {wpsPrincipal} from './wps-login.js';
import { ACCESS_MODES } from './project-access.js';
import {projectAccessValues} from './project-access-fields.js';
import {homeDraftDirty} from './wiki-home-drafts.js';

import { PROJECT_BACKUP_ARCHIVE_BYTES, PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL } from './core/project-asset-types.js';
import { projectTransferTimeout } from './core/project-transfer-deadlines.js';

export const IMPORT_MAX_BYTES=PROJECT_BACKUP_ARCHIVE_BYTES;
const terminal=new Set([401,403,404,410]);
const definitelyRejected=new Set([400,413,415,422,429]);
const errorText=error=>error?.message||'请求未完成，请检查服务器连接。';
function httpError(body,status){return Object.assign(new Error(body?.message||body?.error||`服务器返回 ${status}`),{status,code:body?.code||body?.error});}

/** File bodies are streamed by the browser; never materialize an archive in JavaScript. */
export function createProjectImportTransport({fetchImpl=globalThis.fetch,XMLHttpRequestImpl=globalThis.XMLHttpRequest}={}){
 const endpoint=job=>`/api/project-imports/${encodeURIComponent(job.importId)}`;
 async function request(url,job,{method='GET',body,expectedWps,timeout=30000}={}){
  const response=await fetchImpl(url,{method,headers:{Authorization:`Bearer ${job.token}`,...(expectedWps?{'X-WPS-Expected-Principal':encodeURIComponent(wpsPrincipal(expectedWps))}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(timeout)});
  const data=await response.json().catch(()=>({message:response.ok?'服务器响应不完整，请查询导入结果。':'服务器请求失败。'}));
  if(!response.ok)throw httpError(data,response.status);
  return data;
 }
 return {
  upload(file,{signal,onProgress=()=>{}}={}){
   return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequestImpl();let settled=false;
    const abort=()=>{xhr.abort();finish(Object.assign(new Error('已取消上传'),{name:'AbortError'}));};
    const finish=(error,value)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);error?reject(error):resolve(value);};
    xhr.open('POST','/api/project-imports');xhr.timeout=projectTransferTimeout(file.size,15*60*1000);xhr.setRequestHeader('Content-Type','application/zip');
    xhr.upload.onprogress=e=>onProgress({loaded:e.loaded,total:e.lengthComputable?e.total:file.size,stage:'uploading'});
    xhr.upload.onload=()=>onProgress({loaded:file.size,total:file.size,stage:'checking'});
    xhr.onload=()=>{let body;try{body=JSON.parse(xhr.responseText);}catch{finish(new Error('服务器响应无效，请重新选择备份。'));return;}if(xhr.status<200||xhr.status>=300)finish(httpError(body,xhr.status));else finish(null,body);};
    xhr.onerror=()=>finish(new TypeError('上传连接中断，请重新选择备份。'));
    xhr.ontimeout=()=>finish(new Error('上传超时，请检查连接后重新选择备份。'));
    xhr.onabort=()=>finish(Object.assign(new Error('已取消上传'),{name:'AbortError'}));
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted){abort();return;}xhr.send(file);
   });
  },
  commit:(job,fields,expectedWps)=>request(`${endpoint(job)}/commit`,job,{method:'POST',body:fields,expectedWps,timeout:projectTransferTimeout(job.summary?.mediaBytes,15*60*1000)}),
  status:job=>request(endpoint(job),job),
  remove:job=>request(endpoint(job),job,{method:'DELETE',timeout:15000})
 };
}

export function validateImportFields(fields={}){
 const visibility=fields.discoverable==null?{}:{discoverable:fields.discoverable===true||fields.discoverable==='true'};
 const name=String(fields.name||'').trim(),nickname=String(fields.nickname||'').trim(),accessMode=fields.accessMode??'protected';
 if(!ACCESS_MODES.includes(accessMode))throw new Error('请选择有效的访问设置。');
 if(!name||name.length>120)throw new Error('项目名称需要 1–120 个字符。');
 if(accessMode==='wps')return {name,...(nickname?{nickname}:{}),...projectAccessValues(fields)};
 if(!nickname||nickname.length>48)throw new Error('昵称需要 1–48 个字符。');
 if(accessMode==='open')return {...visibility,name,nickname,accessMode};
 const password=String(fields.password||''),readerPassword=String(fields.readerPassword||'');
 if(password.length<6||password.length>128)throw new Error('编辑密码需要 6–128 个字符。');
 if(password!==String(fields.confirmPassword||''))throw new Error('两次输入的编辑密码不一致。');
 if(accessMode==='public-read')return {...visibility,name,nickname,accessMode,password};
 if(readerPassword&&(readerPassword.length<6||readerPassword.length>128))throw new Error('阅读密码需要 6–128 个字符，或留空。');
 return {...visibility,name,nickname,accessMode,password,readerPassword};
}

/** Import tickets survive refresh; passwords and restored project bodies never enter storage. */
export function createProjectImportController({transport=createProjectImportTransport(),save=()=>{},onChange=()=>{},onComplete=()=>{}}={}){
 let view={phase:'idle',fileName:'',loaded:0,total:0,summary:null,error:''},job=null,result=null,generation=0,abort=null,flight=null,checking=null,notified=false;
 const snapshot=()=>structuredClone(view);
 const update=patch=>{view={...view,...patch};onChange(snapshot());};
 const persist=()=>save(job?{importId:job.importId,token:job.token,expiresAt:job.expiresAt,fileName:view.fileName}:null);
 const remove=async value=>{try{if(value)await transport.remove(value);}catch{/* Server TTL removes abandoned unpublished imports. */}};
 function complete(value,{resumed=false}={}){
  if(!value?.project?.id||!value?.token||!value?.clientId)throw new Error('恢复结果不完整，请查询导入结果。');
  result=value;update({phase:'complete',error:'',projectName:value.project.name,projectId:value.project.id});
  if(!notified){notified=true;onComplete(value,{resumed});}
 }
 function failExpired(error){job=null;result=null;persist();update({phase:'failed',error:errorText(error),summary:null});}
 const controller={
  snapshot,getResult:()=>result,
  async upload(file){
   if(['committing','uncertain'].includes(view.phase))return false;
   const cleanup=controller.cancel(),intent=generation;
   await cleanup;if(intent!==generation)return false;
   if(!file)return false;
   if(!/\.zip$/i.test(file.name)||!Number.isFinite(file.size)||file.size<1||file.size>IMPORT_MAX_BYTES){update({phase:'failed',error:file.size>IMPORT_MAX_BYTES?`ZIP 文件不能超过 ${PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL}。`:'请选择项目导出的 .zip 备份文件。'});return false;}
   const own=++generation;abort=new AbortController();notified=false;result=null;
   update({phase:'uploading',fileName:file.name,loaded:0,total:file.size,error:'',summary:null,projectId:'',projectName:''});
   try{
    const value=await transport.upload(file,{signal:abort.signal,onProgress:progress=>{if(own!==generation)return;update({phase:progress.stage==='checking'?'checking':'uploading',loaded:progress.loaded,total:progress.total||file.size});}});
    if(own!==generation){await remove(value);return false;}
    if(!value?.importId||!value?.token||!value?.summary)throw new Error('备份校验结果不完整，请重新选择文件。');
    job=value;persist();update({phase:'ready',summary:value.summary,expiresAt:value.expiresAt,error:'',loaded:file.size});return true;
   }catch(error){if(own===generation)update({phase:'failed',error:errorText(error)});return false;}
   finally{if(own===generation)abort=null;}
  },
  async cancel(){
   if(['committing','uncertain'].includes(view.phase))return false;
   generation++;abort?.abort();abort=null;const previous=job;job=null;result=null;notified=false;persist();
   update({phase:'idle',fileName:'',summary:null,error:'',loaded:0,total:0,projectName:'',projectId:''});
   await remove(previous);return true;
  },
  commit(fields,expectedWps){
   if(flight)return flight;
   if(view.phase!=='ready'||!job)return Promise.resolve(false);
   let payload;try{payload=validateImportFields(fields);}catch(error){update({error:errorText(error)});return Promise.resolve(false);}
   const own=job;update({phase:'committing',error:''});
   flight=(async()=>{
    try{complete(await transport.commit(own,payload,expectedWps));return true;}
    catch(error){
     if(['WPS_IDENTITY_CHANGED','WPS_LOGIN_REQUIRED'].includes(error.code))update({phase:'ready',error:errorText(error)});
     else if(terminal.has(error.status))failExpired(error);
     else if(definitelyRejected.has(error.status))update({phase:'ready',error:errorText(error)});
     else update({phase:'uncertain',error:'尚未收到恢复结果。请查询结果，确认服务器是否已完成导入。'});
     return false;
    }finally{payload=null;flight=null;}
   })();return flight;
  },
  recheck({resumed=false}={}){
   if(checking)return checking;
   if(!job)return Promise.resolve(false);
   update({recovering:true,error:''});
   const own=job,epoch=generation;
   checking=(async()=>{
    try{
     const value=await transport.status(own);if(own!==job||epoch!==generation)return false;
     if(value.summary)job.summary=value.summary;if(value.expiresAt)job.expiresAt=value.expiresAt;
     persist();update({summary:job.summary||null,expiresAt:job.expiresAt});
     if(value.state==='complete')complete(value.result,{resumed});
     else if(value.state==='ready')update({phase:'ready',error:''});
     else if(value.state==='committing')update({phase:'uncertain',error:'服务器仍在恢复项目，请稍后查询结果。'});
     else throw new Error('导入状态无效，请稍后再查询。');
     return true;
    }catch(error){if(own!==job||epoch!==generation)return false;if(terminal.has(error.status))failExpired(error);else update({phase:'uncertain',error:errorText(error)});return false;}
    finally{checking=null;update({recovering:false});}
   })();return checking;
  },
  async resume(ticket){
   if(!ticket||typeof ticket.importId!=='string'||typeof ticket.token!=='string'||ticket.importId.length>128||ticket.token.length>256)return false;
   generation++;job={importId:ticket.importId,token:ticket.token,expiresAt:ticket.expiresAt};result=null;notified=false;
   update({phase:'uncertain',fileName:String(ticket.fileName||'项目备份.zip'),summary:null,error:'',expiresAt:ticket.expiresAt});
   return controller.recheck({resumed:true});
  }
 };
 return controller;
}

export function projectSwitchBlocker(session,{drafts={},homeDraft=null,uploading=false,allowLocalUnsaved=false}={}){
 if(uploading)return '当前项目有媒体正在上传，请完成后再打开导入的项目。';
 if(session.pending?.length||session.inflight||homeDraft?.pending)return '当前修改尚未完成同步，请保存后再打开导入的项目。';
 if(Object.keys(drafts).length)return '当前页面有未处理的草稿，请先保存或处理草稿。';
 if(homeDraftDirty(homeDraft)||homeDraft?.conflict)return '首页有未保存修改，请先保存或处理首页草稿。';
 if(!allowLocalUnsaved&&session.status==='local-unsaved')return '本机项目尚未保存成功，请先导出或完成本机保存。';
 return null;
}
