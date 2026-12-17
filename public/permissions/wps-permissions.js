import {wpsPicker} from './wps-access-picker.js';
import {esc} from '../core/escape-html.js';

export async function showPermissions({session,show,close,getDialog,toast,guard,pageId,versions=false}){
  const {token,projectId}=session.room;
  const endpoint='/api/projects/'+projectId+'/wps-permissions'+(pageId?'/pages/'+pageId:'')+(versions?'/versions':'');
  const title=versions?'页面版本':pageId?'分享页面':'项目成员权限';
  const name=pageId?session.project.pages.find(p=>p.id===pageId)?.title:session.project.name;
  const current=()=>session.room?.token===token&&session.project?.id===projectId;
  const request=(path,method='GET',body,signal)=>{
    if(!current())throw Error('当前项目或账号已变化，请重新打开。');
    return session.request(endpoint+path,body,{method,signal,token});
  };
  if(!document.querySelector('link[data-wps-picker]')){
    const css=document.createElement('link');
    css.rel='stylesheet';css.href='/permissions/wps-access-picker.css';css.dataset.wpsPicker='';document.head.append(css);
  }
  show(title,name,'<div data-wps-loading role="status">正在读取…</div>');
  const dialog=getDialog(),loading=dialog.querySelector('[data-wps-loading]');
  let record;
  try{record=await request('');}
  catch(error){if(loading.isConnected)loading.textContent=error.message;return;}
  if(!loading.isConnected||!dialog.open||!current())return;
  const {access}=record;
  const description=versions?'回退会保留当前页面的位置。关联资料的变更会同步到引用它的页面。':
    (pageId?'仅设置当前页面。未指定时继承项目权限。':'')+'保存后，已连接的成员（包括你）需要重新加入。';
  const content=versions?record.versions.map(({at,revision,title,actor})=>
    '<div class="wps-version"><span>'+esc(title)+'<small>'+esc(new Date(at).toLocaleString())+' · '+esc(actor||'未知用户')+' 修改前</small></span><button type="button" class="button outline" data-restore="'+revision+'">回退</button></div>'
  ).join('')||'<p>暂无可回退的版本。</p>':wpsPicker.fields(access);
  show(title,name,'<form data-grant-form>'+content+'<p class="hint-note">'+description+'</p><div role="alert" class="form-error"></div><div class="modal-actions"><button type="button" data-cancel class="button quiet">关闭</button>'+
    (versions?'':'<button type="submit" disabled class="button primary">保存权限</button>')+'</div></form>');
  const form=dialog.querySelector('[data-grant-form]'),button=form.querySelector('[type=submit]');
  const active=()=>current()&&form.isConnected&&dialog.open;
  const picker=!versions&&wpsPicker.bind(form,{access,isCurrent:active,request:(query,signal)=>request('/directory?'+query,'GET',undefined,signal),onChange:()=>{button.disabled=false;}});
  form.querySelector('[data-cancel]').onclick=close;
  // A previous menu's close event may arrive after this dialog has reopened.
  const dispose=()=>{
    if(dialog.open&&form.isConnected)return;
    dialog.removeEventListener('close',dispose);
    picker?.dispose?.();
  };
  dialog.addEventListener('close',dispose);
  let pending=false;
  async function save(version){
    if(!active()||pending)return;
    if(!confirm(versions?'确定回退到所选版本？':'确定保存权限？所有在线成员都需要重新加入，尚未同步的更改可能丢失。'))return;
    pending=true;form.inert=true;
    try{
      await guard();
      if(!active())return;
      const body=versions?{version,expectedRevision:record.revision}:{expectedAccessRevision:record.accessRevision,
        wpsMembers:JSON.parse(form.elements.wpsMembers.value),wpsGroups:JSON.parse(form.elements.wpsGroups.value)};
      await request('',versions?'POST':'PUT',body);
      if(form.isConnected&&dialog.open)close();
      toast(versions?'已回退页面版本。':'权限已保存，请重新加入项目。');
    }catch(error){
      if(form.isConnected&&dialog.open)form.querySelector('[role=alert]').textContent=error.message;
      else toast(error.message,'error');
    }finally{pending=false;form.inert=false;}
  }
  form.onsubmit=event=>{event.preventDefault();if(!versions&&!button.disabled)void save();};
  for(const item of form.querySelectorAll('[data-restore]'))item.onclick=()=>save(Number(item.dataset.restore));
}
