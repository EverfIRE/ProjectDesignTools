/** Join-form presentation. The server remains authoritative for every role. */
import {normalizeProjectAccess} from './project-access.js';
import {wpsIdentityFields,bindWpsIdentity,bindWpsSubmitGate} from './wps-login.js';
const MODES=new Set(['protected','public-read','open','wps']);
export function passwordRequired(access,role='editor'){
 return !(access?.mode==='wps'||access?.mode==='open'||access?.mode==='public-read'&&role==='reader');
}
export function accessSummary(access){
 if(access?.mode==='wps')return '登录 WPS 后按个人、部门和用户组权限访问。';
 if(access?.mode==='open')return '预览和编辑都无需密码。';
 if(access?.mode==='public-read')return '预览无需密码；编辑需要密码。';
 if(access?.mode==='protected')return '阅读和编辑均需密码。';
 return '访问设置尚未确认。';
}
export async function readProjectAccess(projectId,{fetchImpl=globalThis.fetch?.bind(globalThis),signal,token}={}){
 const id=String(projectId||'').trim().toUpperCase();
 if(!/^[A-Z_][A-Z0-9_-]{0,63}$/.test(id))throw new Error('项目编号无效。');
 if(typeof fetchImpl!=='function')throw new Error('当前环境无法读取访问设置。');
 const response=await fetchImpl(`/api/projects/${encodeURIComponent(id)}/access`,{headers:{Accept:'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},signal});
 const body=await response.json();
 if(!response.ok)throw new Error(typeof body?.error==='string'?body.error:body?.message||'读取工程访问设置失败。');
 if(!MODES.has(body?.access?.mode))throw new Error('服务返回了无效的访问设置。');
 const visibility=typeof body.access.discoverable==='boolean'?{discoverable:body.access.discoverable}:{};
 if(body.access.mode==='wps'){
  return normalizeProjectAccess(body.access);
 }
 return {...visibility,mode:body.access.mode,hasEditorPassword:body.access.hasEditorPassword===true,hasReaderPassword:body.access.hasReaderPassword===true};
}

/**
 * Bind an existing form with projectId, role and password fields and an optional
 * [data-access-status] element. Disables hidden password fields so FormData does
 * not carry a stale password into a passwordless request.
 */
export function bindJoinAccess(form,{session,autoStart=true,isCurrent,fetchImpl=globalThis.fetch?.bind(globalThis)}={}){
 const field=name=>form.elements?.namedItem?.(name)||form.elements?.[name];
 const projectInput=field('projectId'),roleInput=field('role'),passwordInput=field('password'),nicknameInput=field('nickname');
 if(!projectInput||!passwordInput)throw new Error('加入表单缺少项目编号或密码输入框。');
 const status=form.querySelector?.('[data-access-status]');
 const joinLabel=form.querySelector?.('[data-join-label]'),originalLabel=joinLabel?.textContent;
 const joinError=form.querySelector?.('[data-project-error],#join-error');
 const passwordField=passwordInput.closest?.('[data-password-field]')||passwordInput.closest?.('label');
 const current=isCurrent||(()=>{const dialog=form.closest?.('dialog');return !!form.isConnected&&(!dialog||dialog.open);});
 const projectId=()=>String(projectInput.value||'').trim().toUpperCase();
 const workspaceId=()=>session?.workspace?.workspaceId||session?.workspace?.id||'';
 let access=null,disposed=false,serial=0,controller=null,timer=null,lastProject=projectId();
 const originals=new Map([roleInput,nicknameInput].filter(Boolean).map(input=>[input,{disabled:input.disabled,required:input.required}]));
 let wpsContainer=null;
 if(form.ownerDocument){const host=form.ownerDocument.createElement('div');host.innerHTML=wpsIdentityFields();wpsContainer=host.firstElementChild;status?.insertAdjacentElement('afterend',wpsContainer);if(!wpsContainer.isConnected)form.append(wpsContainer);}
 const identity=bindWpsIdentity(form,{container:wpsContainer,session,isCurrent:current,enabled:()=>access?.mode==='wps',getScope:projectId,fetchImpl,hideVerifiedRecheck:!!joinLabel,onAuthenticated:()=>{if(!disposed&&current()&&access?.mode==='wps')form.requestSubmit();}});
 const gate=bindWpsSubmitGate(form,{session,getScope:projectId,enabled:()=>access?.mode==='wps',isCurrent:current,
  ensureAuthenticated:()=>{
   if(joinLabel&&joinError)joinError.textContent='';
   return identity.ensureAuthenticated();
  },
  onError:error=>{const target=joinError||status;if(target)target.textContent=error.message;}});
 function apply(message,kind='info'){
  const required=passwordRequired(access,roleInput?.value||'editor');
  if(joinLabel)joinLabel.textContent=access?.mode==='wps'?'检查权限并加入':originalLabel;
  passwordInput.required=required;passwordInput.disabled=!required;
  if(passwordField)passwordField.hidden=!required;
  for(const [input,original]of originals){const wps=access?.mode==='wps';input.disabled=wps||original.disabled;input.required=wps?false:original.required;const wrapper=input.closest?.('label');if(wrapper)wrapper.hidden=wps;}
  if(status){status.textContent=message||accessSummary(access);if(status.dataset)status.dataset.kind=kind;}
  return identity.refresh();
 }
 function resetForProject(){
  const id=projectId();
  if(id!==lastProject){passwordInput.value='';lastProject=id;if(joinLabel&&joinError)joinError.textContent='';}
  access=null;apply();
 }
 async function refresh(){
  clearTimeout(timer);timer=null;controller?.abort();controller=null;
  const request=++serial,id=projectId(),workspace=workspaceId();
  resetForProject();
  if(disposed||!current())return null;
  if(!/^[A-Z_][A-Z0-9_-]{0,63}$/.test(id)){apply('填写项目编号后显示访问方式。');return null;}
  const valid=()=>!disposed&&request===serial&&current()&&projectId()===id&&workspaceId()===workspace;
  apply('正在读取工程访问设置…');
  try{
   controller=new AbortController();
   const next=await readProjectAccess(id,{fetchImpl,signal:controller.signal});
   if(!valid())return null;
   access=next;
   await apply();return valid()?{...access}:null;
  }catch(error){
   if(!valid())return null;
   access=null;apply(`${error.message||'读取访问设置失败'} 请重试，或按原密码方式加入。`,'error');return null;
  }
 }
 const onInput=()=>{controller?.abort();serial++;resetForProject();clearTimeout(timer);timer=setTimeout(()=>{void refresh();},250);};
 const onChange=()=>{void refresh();};
 const onRole=()=>{if(!disposed&&current())apply();};
 projectInput.addEventListener('input',onInput);projectInput.addEventListener('change',onChange);roleInput?.addEventListener('change',onRole);
 apply();if(autoStart)void refresh();
 return {
  refresh,
  ensureAuthenticated:()=>identity.ensureAuthenticated(),
  get authenticated(){return identity.status?.authenticated===true;},
  get access(){return access?{...access}:null;},
  dispose(){if(disposed)return;disposed=true;serial++;clearTimeout(timer);controller?.abort();gate.dispose();identity.dispose();projectInput.removeEventListener('input',onInput);projectInput.removeEventListener('change',onChange);roleInput?.removeEventListener('change',onRole);},
 };
}
