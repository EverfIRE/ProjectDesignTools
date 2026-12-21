'use strict';
function createMaintenance(windowButtons){
  const login=byId('login-form'),update=byId('update'),add=byId('add'),rollback=byId('rollback');
  const updateButton=update.querySelector('[type=submit]'),picker=update.elements.file,cancel=byId('cancel-update');
  const forceOption=byId('force-option'),forceBox=update.elements.force;
  const forceWarning='更新会断开在线连接，尚未同步的修改可能丢失。';
  const waitLimit=5*60*1000;
  const timedOut='等待已超时，请重新确认更新。';
  const switchButton=byId('reload-controller');
  let pending=null,uploading=false;
  function fileError(file){
    if(!file)return '请选择新版 .lju 签名更新包。';
    if(!/\.lju$/i.test(file.name))return '请选择 .lju 签名更新包，不能使用完整安装 ZIP。';
    if(!file.size||file.size>256*1024*1024)return '更新包不能为空或超过 256 MiB。';
    return '';
  }
  function counts(r){
    return '在线连接 '+r.clients+'，上传 '+r.uploads+'，排队写入 '+r.queued+'。';
  }
  function readiness(s,force=false){
    if(!s)return '正在读取服务状态。';
    const {state,runtime:r,maintenance:m}=s;
    if(s.busy)return '服务器正在执行管理操作，请稍后重试。';
    if(m?.unavailable)return m.unavailable;
    if(m?.interrupted)return '上次更新中断，请先恢复程序。';
    if(state==='stopped')return '服务已停止。请先启动服务，运行状态正常后再确认更新。';
    if(state!=='running'||!r)return '未取得运行状态，请刷新状态并检查服务日志。';
    if(![r.clients,r.uploads,r.queued].every(n=>Number.isSafeInteger(n)&&n>=0))
      return '未取得完整的连接、上传和写入数量，请刷新状态并检查服务日志。';
    if(force){
      if(!m?.forceUpdate)return '请重新打开新版管理工具。';
      if(r.uploads||r.queued)return counts(r)+'强制更新仍需等待上传和写入结束。';
    }else if(r.clients||r.uploads||r.queued)
      return counts(r)+'请保存并关闭所有工作空间，保留管理页。';
    return '';
  }
  function cancelWaiting(message){
    if(!pending)return;
    clearTimeout(pending.timer);
    forceBox.checked=false;
    pending=null;
    if(message)notice(message,true);
  }
  // Only a status request started after this confirmation may trigger the upload.
  function check(ticket){
    if(!ticket||pending!==ticket)return;
    const s=snapshot;
    if(Date.now()>=ticket.until)return cancelWaiting(timedOut);
    if(ticket.file!==picker.files[0]||ticket.version&&s.runtime?.version!==ticket.version)
      return cancelWaiting('更新包或运行版本已变化，请重新确认更新。');
    if(ticket.force && !s.maintenance?.forceUpdate)
      return cancelWaiting('管理工具已变化，请重新确认更新。');
    if(!readiness(s,ticket.force)){
      cancelWaiting();
      void change('update',ticket.file,ticket.force);
    }
  }
  let lastRows='',authenticating=false,localDirectory=null;
  const isLocal=s=>!remoteConsole&&s?.localAccountManagement===true;
  const accountDirectory=s=>isLocal(s)?localDirectory:s;
  function accountForm(){
    const name=add.elements.username.value.trim(),directory=accountDirectory(snapshot);
    const existing=directory?.accounts?.includes(name);
    add.querySelector('[type=submit]').textContent=existing?'重置密码并保存权限':'新增账号';
    add.elements.manageAccounts.checked=!!directory?.managers?.includes(name);
  }
  add.elements.username.oninput=accountForm;
  byId('read-accounts').onclick=()=>{if(isLocal(snapshot))void change('accounts/read',{});};
  async function post(path,data,token=key,force=false){
    const binary=data instanceof File;
    const headers={'Content-Type':binary?'application/octet-stream':'application/json'};
    if(binary&&path==='update'&&force)headers['X-Luojian-Update-Mode']='force';
    if(token)headers.Authorization='Bearer '+token;
    const response=await fetch('/'+path,{method:'POST',headers,body:binary?data:JSON.stringify(data),
      cache:'no-store',credentials:'omit',redirect:'error'});
    const result=await response.json();
    if(response.status===401&&token&&key===token)logout(result.error);
    if(!response.ok)throw Error(result.error||'服务器未确认操作结果。');
    return result;
  }
  async function authenticate(bootstrap){
    if(authenticating)return;
    authenticating=true;login.querySelector('button').disabled=true;
    try{
      const {username,password}=login.elements;
      const user=bootstrap?await post('setup',{key:bootstrap}):await post('login',{name:username.value.trim(),password:password.value});
      key=user.token;
      login.reset();
      await refresh();
    }catch(error){logout(error.message);}
    finally{authenticating=false;login.querySelector('button').disabled=false;}
  }
  async function signOut(){
    const token=key;
    logout();
    try{await post('logout',{},token);}
    catch{if(!key)set('login-error','已退出此页面，未能确认服务器会话是否失效。');}
  }
  function row(id,text,label,callback){
    const item=document.createElement('div'),value=document.createElement('span'),button=document.createElement('button');
    item.className='admin-entry';
    value.textContent=text;button.textContent=label;button.onclick=callback;
    item.append(value,button);byId(id).append(item);
    return button;
  }
  function buttons(){
    const s=snapshot,m=s?.maintenance;
    const locked=busy||!!s?.busy||!s;
    switchButton.disabled=locked||!!pending||!!m?.interrupted;
    const error=fileError(picker.files[0]);
    const unavailable=!!m?.unavailable||!!m?.interrupted;
    if(pending&&(locked||unavailable||s.state!=='running')){
      cancelWaiting('服务状态已变化，已取消等待。请重新确认更新。');
    }
    const stopped=s?.state==='stopped';
    forceOption.hidden=!m?.forceUpdate;
    forceBox.disabled=locked||unavailable||!!pending||forceOption.hidden||s?.state!=='running';
    if(stopped||forceOption.hidden)forceBox.checked=false;
    const force=pending?.force??forceBox.checked;
    const reason=readiness(s,force);
    picker.required=!stopped;
    updateButton.disabled=locked||unavailable||!!pending||(!stopped&&!!error);
    updateButton.textContent=uploading?'正在更新…':pending?(force?'等待上传和写入结束…':'等待空闲…'):
      stopped?'启动服务':force?'校验并强制更新':'校验并更新';
    updateButton.classList.toggle('danger',force);
    updateButton.classList.toggle('primary',!force);
    picker.disabled=locked||unavailable||!!pending;
    cancel.hidden=!pending;
    set('update-state',uploading?'正在上传、校验并安装更新包，请勿关闭管理工具。':
      busy?'正在执行管理操作。':locked||unavailable||stopped?reason:
      pending?(force?'无需退出，条件满足后自动上传。':'将在空闲后自动上传。')+(reason||'正在确认服务状态。'):
      force?(error||reason||counts(s.runtime)+forceWarning):
      picker.files.length&&error?error:reason||error||'已选择更新包。确认后将校验签名和文件，短暂停服并自动重启。');
    rollback.disabled=locked||!!pending||!m?.previous||(!m.interrupted&&!!readiness(s));
    for(const button of byId('local').querySelectorAll('button'))button.disabled=locked;
  }
  // Older controllers appended the management port to a working workspace URL
  // without verifying the certificate on that separate listener.
  function render(s){
    const m=s.maintenance||{},r=s.runtime;
    set('version',r?.version?'v'+r.version:'未取得运行版本');
    const disk=m.installedVersion,loaded=m.controllerVersion;
    set('controller-version',loaded?'v'+loaded:'未取得管理版本');
    set('installed-version',disk?'v'+disk:'未取得安装版本');
    const mismatch=r?.version&&loaded!==r.version;
    const serviceMismatch=disk&&r?.version&&disk!==r.version;
    const canSwitch=mismatch&&!serviceMismatch&&disk&&m.controllerReload&&!m.interrupted;
    switchButton.hidden=!canSwitch;
    const message=serviceMismatch?'服务仍在运行其他版本。请确认更新已结束，所有人保存并退出后，在运行概览重启服务。':
      canSwitch?'管理工具与服务版本不同。可单独切换管理工具，工作空间会保持运行。':
      mismatch?(loaded?'管理工具 v'+loaded+' 与服务版本不同。':'管理工具版本未确认。')+reopenConsole:'';
    byId('controller-warning').hidden=!message;
    set('controller-warning',message);
    byId('recovery').hidden=!m.previous;
    rollback.textContent=(m.interrupted?'恢复到 ':'回退到 ')+(m.previous||'');
    set('admin-name',s.administrator||'本机管理密钥登录');
    const local=isLocal(s),directory=accountDirectory(s);
    set('admin-scope',local?'账号保存在本机。读取或保存时请确认 Windows 管理员授权。远程登录需在服务器另行开启 remote-admin.cmd。':s.accounts?'远程管理仅限本机及同一子网。关闭服务器维护窗口后，远程管理将停止。':
      remoteConsole?'当前维护账号可管理服务器和项目。如需管理其他维护账号，请联系服务器本机管理员授权。':
      '如需局域网登录，在服务器双击 remote-admin.cmd。通过管理员确认后，在新窗口的「管理员」中开通账号。');
    byId('local').hidden=!local&&!s.accounts;
    byId('read-accounts').hidden=!local;
    byId('delegate').hidden=!local&&!s.owner;
    if(s.managementHttps&&!s.managementHttps.verified)byId('admin-scope').textContent+=' '+s.managementHttps.message;
    const state=JSON.stringify([s.addresses,s.runtime?.access?.origin,directory?.accounts,directory?.managers,local,s.owner]);
    if(state===lastRows)return;
    lastRows=state;
    byId('links').replaceChildren();byId('accounts').replaceChildren();
    // Allow the domain only if it matches this running service and its verified transport.
    const ips=(s.addresses||[]).filter(url=>/^https:\/\/(?:\d{1,3}\.){3}\d{1,3}:\d+\/?$/.test(url));
    const active=s.runtime?.access;
    if(active?.mode==='domain'&&active.ready){
      const host=new URL(active.origin).hostname;
      const management='https://'+host+':'+location.port+'/';
      if(s.addresses?.includes(management)&&(!active.publicCertificate||s.managementHttps?.verified))ips.splice(0,ips.length,management);
      else ips.length=0;
    }
    byId('admin-ip').hidden=!ips.length;
    for(const url of ips)row('links',url,'复制地址',async()=>{
      try{await navigator.clipboard.writeText(url);notice('已复制管理地址。');}
      catch{notice('请选中并复制管理地址。',true);}
    });
    accountForm();
    for(const name of directory?.accounts||[]){
      const elevated=directory.managers?.includes(name);
      const button=row('accounts',name+(elevated?' · 可管理账号':''),'撤销',()=>{
        if(confirm('撤销 '+name+' 的管理员权限并结束其会话？'))void change('remove',{name});
      });
      button.hidden=!!elevated&&!local&&!s.owner;
      if(!button.hidden){
        const reset=document.createElement('button');
        reset.type='button';reset.textContent='重置密码';
        reset.onclick=()=>{
          add.closest('details').open=true;
          add.elements.username.value=name;add.elements.password.value='';
          accountForm();add.elements.password.focus();
        };
        button.before(reset);
      }
    }
  }
  // Wait for a fresh listener. A restarted remote controller deliberately
  // discards all previous bearer tokens and requires a new administrator login.
  async function afterSwitch(expected,token){
    notice('正在切换到管理工具 v'+expected+'，请勿关闭维护窗口。');
    for(let n=0;n<25&&key===token;n++){
      await new Promise(resolve=>setTimeout(resolve,600));
      try{
        const response=await fetch('/status',{headers:{Authorization:'Bearer '+token,'X-Admin-Poll':'1'},
          cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(2000)});
        if(key!==token)return;
        if(response.status===401&&remoteConsole){location.reload();return;}
        if(response.ok&&(await response.json()).maintenance?.controllerVersion===expected){location.reload();return;}
      }catch{}
    }
    if(key===token)notice('尚未确认管理工具已切换。'+reopenConsole,true);
  }
  switchButton.onclick=()=>{
    const expectedVersion=snapshot?.maintenance?.installedVersion;
    if(!expectedVersion||switchButton.disabled||switchButton.hidden)return;
    if(confirm('仅重启管理工具并载入已安装的 v'+expectedVersion+'。工作空间不会断开。'+(remoteConsole?'远程管理员需要重新登录。':'')))
      void change('controller/reload',{expectedVersion});
  };
  async function change(action,data,force=false){
    if(!key||busy||snapshot?.busy)return;
    const current=key,upgrading=action==='update'||action==='rollback';
    const reading=action==='accounts/read',account=reading||action==='account'||action==='remove';
    uploading=action==='update';busy=true;windowButtons();
    notice(account&&isLocal(snapshot)?'请在服务器确认 Windows 管理员授权。':upgrading?'正在校验和处理程序文件，请勿关闭管理工具。':action==='controller/reload'?'正在校验已安装的管理工具。':'正在保存账号…');
    try{
      const result=await post(action,data,current,force);
      if(key!==current)return;
      if(isLocal(snapshot)&&account)localDirectory={accounts:result.accounts,managers:result.managers};
      if(upgrading)update.reset();
      else if(account&&!reading){add.reset();accountForm();}
      if(result.controllerRestart)return await afterSwitch(result.result,current);
      notice(upgrading?'服务运行检查通过，当前版本 '+result.result+'。'+reopenConsole:
        reading?'已读取 '+result.accounts.length+' 个维护账号。':action==='remove'?'已撤销维护账号。':
        data.createOnly?'已新增维护账号。':'维护账号已更新。');
    }catch(error){if(key===current)notice(error.message,true);}
    finally{uploading=false;busy=false;windowButtons();if(key===current)await refresh();}
  }
  add.onsubmit=event=>{
    event.preventDefault();
    const {username,password}=add.elements;
    const data={name:username.value.trim(),password:password.value};
    const local=isLocal(snapshot),directory=accountDirectory(snapshot);
    if(!local&&!directory?.accounts)return;
    if(Array.from(data.password.trim()).length<6)return notice('密码至少 6 个字符，首尾空格不计入最短长度。',true);
    if(snapshot.owner||local)data.manageAccounts=add.elements.manageAccounts.checked;
    if(directory?.accounts?.includes(data.name)){
      if(!confirm('确认重置「'+data.name+'」的密码并结束其已有会话？'+(snapshot.owner||local?'将按当前勾选项保存账号管理权限。':'')))return;
      data.resetOnly=true;
    }else data.createOnly=true;
    void change('account',data);
  };
  forceBox.onchange=buttons;
  picker.onchange=picker.oninput=()=>{cancelWaiting();forceBox.checked=false;buttons();};
  cancel.onclick=()=>{cancelWaiting();buttons();notice('已取消等待，尚未上传更新包。');};
  update.onsubmit=event=>{
    event.preventDefault();
    if(updateButton.disabled||!key)return;
    if(snapshot.state==='stopped')return void operate('Start');
    const file=picker.files[0];
    if(fileError(file))return buttons();
    const force=forceBox.checked&&!forceBox.disabled;
    const prompt=force
      ? '确认已备份数据并强制安装 '+file.name+'？\n'+(snapshot.runtime?counts(snapshot.runtime):'')+forceWarning+
        '\n不等待用户退出。若有上传或写入，最多等待 5 分钟，结束后自动更新并重启服务。'
      : '确认已备份数据，校验并安装 '+file.name+'？服务空闲后将自动上传并短暂停服，最多等待 5 分钟。';
    if(!confirm(prompt))return;
    pending={file,force,version:snapshot.runtime?.version,until:Date.now()+waitLimit,
      timer:setTimeout(()=>{cancelWaiting(timedOut);buttons();},waitLimit)};
    notice('');buttons();void refresh();
  };
  rollback.onclick=()=>{if(confirm('确认恢复程序文件并重启服务？项目数据保持不变。'))void change('rollback',{});};
  return {render,buttons,authenticate,signOut,check,cancelWaiting,get pending(){return pending;},reset(){
    cancelWaiting();
    lastRows='';localDirectory=null;add.reset();update.reset();
    byId('accounts').replaceChildren();byId('links').replaceChildren();byId('local').hidden=true;
    byId('admin-ip').hidden=true;byId('admin-ip').open=false;
    set('admin-name','');set('admin-scope','');
  }};
}
