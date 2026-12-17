import {ACCESS_MODES,normalizeProjectAccess} from './project-access.js';
import {accessSummary} from './project-access-ui.js';
import {wpsIdentityFields,bindWpsIdentity,bindWpsSubmitGate} from './wps-login.js';

const labels={protected:'阅读和编辑均需密码','public-read':'免密预览，编辑需密码',open:'阅读和编辑均免密',wps:'WPS 账号与项目成员'};
const element=(form,name)=>form?.elements?.namedItem?.(name)||form?.elements?.[name];


/** The same fields are used by creation, import, migration and existing settings. */
export function projectAccessFields({accessMode,existingAccess=null,confirmPassword=false,allowLater=false}={}){
 const existing=existingAccess?normalizeProjectAccess(existingAccess):null;
 if(existing?.mode==='wps')return '<p class="hint-note" data-wps-managed>此工程已绑定 WPS。请联系服务器管理员，在服务端管理页面为成员、部门和用户组设置访问权限。</p>';
 const mode=ACCESS_MODES.includes(accessMode)?accessMode:existing?.mode||'protected';
 const listed=!!existing&&existing.discoverable!==false;
 return `<label class="field" data-discovery><span>工程可见范围</span><select name="discoverable">
 <option value="false" ${!listed?'selected':''}>不公开 · 通过编号或链接加入</option>
 <option value="true" ${listed?'selected':''}>公开 · 允许所有人在工作空间发现</option></select>
 <small>公开后会展示工程名称、编号和访问方式。阅读与编辑仍按下方权限设置。</small></label>
 <label class="field"><span>访问方式</span><select name="accessMode">${ACCESS_MODES.map(value=>`<option value="${value}"${value===mode?' selected':''}>${labels[value]}</option>`).join('')}</select><small data-access-description>${accessSummary({mode})}</small></label>
 ${allowLater&&!existing?'<label data-wps-later hidden><input type="checkbox" name="wpsLater"> 创建后再登录 WPS</label>':''}
 <label class="field" data-access-editor><span>${existing?.hasEditorPassword?'编辑密码 · 留空保留原密码':'编辑密码 · 至少 6 位'}</span><input name="password" type="password" minlength="6" maxlength="128" autocomplete="new-password"></label>
 ${confirmPassword?'<label class="field" data-access-confirm><span>确认编辑密码</span><input name="confirmPassword" type="password" minlength="6" maxlength="128" autocomplete="new-password"></label>':''}
 <label class="field" data-access-reader><span>阅读密码 · 可选</span><input name="readerPassword" type="password" minlength="6" maxlength="128" autocomplete="new-password"><small>${existing?.hasReaderPassword?'留空保留原阅读密码。':'留空时，阅读者使用编辑密码加入。'}</small></label>
 ${existing?.hasReaderPassword?'<label class="field" data-access-clear-reader><span><input name="clearReaderPassword" type="checkbox"> 移除独立阅读密码</span><small>移除后，阅读者使用编辑密码加入。</small></label>':''}
 <section class="wps-access-fields" data-access-wps hidden>${wpsIdentityFields()}</section>`;
}

export function bindProjectAccessFields(form,{isServer=()=>true,existingAccess=null,session,isCurrent,fetchImpl,windowImpl}={}){
 const modeField=element(form,'accessMode'),password=element(form,'password'),confirm=element(form,'confirmPassword'),reader=element(form,'readerPassword'),clear=element(form,'clearReaderPassword'),later=element(form,'wpsLater'),nickname=element(form,'nickname');
 const nicknameOriginal=nickname?{disabled:nickname.disabled,required:nickname.required}:null;
 const existing=existingAccess?normalizeProjectAccess(existingAccess):null;
 const current=isCurrent||(()=>{const dialog=form.closest?.('dialog');return !!form.isConnected&&(!dialog||dialog.open);}),wpsEnabled=()=>isServer()&&modeField?.value==='wps'&&!later?.checked;
 const identity=bindWpsIdentity(form,{session,compact:true,isCurrent:current,enabled:wpsEnabled,getScope:()=>`${modeField?.value}:${isServer()}`,fetchImpl,windowImpl});
 const gate=bindWpsSubmitGate(form,{session,getScope:()=>`${modeField?.value}:${isServer()}`,enabled:wpsEnabled,isCurrent:current,ensureAuthenticated:()=>identity.ensureAuthenticated(),onError:error=>{const target=form.querySelector?.('[data-project-error]')||form.querySelector?.('#project-import-error')||form.querySelector?.('[data-wps-status]');if(target)target.textContent=error.message;}});
 function refresh(event){
  if(event?.type==='change'&&(event.target===later||event.target===modeField)){
   const error=form.querySelector?.('[data-project-error]');
   if(error)error.textContent='';
  }
  const enabled=isServer(),mode=ACCESS_MODES.includes(modeField?.value)?modeField.value:'protected',needsEditor=enabled&&mode!=='open'&&!wpsEnabled(),needsReader=enabled&&mode==='protected';
  if(modeField)modeField.disabled=!enabled;
  const discovery=element(form,'discoverable');if(discovery)discovery.disabled=!enabled;
  if(password){password.disabled=!needsEditor;password.required=needsEditor&&!existing?.hasEditorPassword;}
  if(confirm){confirm.disabled=!needsEditor;confirm.required=needsEditor&&(!existing?.hasEditorPassword||!!password?.value);}
  if(clear)clear.disabled=!needsReader||!existing?.hasReaderPassword;
  if(reader){reader.disabled=!needsReader||!!(existing?.hasReaderPassword&&clear?.checked);reader.required=false;}
  if(later){
   later.disabled=!enabled||mode!=='wps';
   form.querySelector('[data-wps-later]').hidden=later.disabled;
  }
  if(nickname){nickname.disabled=wpsEnabled()||nicknameOriginal.disabled;nickname.required=wpsEnabled()?false:nicknameOriginal.required;const wrapper=nickname.closest?.('label');if(wrapper)wrapper.hidden=wpsEnabled();}
  for(const [selector,visible]of [['[data-access-editor]',needsEditor],['[data-access-confirm]',needsEditor],['[data-access-reader]',needsReader],['[data-access-clear-reader]',needsReader&&existing?.hasReaderPassword],['[data-access-wps]',wpsEnabled()]]){const wrapper=form.querySelector?.(selector);if(wrapper)wrapper.hidden=!visible;}
  const description=form.querySelector?.('[data-access-description]');
  if(description)description.textContent=mode!=='wps'?accessSummary({mode}):later?.checked
    ?'先用编辑密码保护工程。创建后到「访问设置」绑定 WPS，成员权限由服务器管理员设置。'
    :!existing?'创建后仅你可访问。成员、部门和用户组权限由服务器管理员在服务端管理页面设置。'
    :'绑定后，当前 WPS 账号成为所有者，原访问方式失效。成员、部门和用户组权限由服务器管理员在服务端管理页面设置。';
  const save=existing&&form.querySelector?.('[type="submit"]');
  if(save)save.textContent=mode==='wps'&&existing.mode!=='wps'?'绑定 WPS':'保存访问设置';
  void identity.refresh();
 }
 const subscriptions=[[modeField,'change'],[element(form,'storage'),'change'],[later,'change'],[clear,'change'],[password,'input']];
 for(const [field,event]of subscriptions)field?.addEventListener?.(event,refresh);
 refresh();return {refresh,ensureAuthenticated:()=>identity.ensureAuthenticated(),dispose(){gate.dispose();identity.dispose();for(const [field,event]of subscriptions)field?.removeEventListener?.(event,refresh);}};
}

export function projectAccessValues(data,{existingAccess=null}={}){
 if(existingAccess?.mode==='wps')throw Error('已绑定 WPS 的工程由服务器管理员在服务端管理页面设置访问权限。');
 const read=key=>typeof data?.get==='function'?data.get(key):data?.[key],mode=read('accessMode')||'protected';
 if(!ACCESS_MODES.includes(mode))throw new Error('请选择有效的访问方式。');
 const fields={accessMode:mode};const discovery=read('discoverable');
 if(discovery!=null)fields.discoverable=discovery===true||discovery==='true';
 if(mode==='open')return fields;
 if(mode==='wps'){
  if(!existingAccess&&read('wpsLater')==='on')return {...fields,accessMode:'protected',password:read('password')||''};
  return fields;
 }
 const existing=existingAccess?normalizeProjectAccess(existingAccess):null,password=read('password');
 if(password||!existing?.hasEditorPassword)fields.password=password||'';
 if(mode==='protected'){
  if(read('clearReaderPassword'))fields.readerPassword='';
  else if(read('readerPassword'))fields.readerPassword=read('readerPassword');
 }
 return fields;
}

