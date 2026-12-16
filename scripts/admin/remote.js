const find=id=>document.getElementById(id);
let token='', current;
const key=location.hash.slice(1);
history.replaceState(null,'','/');
function notice(text,error=false){
  find('notice').textContent=text;
  find('notice').classList.toggle('error',error);
}
function logout(){
  token='';current=null;
  find('user').hidden=find('panel').hidden=true;
  find('login').hidden=false;
  find('login').reset();find('update').reset();find('add').reset();
  find('local').hidden=true;
  find('accounts').replaceChildren();find('links').replaceChildren();
}
async function call(path,data){
  const upload=data instanceof File;
  const headers=token?{Authorization:'Bearer '+token}:{};
  if(data)headers['Content-Type']=upload?'application/octet-stream':'application/json';
  const response=await fetch('/'+path,{method:data?'POST':'GET',headers,body:data?(upload?data:JSON.stringify(data)):undefined,
    credentials:'omit',redirect:'error'});
  const result=await response.json();
  if(response.status===401)logout();
  if(!response.ok)throw Error(result.error);
  return result;
}
function row(host,name,label,run){
  const item=document.createElement('div'),button=document.createElement('button');
  item.className='row';item.textContent=name;button.textContent=label;button.onclick=run;
  item.append(button);find(host).append(item);
}
async function refresh(){
  const s=await call('status');current=s;
  find('version').textContent=s.version||'—';
  find('state').textContent=s.interrupted?'待恢复':s.busy?'维护中':({running:'运行中',stopped:'已停止',starting:'启动中',stopping:'停止中'})[s.state]||'无法确认';
  find('clients').textContent=s.clients??'—';
  find('pending').textContent=(s.uploads??'—')+' / '+(s.queued??'—');
  const idle=s.state==='running'&&s.clients===0&&!s.uploads&&!s.queued&&!s.busy;
  for(const button of document.querySelectorAll('[data-control]'))
    button.disabled=!!s.busy||s.interrupted||(button.dataset.control==='Start'?s.state!=='stopped':!idle);
  find('update').querySelector('button').disabled=!idle||s.interrupted;
  find('rollback').hidden=!s.previous;
  find('rollback').disabled=!!s.busy||!idle&&!s.interrupted;
  find('rollback').textContent=(s.interrupted?'恢复未完成的更新至 ':'回退到 ')+s.previous;
  find('local').hidden=!s.accounts;
  if(s.accounts){
    find('links').replaceChildren();find('accounts').replaceChildren();
    for(const url of s.addresses)row('links',url,'复制地址',()=>run(async()=>{await navigator.clipboard.writeText(url);notice('地址已复制');}));
    for(const name of s.accounts)row('accounts',name,'撤销',()=>{if(confirm('撤销 '+name+' 的管理员权限并结束其会话？'))change('remove',{name});});
  }
}
async function run(fn){
  try{await fn();}catch(error){notice(error.message,true);}
}
function change(path,data){
  return run(async()=>{
    find('panel').inert=true;
    notice(path==='update'?'正在上传并校验，请等待服务器返回结果…':'正在执行，请稍候…');
    try{
      const result=await call(path,data);
      notice(path==='update'||path==='rollback'?'已通过运行检查，当前版本 '+result.result:'操作已完成');
      find('update').reset();find('add').reset();
    }catch(error){notice(error.message,true);}
    finally{find('panel').inert=false;if(token)await refresh();}
  });
}
function login(path,data){
  run(async()=>{
    const user=await call(path,data);
    token=user.token;find('name').textContent=user.name;
    find('login').reset();find('login').hidden=true;
    find('user').hidden=find('panel').hidden=false;
    notice('');await refresh();
  });
}
for(const id of ['login','add'])find(id).onsubmit=e=>{
  e.preventDefault();
  const {username,password}=e.target.elements;
  const data={name:username.value.trim(),password:password.value};
  if(id==='login')login('login',data);
  else if(!current.accounts.includes(data.name)||confirm('重置该账号的密码并结束已有会话？'))change('account',data);
};
find('refresh').onclick=()=>run(async()=>{await refresh();notice('状态已刷新');});
find('logout').onclick=()=>run(async()=>{try{await call('logout',{});}finally{logout();notice('');}});
for(const button of document.querySelectorAll('[data-control]'))button.onclick=()=>{
  if(confirm('确认'+button.textContent+'？'))change('control',{action:button.dataset.control});
};
find('update').onsubmit=e=>{
  e.preventDefault();const file=e.target.elements.file.files[0];
  if(file&&confirm('确认已备份数据，校验并安装 '+file.name+'？'))change('update',file);
};
find('rollback').onclick=()=>{if(confirm('将恢复程序文件并重启服务，项目数据保持不变。继续？'))change('rollback',{});};
logout();
if(key)login('setup',{key});
