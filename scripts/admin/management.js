'use strict';
// Shared by both controllers. Never put the WPS secret in browser
// storage, a URL, a status object or an error message.
function createManagement(){
  const form=byId('wps-config'),fields=form.elements,org=byId('wps-org'),origin=byId('wps-origin');
  const checkButton=byId('wps-check-directory'),results=byId('wps-directory-result');
  const checks=byId('wps-directory-checks'),ids=byId('wps-directory-ids'),fillBoth=byId('wps-fill-directory');
  let checking=null;
  const permissions=byId('acl-form'),project=byId('acl-project'),pickerBox=byId('acl-picker');
  const sources={web:'用户',mcp:'MCP',api:'API',ai:'AI',system:'系统'};
  const states={online:'在线','signed-in':'已登录',recent:'近期访问'},roles={editor:'可编辑',reader:'可阅读'};
  const levels={warn:'警告',error:'错误',info:'信息'};
  let saved=null,editing=false,picker=null,selected=null,changed=false,revision=0,reading=false,session=0;
  const grantsList=byId('grants-list'),grantsRead=byId('grants-read');
  let readingGrants=false;
  function report(id,message,error=false){
    set(id,message);byId(id).classList.toggle('failure',error);
  }
  async function call(path,payload,signal){
    const epoch=session;
    const res=await fetch(path,{method:payload?'POST':'GET',credentials:'omit',redirect:'error',cache:'no-store',signal,
      headers:{Authorization:'Bearer '+key,...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});
    const data=await res.json();
    if(session!==epoch)throw Error('管理会话已结束。');
    if(res.status===401)logout(data.error);
    if(!res.ok)throw Error(data.error||data.message||'无法确认操作结果，请重新读取。');
    return data;
  }
  async function confirmAction(title,impact,label){
    const dialog=byId('confirm');
    set('confirm-title',title);set('impact',impact);set('continue',label);
    dialog.returnValue='';dialog.showModal();
    await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
    if(dialog.open)return false;
    set('impact','');
    return dialog.returnValue==='ok'&&!!key;
  }
  function statusButtons(){
    const locked=busy||snapshot?.busy;
    for(const view of lists)view.buttons(locked);
    grantsRead.disabled=locked||readingGrants||snapshot?.state!=='running';
    for(const button of grantsList.querySelectorAll('button'))button.disabled=grantsRead.disabled;
    const wpsLocked=locked||!!checking||snapshot?.maintenance?.interrupted===true;
    checkButton.disabled=wpsLocked||!saved||saved.unreadable;
    checkButton.textContent=checking?'正在检测…':'检测通讯录与用户组';
    byId('wps-read').disabled=wpsLocked||!snapshot||snapshot.state==='missing';
    byId('wps-use-domain').disabled=wpsLocked||!saved||saved.unreadable;
    byId('wps-fields').disabled=wpsLocked||!!saved?.unreadable;
    byId('wps-save').disabled=wpsLocked||!saved||saved.unreadable;
    byId('wps-remove').disabled=wpsLocked;
    byId('acl-refresh').disabled=locked||reading;
    project.disabled=locked||reading||!project.options.length;
    pickerBox.disabled=locked||reading;
    byId('acl-save').disabled=locked||reading||!changed||!selected;
  }
  function clearChecks(){
    checking?.abort();checking=null;
    results.hidden=fillBoth.hidden=true;
    checks.replaceChildren();ids.replaceChildren();fillBoth.onclick=null;
    report('wps-directory-status','');
  }
  const authorizedRoots='@wps:org';
  const useScope=()=>fields.departmentMode.value==='scope';
  const selectedRoot=()=>useScope()?authorizedRoots:fields.rootDepartmentId.value.trim();
  function showChecks(data){
    for(const check of data.checks){
      const row=document.createElement('div'),label=document.createElement('strong'),message=document.createElement('span');
      label.textContent=check.label+' · '+(check.ok?'通过':'未通过');
      label.className=check.ok?'success':'failure';
      message.textContent=check.message;
      row.append(label,message);checks.append(row);
    }
    function apply(values){
      for(const [name,id] of Object.entries(values))fields[name].value=id;
      editing=true;syncInput();
      report('wps-result','通讯录 ID 尚未保存。');
      report('wps-directory-status','已填入表单。请核对通讯录范围，保存配置后生效。上方结果来自填入前的检测。');
    }
    const values={};
    for(const [item,name,label] of [[data.company,'companyId','企业'],[data.root,'rootDepartmentId','根部门']]){
      if(!item?.id)continue;
      values[name]=item.id;
      const row=document.createElement('div'),text=document.createElement('span'),button=document.createElement('button');
      text.textContent=label+' · '+(item.name?item.name+' · ':'')+item.id;
      button.type='button';button.className='link';button.textContent='填入'+label+' ID';
      button.onclick=()=>apply({[name]:item.id});
      row.append(text,button);ids.append(row);
    }
    if(values.companyId&&values.rootDepartmentId){
      fillBoth.hidden=false;
      fillBoth.onclick=()=>apply(values);
    }
    if(useScope()){
      report('wps-directory-status',data.company&&!fields.companyId.value?'可填入企业 ID 后重新检测。':'');
      return;
    }
    report('wps-directory-status',ids.childElementCount
      ?'如需限定在某个子部门，请保留手填的部门 ID。填入后仍需保存配置。'
      :'检测完成，未返回可填入的 ID。');
  }
  checkButton.onclick=async()=>{
    if(checking||busy||snapshot?.busy||!saved||org.hidden)return;
    clearChecks();
    const task=checking=new AbortController();
    const input={appId:fields.appId.value.trim(),appSecret:fields.appSecret.value,
      companyId:fields.companyId.value.trim(),rootDepartmentId:selectedRoot()};
    results.hidden=false;statusButtons();report('wps-directory-status','正在检查 WPS 应用和通讯录权限…');
    try{
      const data=await call('/wps/check-directory',input,AbortSignal.any([task.signal,AbortSignal.timeout(60000)]));
      if(checking!==task)return;
      if(!Array.isArray(data?.checks)||!data.checks.length)throw Error('未收到检测结果，请重试。');
      if(input.appSecret&&[...data.checks.flatMap(c=>[c.label,c.message]),data.company?.name,data.company?.id,data.root?.name,data.root?.id]
        .some(value=>typeof value==='string'&&value.includes(input.appSecret)))throw Error('检测结果包含敏感信息，已隐藏。');
      showChecks(data);
    }catch(error){
      if(checking!==task)return;
      const message=error.name==='TimeoutError'?'检测超时，请检查 WPS 网络连接后重试。':error.message;
      report('wps-directory-status',input.appSecret&&message.includes(input.appSecret)?'检测失败，请核对应用配置。':message,true);
    }finally{
      delete input.appSecret;
      if(checking===task){checking=null;statusButtons();}
    }
  };
  function syncInput(){
    org.hidden=!fields.directory.checked;
    fields.companyId.required=!org.hidden;
    fields.rootDepartmentId.required=!org.hidden&&!useScope();
    fields.rootDepartmentId.disabled=useScope();
    byId('wps-root').hidden=useScope();
    byId('wps-scope').hidden=!useScope();
    fields.rootDepartmentId.setCustomValidity(!useScope()&&selectedRoot()===authorizedRoots?'请从通讯录入口选择「按 WPS 授权范围」。':'');
    fields.appSecret.required=!saved?.configured||fields.appId.value.trim()!==saved.appId;
    fields.appSecret.placeholder=fields.appSecret.required?'请输入密钥':'留空沿用已保存的密钥';
  }
  const callback='/api/auth/wps/callback';
  function renderCallback(reload=false){
    if(!snapshot)return;
    const w=snapshot.runtime?.wps;
    const pending=pendingDuck(snapshot);
    const addresses=wpsOrigins(snapshot).map(url=>url+callback);
    // The service reports the callback it actually uses for authorization.
    // Older versions may still require a manual change before login works.
    const domain=pending?'':serviceEndpoints(snapshot).domain;
    const target=domain?domain+callback:'';
    const active=w?.domainRedirectUri||w?.redirectUri;
    const override=!!target&&w?.domainRedirectUri===target&&target!==w.redirectUri;
    const mismatch=target&&w?.redirectUri&&target!==w.redirectUri;
    const signature=JSON.stringify(addresses);
    if(saved&&(reload||origin.dataset.options!==signature)){
      origin.dataset.options=signature;
      origin.replaceChildren(new Option('自定义地址',''),...addresses.map(url=>new Option(new URL(url).origin,url)));
      if(reload)fields.redirectUri.value=saved.redirectUri||addresses[0]||'';
      origin.value=addresses.includes(fields.redirectUri.value)?fields.redirectUri.value:'';
    }
    const needsUpdate=target&&saved&&!saved.unreadable&&fields.redirectUri.value.trim()!==target;
    set('wps-uri',w?.redirectUri?(mismatch||!w.available?'服务配置回调地址 ':'生效回调地址 ')+w.redirectUri:'');
    byId('wps-domain').hidden=!(pending||mismatch||needsUpdate);
    byId('wps-domain-actions').hidden=!target;
    byId('wps-use-domain').hidden=!needsUpdate;
    set('wps-domain-uri',target);
    const note=pending?'DuckDNS 域名尚未通过验证。请在「局域网接入」检查解析和 443 证书，再配置登录入口。':
      override?'域名登录已使用下方回调。请在 WPS 开放平台登记完整地址，并同步保存服务器配置。':
      '回调地址与工作空间域名不一致。请在 WPS 开放平台登记下方地址，再填入并保存服务器配置。';
    set('wps-domain-note',note+(mismatch&&!saved?' 点击「读取配置」后可填入。':''));
    let loginAddress='';
    if(w?.available&&active&&!pending&&(!target||active===target)){
      try{loginAddress=new URL(active).origin;}catch{}
    }
    byId('wps-login-entry').hidden=!loginAddress;
    set('wps-entry',loginAddress);
  }
  byId('wps-copy-domain').onclick=()=>copyAddress('wps-domain-uri');
  byId('wps-use-domain').onclick=()=>{
    const target=byId('wps-domain-uri').textContent;
    if(!target||!saved||saved.unreadable||pendingDuck(snapshot)||target!==serviceEndpoints(snapshot).domain+callback)return;
    fields.redirectUri.value=origin.value=target;
    editing=true;
    renderCallback();
    report('wps-result','已填入域名回调，尚未保存。请在 WPS 开放平台登记相同地址后保存配置。');
    fields.redirectUri.focus();
  };
  function fill(data){
    clearChecks();saved=data;form.reset();form.hidden=false;editing=false;
    for(const name of ['appId','companyId','rootDepartmentId'])fields[name].value=data[name]||'';
    if(data.rootDepartmentId===authorizedRoots){
      fields.departmentMode.value='scope';
      fields.rootDepartmentId.value='';
    }
    renderCallback(true);
    fields.directory.checked=data.directory;fields.mailbox.checked=data.mailbox;
    byId('wps-remove').hidden=!data.configured;
    syncInput();statusButtons();
  }
  form.oninput=event=>{
    editing=true;
    if(['directory','departmentMode','appId','appSecret','companyId','rootDepartmentId'].includes(event.target.name))clearChecks();
    if(event.target===fields.redirectUri){origin.value='';renderCallback();}
    syncInput();
  };
  origin.onchange=()=>{
    if(origin.value)fields.redirectUri.value=origin.value;
    else fields.redirectUri.focus();
    editing=true;
    renderCallback();
  };
  byId('wps-copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(fields.redirectUri.value);report('wps-result','已复制回调地址。');}
    catch{fields.redirectUri.select();report('wps-result','请复制已选中的回调地址。');}
  };
  async function configure(action){
    if(busy||snapshot?.busy||checking)return;
    const readingConfig=action==='read',remove=action==='remove';
    if(readingConfig&&editing&&!await confirmAction('重新读取配置','未保存的 WPS 设置将被替换。','重新读取'))return;
    const appId=fields.appId.value.trim();
    const switching=saved?.configured&&appId!==saved.appId;
    if(!readingConfig){
      const impact=remove?'移除后将无法登录 WPS 或加入 WPS 工程。':switching?'更换应用 ID 后，原有 WPS 工程将无法访问。':'请确认回调地址已在 WPS 开放平台登记。';
      const scopeChange=!remove&&fields.directory.checked&&useScope()&&saved.rootDepartmentId!==authorizedRoots
        ?'将按 WPS 授权的所有部门开放目录，可能超出原来指定的部门范围。':'';
      const restart=snapshot.state==='running'?'保存后将重启服务，在线连接会暂时断开。':'保存后需启动服务才能生效。';
      if(!await confirmAction(remove?'移除 WPS 配置':switching?'更换 WPS 应用':'保存 WPS 配置',impact+scopeChange+restart,remove?'移除配置':'保存配置'))return;
    }
    const request=readingConfig?{}:{action,version:saved.version};
    if(action==='save')Object.assign(request,{appId,redirectUri:fields.redirectUri.value.trim(),appSecret:fields.appSecret.value,
      directory:fields.directory.checked,companyId:fields.companyId.value.trim(),rootDepartmentId:selectedRoot(),
      mailbox:fields.directory.checked&&fields.mailbox.checked,confirmAppChange:!!switching});
    fields.appSecret.value='';
    busy=true;buttons();report('wps-result',remoteConsole?'正在处理服务器上的 WPS 配置…':'正在等待管理员确认，请查看 Windows 提示。');
    try{
      const data=await call(readingConfig?'/wps/read':'/wps',request);
      fill(data);
      if(data.unreadable)report('wps-result','已保存的配置无法读取。请检查文件和权限，确认损坏后再移除。',true);
      else if(readingConfig)report('wps-result',data.configured?'已读取服务器保存的配置。密钥不会回显。':'服务器还没有保存 WPS 配置。');
      else report('wps-result',(remove?'已移除配置。':'已保存配置。')+(data.restarted?'服务已重新启动。':'启动服务后生效。'));
    }catch(e){report('wps-result',e.message,true);}
    finally{delete request.appSecret;busy=false;buttons();void refresh();}
  }
  byId('wps-read').onclick=()=>configure('read');
  byId('wps-remove').onclick=()=>configure('remove');
  byId('wps-copy-entry').onclick=()=>copyAddress('wps-entry');
  form.onsubmit=e=>{e.preventDefault();void configure('save');};

  function clearProject(){
    byId('acl-configure').hidden=true;
    picker?.dispose();picker=null;selected=null;changed=false;permissions.hidden=true;pickerBox.replaceChildren();
  }
  /* @include wps-picker.js */
  function showProject(record){
    clearProject();
    selected=record;permissions.hidden=false;
    pickerBox.innerHTML=wpsPicker.fields(record.access);
    picker=wpsPicker.bind(permissions,{access:record.access,isCurrent:()=>selected===record,
      request:(query,signal)=>call('/wps-projects/'+record.id+'/directory?'+query,null,signal),
      onChange:()=>{changed=true;report('acl-status','权限有未保存的修改。');statusButtons();}});
    report('acl-status','企业 ID '+record.companyId+' · 应用 ID '+record.appId);
  }
  async function loadProjects(reload=false){
    if(reading||busy)return;
    const previous=selected?.id||'';
    let next=reload?previous:project.value;
    if(changed&&!await confirmAction('放弃权限修改','切换或重新读取会丢弃未保存的名单。','放弃修改')){
      project.value=previous;return;
    }
    const epoch=++revision;
    reading=true;clearProject();statusButtons();report('acl-status','正在读取…');
    try{
      if(reload){
        project.replaceChildren();
        const data=await call('/wps-projects');
        if(epoch!==revision)return;
        if(!data.projects.length){report('acl-status','暂无 WPS 工程。请先在工作空间创建工程或绑定 WPS 账号。');return;}
        for(const item of data.projects)project.add(new Option(item.name+' · '+item.id,item.id));
        if(data.projects.some(item=>item.id===next))project.value=next;
        next=project.value;
      }
      const record=await call('/wps-projects/'+next);
      if(epoch===revision&&record.id===next)showProject(record);
    }catch(e){
      if(epoch===revision){report('acl-status',e.message,true);byId('acl-configure').hidden=false;}
    }
    finally{if(epoch===revision){reading=false;statusButtons();}}
  }
  byId('acl-refresh').onclick=()=>loadProjects(true);
  project.onchange=()=>loadProjects();
  permissions.onsubmit=async event=>{
    event.preventDefault();
    const target=selected;
    if(!changed||busy||!target||!await confirmAction('保存项目权限','将更新「'+target.name+'」的访问名单。所有已连接的成员都需要重新加入。','保存权限'))return;
    if(selected!==target||busy)return;
    const {wpsMembers,wpsGroups}=permissions.elements;
    const input={expectedAccessRevision:target.accessRevision,wpsMembers:JSON.parse(wpsMembers.value),wpsGroups:JSON.parse(wpsGroups.value)};
    busy=true;buttons();report('acl-status','正在保存权限…');
    try{
      const data=await call('/wps-projects/'+target.id,input);
      if(selected!==target)return;
      showProject(data);
      report('acl-status',data.accessRevision===target.accessRevision?'权限没有变化。':'已保存权限。成员重新加入后按新权限访问。');
    }catch(e){if(selected===target)report('acl-status',e.message,true);}
    finally{busy=false;buttons();void refresh();}
  };

  for(const id of ['log-source','activity-source']){
    const menu=byId(id);menu.add(new Option('全部来源',''));
    for(const [value,label] of Object.entries(sources))menu.add(new Option(label,value));
    menu.onchange=render;
  }
  byId('log-level').onchange=render;
  byId('activity-find').oninput=render;
  byId('log-search').oninput=()=>{showLogs();render();};
  const formatTime=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'—';
  const duration=value=>value<1000?value+' 毫秒':(value/1000).toFixed(1)+' 秒';
  function grantRow({nickname,subjectId,projectName,projectId,role,issuedAt,id}){
    const row=document.createElement('div');
    row.className='grant-row';
    const name=(nickname||'未记录姓名')+'的 MCP';
    const account=/^wps:[a-f0-9]{64}$/.test(subjectId)?'WPS · '+subjectId.slice(4,14):'昵称 · 非实名';
    const title=projectName||'未命名工程',permission=roles[role]||'角色未知',time=formatTime(issuedAt);
    for(const [label,detail] of [[name,account],[title,projectId],[permission,'授权于 '+time]]){
      const cell=document.createElement('span'),meta=document.createElement('small');
      cell.textContent=label;meta.textContent=detail;
      cell.append(meta);row.append(cell);
    }
    const revoke=document.createElement('button');
    revoke.type='button';revoke.className='danger';revoke.textContent='撤销';
    revoke.setAttribute('aria-label','撤销'+name+'对「'+title+'」的长期授权');
    revoke.onclick=async()=>{
      const epoch=session;
      const message='将撤销'+name+'（'+account+'）对「'+title+'」('+projectId+') 的长期授权。权限为'+permission+'，授权于 '+time+'。';
      if(!await confirmAction('撤销 MCP 长期授权',message,'确认撤销'))return;
      if(session!==epoch||!row.isConnected||revoke.disabled)return;
      busy=true;buttons();report('grants-state','正在撤销授权…');
      try{
        const result=await call('/mcp-grants/revoke',{projectId,id});
        if(result.revoked!==true)throw Error('未确认撤销结果，请重新读取授权。');
        row.remove();
        report('grants-state','已撤销'+name+'对「'+title+'」的长期授权。');
      }catch(error){
        if(epoch===session)report('grants-state',error.message,true);
      }finally{busy=false;buttons();void refresh();}
    };
    row.append(revoke);
    return row;
  }
  grantsRead.onclick=async()=>{
    if(grantsRead.disabled)return;
    const epoch=session;
    readingGrants=true;statusButtons();grantsList.replaceChildren();
    report('grants-state','正在读取授权…');
    try{
      const {grants}=await call('/mcp-grants');
      if(!Array.isArray(grants))throw Error('授权列表格式异常，请重新读取。');
      const list=document.createDocumentFragment();
      for(const grant of grants)list.append(grantRow(grant));
      grantsList.append(list);
      report('grants-state',grants.length?'读取于 '+formatTime(Date.now())+' · 共 '+grants.length+' 条':'当前没有 MCP 长期授权。');
    }catch(error){
      if(epoch===session)report('grants-state',error.message,true);
    }finally{if(epoch===session){readingGrants=false;statusButtons();}}
  };
  function rows(id,items,empty){
    const events=id==='event-list'||id==='admin-list',people=id==='people-list',prefix=events?'log':'activity';
    const query=byId(events?'log-search':'activity-find').value.trim().toLowerCase(),source=byId(prefix+'-source').value;
    const level=events?byId('log-level').value:'',list=byId(id);
    const output=document.createDocumentFragment();
    for(const item of items||[]){
      if(source&&item.source!==source||level&&item.level!==level)continue;
      const name=item.source==='mcp'&&item.nickname?item.nickname+'的 MCP':item.nickname||'—';
      const identity=item.authProvider==='wps'?(item.account?'WPS · '+item.account:'WPS'):
        item.authProvider==='local'?'昵称 · 非实名':'';
      const values=[sources[item.source]||'未知',name,item.projectName||item.projectId||'—'];
      if(events)values.push([levels[item.level],item.action,item.status,item.code].filter(Boolean).join(' · '),formatTime(item.at));
      else if(people)values.push([roles[item.role],states[item.state]].filter(Boolean).join(' · '),
        (item.state==='recent'?'上次活动 ':'开始 ')+formatTime(item.state==='recent'?item.lastSeen:item.since));
      else values.push([roles[item.role],item.action,Number.isFinite(item.durationMs)?duration(item.durationMs):'',
        Number.isInteger(item.revision)?'修订 '+item.revision:''].filter(Boolean).join(' · '),formatTime(item.at||item.startedAt));
      if(query&&![...values,item.projectId,identity].join(' ').toLowerCase().includes(query))continue;
      const row=document.createElement('div');row.className='activity-row';
      for(const [index,value] of values.entries()){
        const cell=document.createElement('span');cell.textContent=value;
        if(!index)cell.className='origin '+item.source;
        if(index===1&&identity){const detail=document.createElement('small');detail.textContent=identity;cell.append(detail);}
        if(index===2&&item.projectName&&item.projectId){const detail=document.createElement('small');detail.textContent=item.projectId;cell.append(detail);}
        if(index===3&&item.level)cell.className=item.level;
        row.append(cell);
      }
      output.append(row);
    }
    if(!output.childNodes.length)output.append(items?.length?'没有匹配的记录。':items?empty:'尚未取得运行数据。');
    list.replaceChildren(output);
  }
  function render(){
    const runtime=snapshot?.runtime,a=runtime?.activity,w=runtime?.wps;
    const missing=runtime?'请用启动服务的 Windows 账号打开管理页，升级后需先停止再启动服务。':'尚未取得运行数据，请检查服务和证书。';
    set('wps-runtime',!w?missing:w.available?'服务已加载应用 '+w.appId+' · '+(w.directory?(w.rootDepartmentId===authorizedRoots?'通讯录按 WPS 授权范围开放':'已启用企业通讯录'):'未启用企业通讯录')+'。实际登录和目录权限需通过 WPS 验证。':w.message||'当前服务未配置 WPS 登录。');
    renderCallback();
    set('activity-state',a?'在线表示协作连接仍在使用，已登录表示 WPS 会话有效，近期访问保留 5 分钟。WPS 短标识可区分同名账号。旧版 MCP 可能显示为 API。':missing);
    set('people-total',a?a.userCount+' 条会话'+(a.userCount>a.users.length?' · 显示前 '+a.users.length+' 条':''):'');
    set('write-total',a?a.writeCount+' 项'+(a.writeCount>a.writes.length?' · 显示前 '+a.writes.length+' 项':''):'');
    if(!byId('activity').hidden){
      rows('people-list',a?.users,'暂无登录或近期访问记录。');
      rows('write-list',a?.writes,'当前采样时没有正在写入的操作。');
      rows('history-list',a?.recent,'暂无写入记录。');
    }
    if(!byId('logs').hidden){
      rows('event-list',a?.events,'暂无事件。');
      rows('admin-list',snapshot?.adminEvents??[],'本次管理程序启动后暂无配置或授权操作。');
    }
  }
  let cancelDelete;
  async function confirmDelete(item){
    cancelDelete?.();
    const dialog=byId('project-delete'),field=byId('delete-name'),submit=byId('delete-submit');
    set('delete-impact','将删除「'+item.name+'」（'+item.id+'）及其全部页面和附件。在线成员会断开，未同步的修改可能丢失。30 天内可从回收站恢复。');
    field.value='';submit.disabled=true;
    field.oninput=()=>{submit.disabled=field.value!==item.name;};
    dialog.returnValue='';dialog.showModal();field.focus();
    // A previous close event can arrive after a rapid cancel and reopen.
    return new Promise(resolve=>{
      const finish=confirmed=>{
        dialog.onclose=field.oninput=cancelDelete=null;
        field.value='';set('delete-impact','');
        resolve(confirmed);
      };
      cancelDelete=()=>finish(false);
      dialog.onclose=()=>{
        if(!dialog.open)finish(dialog.returnValue==='ok'&&field.value===item.name);
      };
    });
  }

  function projectList(id){
    const deleting=id==='server-projects',node=part=>byId(id+'-'+part);
    const list=node('list'),query=node('query'),pager=node('pager');
    let loading=false,offset=0,total=0;
    function buttons(locked){
      for(const button of byId(id).querySelectorAll('button'))button.disabled=!!locked||loading||button.dataset.unavailable==='true';
      node('prev').disabled=locked||loading||!offset;
      node('next').disabled=locked||loading||offset+100>=total;
      query.disabled=loading;
    }
    function row(item){
      const row=document.createElement('div'),button=document.createElement('button');
      row.className='grant-row';
      const column=(value,note)=>{
        const cell=document.createElement('span'),small=document.createElement('small');
        cell.textContent=value;small.textContent=note;cell.append(small);row.append(cell);
      };
      const stamp=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
      if(deleting){
        const modes={wps:'WPS',protected:'密码保护','public-read':'免密预览',open:'免密编辑'};
        column(item.name,item.id);
        column(modes[item.mode]||item.mode,item.listed?'公开':'不公开');
        column(item.online+' 人在线','更新 '+stamp(item.updatedAt));
        button.className='danger';button.textContent='删除';
      }else{
        column(item.name,item.type+(item.size?' · '+Math.ceil(item.size/1024).toLocaleString()+' KB':''));
        column(item.projectName,item.projectId);
        column('到期 '+stamp(item.expiresAt),'删除 '+stamp(item.deletedAt));
        button.textContent=item.unavailable?'请先恢复项目':'恢复';
        button.dataset.unavailable=String(!!item.unavailable);
      }
      button.onclick=async()=>{
        const epoch=session;
        const impact=item.kind==='project'?'恢复原项目、媒体和访问权限，原登录会话不会恢复。':
          item.kind==='asset'?'恢复到原项目的附件库。已删除的引用不会自动重建。':
          '恢复同批删除的内容和关联附件。已归档页面仍在项目回收站，恢复页面权限时成员需要重新加入。';
        const confirmed=deleting?await confirmDelete(item):await confirmAction('恢复「'+item.name+'」',item.projectName+'（'+item.projectId+'）'+impact,'确认恢复');
        if(confirmed&&epoch===session)await load(offset,item);
      };
      row.append(button);return row;
    }
    async function load(start=0,item){
      if(loading)return;
      const epoch=session;
      loading=true;statusButtons();
      report(id+'-state',item?(deleting?'正在删除…':'正在恢复…'):'正在读取…');
      let message='';
      try{
        if(item){
          if(deleting)await call('/server-projects/delete',{projectId:item.id,confirmName:item.name,expectedRevision:item.revision});
          else await call('/recycle/restore',{trashId:item.trashId});
          message=deleting?'已将「'+item.name+'」移入回收站。':'已恢复「'+item.name+'」。';
        }
        const page=index=>call('/'+id+'?'+new URLSearchParams({offset:index,q:query.value.trim()}));
        let data=await page(start);
        if(!data.items.length&&start)data=await page(start=0);
        offset=start;total=data.total;
        list.replaceChildren(...data.items.map(row));
        pager.hidden=total<=100;
        report(id+'-state',message+(total?'共 '+total+' 条'+(total>100?' · 第 '+(start/100+1)+' 页':''):query.value.trim()?'没有匹配的记录。':deleting?'暂无服务器工程。':'暂无可恢复的内容。'));
      }catch(error){
        if(session===epoch){
          list.replaceChildren();pager.hidden=true;
          report(id+'-state',message+error.message,true);
        }
      }finally{if(epoch===session){loading=false;statusButtons();}}
    }
    node('find').onsubmit=event=>{event.preventDefault();void load();};
    node('refresh').onclick=()=>load();
    node('prev').onclick=()=>load(offset-100);
    node('next').onclick=()=>load(offset+100);
    return {id,load,buttons,reset(){
      loading=false;offset=total=0;query.value='';list.replaceChildren();set(id+'-state','');pager.hidden=true;
    }};
  }
  const lists=['server-projects','recycle'].map(projectList);
  function reset(){
    cancelDelete?.();
    if(byId('project-delete').open)byId('project-delete').close('cancel');
    for(const view of lists)view.reset();
    if(byId('confirm').open)byId('confirm').close('cancel');
    set('impact','');
    byId('log-search').value='';byId('activity-find').value='';
    readingGrants=false;grantsList.replaceChildren();report('grants-state','点击“读取授权”查看各工程的 MCP 长期授权。');
    session++;revision++;reading=false;editing=false;saved=null;clearProject();project.replaceChildren();
    clearChecks();form.reset();form.hidden=true;origin.replaceChildren();statusButtons();
    byId('wps-domain').hidden=byId('wps-login-entry').hidden=true;
    for(const id of ['acl-status','wps-result','wps-runtime','wps-uri','wps-entry','wps-domain-note','wps-domain-uri','people-list','event-list','admin-list','write-list','history-list','recent','log-list'])set(id,'');
  }
  return {buttons:statusButtons,render,reset,show(id){
    render();
    for(const view of lists)if(id===view.id)void view.load();
    if(id==='permissions'&&!selected)void loadProjects(true);
  }};
}
