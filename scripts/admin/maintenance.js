'use strict';
function createMaintenance(windowButtons){
  const login=byId('login-form'),update=byId('update'),add=byId('add'),rollback=byId('rollback');
  const updateButton=update.querySelector('button');
  let lastRows='',authenticating=false;
  async function post(path,data,token=key){
    const binary=data instanceof File;
    const headers={'Content-Type':binary?'application/octet-stream':'application/json'};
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
    const s=snapshot,r=s?.runtime,m=s?.maintenance;
    const locked=busy||!!s?.busy||!s;
    const idle=s?.state==='running'&&r?.clients===0&&r.queued===0&&r.uploads===0;
    updateButton.disabled=locked||!idle||!!m?.unavailable||!!m?.interrupted;
    update.elements.file.disabled=locked||!!m?.unavailable||!!m?.interrupted;
    rollback.disabled=locked||!m?.previous||(!idle&&!m.interrupted);
    for(const button of byId('local').querySelectorAll('button'))button.disabled=locked;
  }
  function render(s){
    const m=s.maintenance||{},r=s.runtime;
    set('version',r?.version?'v'+r.version:'未取得运行版本');
    set('update-state',m.unavailable||(m.interrupted?'上次更新中断，请先恢复程序。':
      s.busy?'服务器正在执行管理操作。':!r?'请启动服务并确认运行状态。':
      r.clients||r.uploads||r.queued?'仍有在线连接、上传或排队写入。请先让所有人保存并关闭工作空间。':
      '更新会校验签名和文件，短暂停服后自动启动。运行检查失败时将尝试恢复原版本。'));
    byId('recovery').hidden=!m.previous;
    rollback.textContent=(m.interrupted?'恢复到 ':'回退到 ')+(m.previous||'');
    set('admin-name',s.administrator||'本机管理密钥登录');
    set('admin-scope',s.accounts?'复制同一子网可访问的管理地址。关闭服务器维护窗口后，远程管理将停止。':
      remoteConsole?'当前维护账号可管理服务器和项目。如需管理其他维护账号，请联系服务器本机管理员授权。':
      '如需局域网登录，在服务器双击 remote-admin.cmd。通过管理员确认后，在新窗口的「管理员」中开通账号。');
    byId('open-https').hidden=remoteConsole;
    byId('local').hidden=!s.accounts;
    byId('delegate').hidden=!s.owner;
    const state=JSON.stringify([s.addresses,s.accounts,s.managers]);
    if(state===lastRows)return;
    lastRows=state;
    byId('links').replaceChildren();byId('accounts').replaceChildren();
    for(const url of s.addresses||[])row('links',url,'复制地址',async()=>{
      try{await navigator.clipboard.writeText(url);notice('已复制管理地址。');}
      catch{notice('请选中并复制管理地址。',true);}
    });
    for(const name of s.accounts||[]){
      const elevated=s.managers.includes(name);
      const button=row('accounts',name+(elevated?' · 可管理账号':''),'撤销',()=>{
        if(confirm('撤销 '+name+' 的管理员权限并结束其会话？'))void change('remove',{name});
      });
      button.hidden=elevated&&!s.owner;
    }
  }
  async function change(action,data){
    if(!key||busy||snapshot?.busy)return;
    const current=key,upgrading=action==='update'||action==='rollback';
    busy=true;windowButtons();
    notice(upgrading?'正在校验和处理程序文件，请勿关闭管理工具。':'正在保存账号…');
    try{
      const result=await post(action,data);
      if(key!==current)return;
      if(upgrading)update.reset();else add.reset();
      notice(upgrading?'服务运行检查通过，当前版本 '+result.result+'。请重新打开管理工具以加载对应版本。':'维护账号已更新。');
    }catch(error){if(key===current)notice(error.message,true);}
    finally{busy=false;windowButtons();if(key===current)await refresh();}
  }
  add.onsubmit=event=>{
    event.preventDefault();
    const {username,password}=add.elements;
    const data={name:username.value.trim(),password:password.value};
    if(!snapshot?.accounts)return;
    if(snapshot.owner)data.manageAccounts=add.elements.manageAccounts.checked;
    if(!snapshot.accounts.includes(data.name)||confirm('按当前勾选的权限重置该账号并结束已有会话？'))void change('account',data);
  };
  update.onsubmit=event=>{
    event.preventDefault();
    const file=update.elements.file.files[0];
    if(!file||updateButton.disabled)return;
    if(!file.size||file.size>256*1024*1024)return notice('请选择有效的更新包，文件不能超过 256 MiB。',true);
    if(confirm('确认已备份数据，校验并安装 '+file.name+'？服务将短暂停止。'))void change('update',file);
  };
  rollback.onclick=()=>{if(confirm('确认恢复程序文件并重启服务？项目数据保持不变。'))void change('rollback',{});};
  return {render,buttons,authenticate,signOut,reset(){
    lastRows='';add.reset();update.reset();
    byId('accounts').replaceChildren();byId('links').replaceChildren();byId('local').hidden=true;
    set('admin-name','');set('admin-scope','');
  }};
}
