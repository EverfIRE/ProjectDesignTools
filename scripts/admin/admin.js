'use strict';
const byId=id=>document.getElementById(id);
const set=(id,value)=>{byId(id).textContent=value??'—';};
const icons={
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  shield:'M12 2l9 4v6q-1 7-9 10-8-3-9-10V6zM8 12l3 3 5-6',
  key:'M14 13a6 6 0 1 0-3-3l-9 9v3h4l2-2v-2h2zM17 7h.1',
  network:'M9 2h6v6H9zM12 8v4M5 16v-4h14v4M2 16h6v6H2zM16 16h6v6h-6z',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  sliders:'M3 6h5m4 0h9M3 18h9m4 0h5M8 3h4v6H8zM12 15h4v6h-4z',
  file:'M5 2h10l4 4v16H5zM14 2v5h5M9 12h6M9 16h6',
  external:'M14 3h7v7M21 3 10 14M10 5H4v15h15v-6',
  logout:'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
  refresh:'M21 4v6h-6M3 20v-6h6M4 9a8.4 8.4 0 0 1 16-1l1 2M3 14l1 2a8.4 8.4 0 0 0 16-1',
  server:'M3 3h18v7H3zM3 14h18v7H3zM7 6.5h2M7 17.5h2',
  start:'M6 3v18l14-9z',stop:'M5 5h14v14H5z',
  users:'M3 21v-2a6 6 0 0 1 12 0v2M9 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8M16 4c4 1 4 6 0 7m1 3q5 1 4 7',
  folder:'M2 5h8l2 2h10v13H2zM2 10h20',
  up:'M12 16V3m-6 6 6-6 6 6M4 14v6h16v-6',chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  copy:'M9 9h12v12H9zM15 6V3H3v12h3'
};
for(const mark of document.querySelectorAll('[data-icon]')){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',icons[mark.dataset.icon]);svg.append(path);mark.append(svg);
}
const config=byId('config'),field=name=>config.elements.namedItem(name);
const controls=document.querySelectorAll('[data-control]');
const labels={running:'运行中',stopped:'已停止',missing:'未安装',starting:'正在启动',stopping:'正在停止',unknown:'状态未知'};
const time=value=>new Date(value).toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'});
function notice(message,error=false) {
  set('notice',message);byId('notice').hidden=!message;byId('notice').classList.toggle('error',error);
}
function size(bytes){
  if(!Number.isFinite(bytes))return '—';
  const unit=Math.min(3,Math.floor(Math.log2(Math.max(1,bytes))/10));
  return (bytes/1024**unit).toFixed(unit?1:0)+' '+['B','KiB','MiB','GiB'][unit];
}
const chart=byId('traffic');
let samples=[],last=null;
function draw(){
  const w=chart.clientWidth,h=chart.clientHeight,ratio=window.devicePixelRatio||1;
  if(!w||!h)return;
  chart.width=w*ratio;chart.height=h*ratio;
  const ctx=chart.getContext('2d');
  const style=getComputedStyle(chart),color=name=>style.getPropertyValue('--'+name).trim();
  ctx.scale(ratio,ratio);ctx.font='11px Segoe UI, sans-serif';ctx.fillStyle=color('mute');
  const top=12,bottom=h-26,left=74,right=w-8;
  const peak=Math.max(1024,...samples.map(p=>Math.max(p.inbound,p.outbound)));
  const limit=2**Math.ceil(Math.log2(peak));
  for(let i=0;i<5;i++){
    const y=top+(bottom-top)*i/4;
    ctx.beginPath();ctx.strokeStyle=color('grid');ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillText(size(limit*(4-i)/4),0,y+4);
  }
  for(let i=0;i<=4;i++){
    if(w<370&&i%2)continue;
    ctx.textAlign=i===4?'right':i?'center':'left';
    ctx.fillText(i===4?'现在':(60-i*15)+' 秒前',left+(right-left)*i/4,h-3);
  }
  if(!samples.length){
    ctx.textAlign='center';ctx.fillText(last?'等待下一次采样':'暂无运行数据',(left+right)/2,(top+bottom)/2-10);return;
  }
  for(const key of ['inbound','outbound']){
    ctx.lineWidth=2;ctx.strokeStyle=color(key);ctx.beginPath();
    const x=t=>right-(right-left)*(last.at-t)/60000;
    let prior;
    for(const sample of samples){
      const y=bottom-(bottom-top)*sample[key]/limit;
      if(!prior||sample.at-prior>8500)ctx.moveTo(Math.max(left,x(sample.from)),y);
      ctx.lineTo(x(sample.at),y);prior=sample.at;
    }
    ctx.stroke();
  }
}
const theme=byId('theme'),systemDark=matchMedia('(prefers-color-scheme: dark)');
function applyTheme(){
  document.documentElement.dataset.theme=theme.value==='system'?(systemDark.matches?'dark':'light'):theme.value;
  draw();
}
try{
  const saved=localStorage.getItem('admin-theme');
  if(saved==='light'||saved==='dark')theme.value=saved;
}catch{} // Local preferences can be disabled by the browser.
theme.onchange=()=>{
  applyTheme();
  try{
    if(theme.value==='system')localStorage.removeItem('admin-theme');
    else localStorage.setItem('admin-theme',theme.value);
  }catch{} // Keep the selection for this page even without storage.
};
systemDark.addEventListener('change',()=>{if(theme.value==='system')applyTheme();});
applyTheme();
new ResizeObserver(draw).observe(chart);
function sample(r){
  if(!r||!last||last.startedAt!==r.startedAt||r.at-last.at>12000){samples=[];last=r;}
  if(r&&r.at-last.at>700){
    const p={from:last.at,at:r.at};
    for(const key of ['inbound','outbound'])p[key]=Math.max(0,(r[key]-last[key])*1000/(r.at-last.at));
    samples=samples.filter(s=>s.at>=r.at-60000);samples.push(p);last=r;
  }
  for(const key of ['inbound','outbound'])set(key,samples.length?size(samples.at(-1)[key])+'/s':'—');
  draw();
}
const remoteConsole=location.protocol==='https:';
let initialKey=location.hash.slice(1);
let key=remoteConsole?'':initialKey||sessionStorage.getItem('admin-key')||'';
byId('local-login').hidden=remoteConsole;
byId('remote-login').hidden=!remoteConsole;
byId('key').disabled=remoteConsole;
for(const el of byId('remote-login').querySelectorAll('input'))el.disabled=!remoteConsole;
if(location.hash)history.replaceState(null,'','/');
let snapshot=null,base=null,dirty=false,busy=false,loading=false;
function showLogs(){
  const logs=snapshot?.logs||[],query=byId('log-search').value.toLowerCase();
  const render=(id,lines)=>{
    const list=byId(id);list.replaceChildren();
    for(const line of lines){
      const row=document.createElement('div'),stamp=document.createElement('time'),msg=document.createElement('span');
      const parts=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d) (.*)$/.exec(line);
      stamp.textContent=parts?parts[1].replace('T',' '):'';
      msg.textContent=parts?parts[2]:line;
      row.className='log';row.append(stamp,msg);list.append(row);
    }
    if(!lines.length)list.textContent=logs.length?'未找到匹配的日志。':'暂无可读取的日志。';
  };
  render('recent',logs.slice(0,3));render('log-list',logs.filter(line=>line.toLowerCase().includes(query)));
}
byId('log-search').oninput=showLogs;
function buttons(){
  management.buttons();
  maintenance.buttons();
  const state=snapshot?.state,locked=busy||snapshot?.busy||!['running','stopped'].includes(state);
  for(const b of controls){
    b.hidden=b.dataset.control==='Start'?state!=='stopped':state==='stopped';
    const r=snapshot?.runtime;
    const wait=remoteConsole&&b.dataset.control!=='Start'&&(!r||!!(r.clients||r.queued||r.uploads));
    b.disabled=locked||!!snapshot?.maintenance?.interrupted||wait;
    b.title=wait?'确认运行状态并等待所有用户退出、上传和写入结束后再操作。':'';
  }
  byId('apply').disabled=locked||!!snapshot?.maintenance?.interrupted||!base||!dirty;
  byId('reset').disabled=busy;byId('refresh').disabled=busy||loading;
  byId('logout').disabled=busy;
  for(const el of config.elements)if(el.name)el.disabled=busy||!base||(['domain','standardPorts'].includes(el.name)&&!field('enabled').checked)||
    (el.name==='httpAddress'&&(field('host').value!=='0.0.0.0'||(!snapshot?.adapters?.length&&!base?.httpAddress)));
}
function populate(settings){
  dirty=false;base=settings||null;
  const ip=field('httpAddress'),choices=snapshot?.adapters||[];
  ip.replaceChildren(new Option('关闭',''),...choices.map(a=>new Option(a.label+' · '+a.address,a.address)));
  if(settings?.httpAddress&&!choices.some(o=>o.address===settings.httpAddress))
    ip.add(new Option(settings.httpAddress+' · 网卡当前不可用',settings.httpAddress));
  if(settings)for(const el of config.elements)if(el.name){
    if(el.type==='checkbox')el.checked=settings[el.name]??el.defaultChecked;else el.value=settings[el.name]??'';
  }
  buttons();
}
// The monitor itself connects via loopback. Only share an actual service
// endpoint, using the bound HTTPS port unless the 443 alias really started.
function serviceEndpoints({settings,runtime,adapters=[],httpsAdapters=adapters}){
  const host=(runtime?.listenHost??settings?.host??'').replace(/^::ffff:/i,'');
  const port=runtime?.listenPort??settings?.port;
  const localOnly=host==='::1'||host==='localhost'||host.startsWith('127.');
  const candidates=httpsAdapters.filter(o=>['0.0.0.0','::',o.address].includes(host));
  if(runtime?.listenHost&&!localOnly&&!candidates.length&&/^\d+\.\d+\.\d+\.\d+$/.test(host)&&
    !/^(0\.|169\.254\.)/.test(host))candidates.push({address:host,label:'服务监听地址'});
  const parse=value=>{try{return new URL(value);}catch{return null;}};
  const direct=parse(runtime?.lanHttp?.url);
  const configured=parse(runtime?.publicUrl||(!runtime&&settings?.enabled&&settings.domain?'https://'+settings.domain+':'+port:null));
  const origin=configured?.protocol==='https:'&&!['localhost','[::1]','0.0.0.0','[::]'].includes(configured.hostname)&&
      !configured.hostname.startsWith('127.')?configured.origin:null;
  const https=(address,p=runtime?.lanPorts?.https?443:port)=>new URL('https://'+address+':'+p).origin;
  return {localOnly,candidates,port,https,origin,direct};
}
function wpsOrigins(data){
  if(!data.settings&&!data.runtime)return [];
  const {localOnly,candidates,port,https,origin}=serviceEndpoints(data);
  if(localOnly)return [https('localhost',port)];
  const urls=candidates.map(o=>https(o.address,port));
  if(data.runtime?.lanPorts?.https)urls.push(...candidates.map(o=>https(o.address)));
  if(origin)urls.push(origin);
  if(data.runtime?.duckdns?.url)urls.unshift(data.runtime.duckdns.url);
  return [...new Set(urls)];
}
function localDuckName(runtime){
  if(!runtime?.duckdns||!runtime.publicUrl)return '';
  try{
    const name=new URL(runtime.publicUrl).hostname;
    return /^[a-z0-9-]+\.duckdns\.org$/.test(name)?name:'';
  }catch{return '';}
}
function showAddresses(data){
  const {settings,runtime,adapters=[]}=data;
  const picker=byId('address-choice'), urls=new Map(),other=new Set();
  const {localOnly,candidates,port,https,origin,direct}=serviceEndpoints(data);
  if(runtime&&settings&&!localOnly){
    if(runtime.duckdns?.url)urls.set(runtime.duckdns.url,'可信 HTTPS');
    if(direct?.protocol==='http:'&&adapters.some(a=>a.address===direct.hostname)&&candidates.some(a=>a.address===direct.hostname))
      urls.set(direct.origin,'同子网 HTTP（未加密）');
    if(origin&&!urls.has(origin)){
      const local=localDuckName(runtime);
      urls.set(origin,!local?'服务地址':runtime.duckdns.domain===local&&runtime.duckdns.expires?'待核验 HTTPS':'本地证书');
    }
    for(const {address,label} of candidates){
      const url=https(address);
      if(!adapters.some(a=>a.address===address))other.add(url);
      if(!urls.has(url))urls.set(url,label+(other.has(url)?'（仅 HTTPS 候选）':''));
    }
  }
  const signature=JSON.stringify([...urls]);
  if(picker.dataset.options!==signature){
    const previous=picker.dataset.selected;
    picker.dataset.options=signature;
    picker.replaceChildren(...[...urls].map(([url,label])=>new Option(label+' · '+url,url)));
    if(urls.has(previous))picker.value=previous;else delete picker.dataset.selected;
  }
  picker.hidden=urls.size<2;
  const url=picker.value;
  set('address-kind',urls.get(url)==='待核验 HTTPS'?'待核验 HTTPS，请在局域网接入中查看检测结果':urls.get(url)==='本地证书'?'此域名仍使用本地证书，未信任的设备会报警':url?.startsWith('http://')?'同子网访问地址（未加密）':other.has(url)?'HTTPS 候选地址（请验证可达性）':'局域网访问地址');
  set('url',url||(!runtime?'服务运行状态未确认':localOnly?'仅允许本机访问':'未找到可用的局域网网卡'));
  byId('copy').disabled=!url;
  byId('visit').hidden=!runtime||!settings||(remoteConsole&&location.hostname!=='127.0.0.1'&&(!url||localOnly));
  if(!byId('visit').hidden)byId('visit').href=localAccessUrl({...settings,port},url||https('127.0.0.1'));
}
byId('address-choice').onchange=function(){this.dataset.selected=this.value;showAddresses(snapshot);};
let duckConfig=null,duckSending=false,duckProbe=null;
const reopenConsole=remoteConsole?
  '请在服务器上关闭远程管理窗口，重新双击安装目录中的 remote-admin.cmd，然后刷新此页并登录。':
  '请关闭服务器上的本机管理标签页，等待 10 秒，再从安装目录运行 manage-server.ps1。';
const missingDuckRoute='当前管理进程没有 DuckDNS 接口。'+reopenConsole+'无需重启工作空间。';
function duckSupported(data){
  return data?.maintenance?.duckdns===true||duckProbe?.supported===true;
}
// An old console can read new HTML and runtime status after an in-place
// upgrade. Verify the forwarding route before even enabling the secret field.
async function probeDuck(){
  if(!key||!snapshot?.runtime?.duckdns||snapshot.maintenance?.duckdns||duckProbe?.pending)return;
  const current=key,probe=duckProbe={pending:true};
  renderDuck(snapshot);
  try{
    const response=await fetch('/duckdns',{method:'POST',headers:{Authorization:'Bearer '+current,'Content-Type':'application/json'},
      redirect:'error',body:JSON.stringify({action:'status'}),signal:AbortSignal.timeout(12000)});
    if(current!==key||probe!==duckProbe)return;
    if(response.status===401)return logout('登录已过期，请重新登录。');
    if(response.status===404){probe.error=missingDuckRoute;return;}
    if(response.status===409){probe.error='管理工具正在执行其他操作，请稍后重试。';return;}
    if(!response.ok||(await response.json()).supported!==true)throw Error();
    probe.supported=true;
  }catch{probe.error='未能确认 DuckDNS 接口，请检查服务状态后重试。';}
  finally{
    probe.pending=false;
    if(current===key&&probe===duckProbe)renderDuck(snapshot);
  }
}
function renderDuck(data){
  const state=data.runtime?.duckdns,edit=byId('duck-edit'),name=byId('duck-name'),token=byId('duck-token');
  const ready=!!state?.url,configured=!!state?.configured;
  const supported=duckSupported(data);
  const locked=!state||!supported||duckSending||state.busy||data.maintenance?.interrupted;
  byId('duck-retry').hidden=!state||supported||!duckProbe?.error;
  token.disabled=!!locked;
  byId('duck-agree').disabled=!!locked;
  if(!supported)token.value='';
  const addresses=data.adapters?.filter(o=>['0.0.0.0','::',o.address].includes(data.runtime?.listenHost??data.settings?.host))||[];
  const selector=byId('duck-address');
  const localName=localDuckName(data.runtime);
  const signature=JSON.stringify([addresses,state?.domain,state?.address,localName]);
  if(duckConfig!==signature){
    duckConfig=signature;
    selector.replaceChildren(...addresses.map(o=>new Option(o.label+' · '+o.address,o.address)));
    if(state?.address&&!addresses.some(o=>o.address===state.address))selector.add(new Option(state.address+' · 网卡不可用',state.address));
    if(state?.address)selector.value=state.address;
    else if(addresses.length!==1)selector.add(new Option(addresses.length?'请选择服务器网卡':'请先允许局域网访问','',true,true),0);
    name.value=state?.domain||localName;
    token.value='';byId('duck-agree').checked=false;
    edit.open=!configured;
  }
  name.readOnly=configured;
  selector.disabled=locked||configured;
  token.required=!configured;
  token.placeholder=configured?'已保存，留空沿用':'从 DuckDNS 账户复制';
  for(const id of ['duck-check','duck-disable']){
    byId(id).hidden=!configured;
    byId(id).disabled=locked;
  }
  byId('duck-apply').disabled=locked||!addresses.length;
  byId('duck-check').textContent=state?.pendingCertificate?'重新验证证书':configured&&!state.expires?'重试申请证书':'重新检测';
  byId('duck-apply').textContent=configured?'重新应用并检查证书':'更新解析并申请证书';
  const date=ms=>new Date(ms).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const fallback=!state?'请启动新版工作空间服务并重开管理工具。':configured?
    (ready?'服务器已核验解析与 443 证书，请在其他设备上试开链接。':'等待检测。'):localName?
    '该域名当前使用本地证书。请在下方申请公开证书，通过 443 验证后再分享给同事。':'填写已注册的域名并申请公开证书，同事无需安装本地证书。';
  set('duck-status',(configured?state.domain+' → '+state.address+' · ':'')+(state?.stage||state?.message||fallback)+
    (state?.message&&state.nextCheck?' 下次检查 '+date(state.nextCheck):''));
  if(state&&!supported)set('duck-status',duckProbe?.error||'正在检查管理工具的 DuckDNS 接口…');
  byId('duck-status').classList.toggle('failure',!!state?.message||!!duckProbe?.error&&!supported);
  byId('duck-entry').hidden=byId('duck-wps').hidden=!ready;
  byId('duck-cert').hidden=!state?.expires;
  if(state?.expires)set('duck-cert',(state.issuer?'签发者 '+state.issuer+' · ':'')+'证书到期 '+date(state.expires)+' · 自动续签起始 '+date(state.renewAt)+'（北京时间）');
  set('duck-url',state?.url||'');
  byId('duck-url').href=state?.url||'';
  set('duck-callback',ready?state.url+'/api/auth/wps/callback':'');
}
async function changeDuck(action){
  if(duckSending||!key||!duckSupported(snapshot)||!snapshot?.runtime?.duckdns||byId('duck-token').disabled)return;
  const current=key,token=byId('duck-token');
  const input=action==='apply'?{action,domain:byId('duck-name').value,address:byId('duck-address').value,
    token:token.value.trim(),agree:byId('duck-agree').checked}:{action};
  if(action==='disable'&&!confirm('将停止域名证书服务，清除本机保存的 Token 和私钥。DuckDNS 记录不会删除。请确保能通过原地址进入管理页。'))return;
  set('duck-error','');duckSending=true;token.value='';renderDuck(snapshot);
  try{
    const res=await fetch('/duckdns',{method:'POST',headers:{Authorization:'Bearer '+current,'Content-Type':'application/json'},
      body:JSON.stringify(input),redirect:'error',signal:AbortSignal.timeout(30000)});
    const state=await res.json();
    if(current!==key)return;
    if(res.status===401)return logout(state.error);
    if(res.status===404)throw Error(missingDuckRoute);
    if(!res.ok)throw Error(state.error||'请重新打开新版管理工具。');
    byId('duck-agree').checked=false;
    if(snapshot.runtime)snapshot.runtime.duckdns=state;
  }catch(e){if(current===key)set('duck-error',e.message);}
  finally{if(current===key){duckSending=false;renderDuck(snapshot);void refresh();}}
}
byId('duck-retry').onclick=probeDuck;
byId('duck-copy').onclick=()=>copyAddress('duck-url');
byId('duck-form').onsubmit=e=>{e.preventDefault();void changeDuck('apply');};
byId('duck-check').onclick=()=>changeDuck('check');
byId('duck-disable').onclick=()=>changeDuck('disable');
function render(data){
  snapshot=data;
  byId('shell').hidden=false;byId('login').hidden=true;
  const {state,settings:s,runtime:r}=data;
  set('updated','更新于 '+time(Date.now()));set('state',labels[state]||labels.unknown);
  byId('state').classList.toggle('live',!!r);
  const elapsed=r?Math.max(0,Math.floor((r.at-r.startedAt)/1000)):0;
  set('details',r?`v${r.version} · 已运行 ${Math.floor(elapsed/3600)} 小时 ${Math.floor(elapsed/60)%60} 分 ${elapsed%60} 秒`:
      state==='missing'?'请先运行 start.bat 安装服务。':state==='running'?'尚未取得运行数据，请检查日志和证书。':'Windows 系统服务');
  set('clients',r?.clients);set('connections',r?`上限 ${r.maxClients} · TCP 连接 ${r.connections}`:'');
  set('projects',r?.projects);set('listed',r?'公开工程 '+r.listed:'');
  set('uploads',r?.uploads);set('queued',r?'排队中的操作 '+r.queued:'');
  set('memory',size(r?.rss));set('pid',r?'进程 ID '+r.pid:'');
  set('host',s?(r?.listenHost??s.host)+':'+(r?.listenPort??s.port):null);set('room-cap',r?.maxRoomClients??s?.projectClients);
  set('directory',data.dataDir);set('storage-path',data.dataDir);
  const direct=r?.lanHttp?.url;
  showAddresses(data);
  byId('lan-ip-row').hidden=!direct;
  if(direct){set('lan-ip-url',direct);byId('lan-ip-url').href=direct;}
  const hint=!s?.httpAddress?'已关闭。可在服务配置中选择网卡，允许同一子网的设备直接访问。':
    !r?'等待服务启动后确认地址。':!direct?'尚未监听。请检查服务版本、所选网卡和端口占用。':
    (r.lanHttp.standardError?'80 端口不可用，请保留链接中的备用端口。':'')+'请分享完整的 http:// 链接。无需安装客户端，传输未加密。';
  set('lan-ip-status',hint);
  byId('monitor-warning').hidden=!r||!!r.activity;
  if(!r?.duckdns||snapshot.maintenance?.duckdns)duckProbe=null;
  renderDuck(data);
  if(!byId('lan').hidden&&!duckProbe)void probeDuck();
  maintenance.render(data);
  if(!dirty)populate(s);
  buttons();sample(r);showLogs();management.render();
}
function logout(message=''){
  management.reset();maintenance.reset();
  byId('duck-form').reset();duckConfig=null;duckSending=false;duckProbe=null;set('duck-error','');
  lanPlan=null;lanRevision++;
  key='';if(!remoteConsole)sessionStorage.removeItem('admin-key');byId('shell').hidden=true;byId('login').hidden=false;
  snapshot=null;base=null;dirty=false;samples=[];last=null;set('login-error',message);notice('');
  byId('config').reset();
  document.querySelector('[data-tab=overview]').click();
  byId('login-form').reset();
  (remoteConsole?byId('login-form').elements.username:byId('key')).focus();
}
async function request(payload,poll=false){
  const current=key,headers={Authorization:'Bearer '+current};
  if(poll)headers['X-Admin-Poll']='1';
  if(payload)headers['Content-Type']='application/json';
  const res=await fetch(payload?'/control':'/status',{headers,method:payload?'POST':'GET',
    body:payload?JSON.stringify(payload):undefined,signal:payload?undefined:AbortSignal.timeout(9000)});
  const data=await res.json();
  if(current!==key)throw Error('管理会话已结束。');
  if(res.status===401)logout(data.error);
  if(!res.ok)throw Error(data.error||'无法读取服务状态。');
  return data;
}
async function refresh(reset=false,poll=false){
  if(!key||loading||busy)return;
  const current=key,ticket=maintenance.pending;
  loading=true;buttons();
  try{
    const data=await request(null,poll);
    if(key!==current||busy)return;
    if(reset){dirty=false;notice('');}
    if(!remoteConsole)sessionStorage.setItem('admin-key',key);
    byId('login-form').reset();render(data);
    maintenance.check(ticket);
  }catch(e){
    if(key!==current)return;
    if(!snapshot)logout(e.message);
    else {
      const waiting=ticket&&ticket===maintenance.pending;
      if(waiting)maintenance.cancelWaiting();
      set('updated','刷新失败');
      notice((waiting?'已取消等待，尚未上传更新包。':'')+'未能刷新，仍显示上次数据。'+e.message,true);
    }
  }finally{loading=false;buttons();}
}
byId('login-form').onsubmit=e=>{
  e.preventDefault();
  if(remoteConsole)return maintenance.authenticate();
  key=byId('key').value.trim();refresh();
};
byId('logout').onclick=()=>{
  if(remoteConsole)void maintenance.signOut();
  else logout();
};
byId('refresh').onclick=()=>refresh();
byId('reset').onclick=()=>refresh(true);
async function copyAddress(id){
  try{await navigator.clipboard.writeText(byId(id).textContent);notice('已复制访问地址。');}
  catch{notice('无法访问剪贴板，请选中地址复制。',true);}
}
byId('copy').onclick=()=>copyAddress('url');
byId('copy-ip').onclick=()=>copyAddress('lan-ip-url');
byId('copy-mcp').onclick=()=>copyAddress('lan-mcp-url');
for(const b of document.querySelectorAll('[data-tab],[data-go]'))b.onclick=()=>{
  const id=b.dataset.tab||b.dataset.go;
  if(byId('notice').classList.contains('error')===false&&!busy)notice('');
  for(const view of document.querySelectorAll('.view'))view.hidden=view.id!==id;
  for(const tab of document.querySelectorAll('[data-tab]')){
    if(tab.dataset.tab===id){tab.setAttribute('aria-current','page');set('title',tab.innerText);}
    else tab.removeAttribute('aria-current');
  }
  window.scrollTo(0,0);draw();
  if(id==='lan'){void refreshLan();if(!duckSupported(snapshot))void probeDuck();}
  management.show(id);
};
let lanPlan=null,lanRevision=0;
function localAccessUrl(settings,url){
  if(remoteConsole&&location.hostname!=='127.0.0.1')return url;
  return lanPlan?.url===url&&!lanPlan.matches?'https://127.0.0.1'+(new URL(url).port?':'+settings.port:''):url;
}
function selectAddress(){
  const item=lanPlan?.options.find(i=>i.address===byId('lan-address').value);
  byId('lan-selected').hidden=!item;
  set('lan-mcp-url',item?item.url+'/#sha256='+lanPlan.fingerprint:'');
  byId('lan-download').disabled=!item;
  set('lan-message','');
  const records=lanPlan?.dnsAddresses;
  const dnsOk=!!records?.length&&records.every(ip=>item?ip===item.address:lanPlan.options.some(o=>o.address===ip));
  const local=lanPlan.matches?'本机解析到 '+lanPlan.addresses.join('、')+'。':'本机解析异常。';
  const dns=records==null?'未能核实内网 DNS。':!records.length?'DNS 未返回 A 记录，本机 hosts 只在本机生效。':
    'DNS 返回 '+records.join('、')+'。'+(dnsOk?'':'请核实是否指向所选网卡。');
  set('lan-result',(lanPlan.domain?local+dns:'使用内网 IP 接入 MCP。')+(lanPlan.warning||''));
  byId('lan-result').classList.toggle('warn',!!lanPlan.domain&&(!lanPlan.matches||!dnsOk)||!!lanPlan.warning);
  if(!item)return;
  set('lan-direct',item.url);byId('lan-direct').href=item.url;
  set('lan-record',lanPlan.domain?lanPlan.domain+'  →  '+item.address:'');
}
async function refreshLan(){
  const revision=++lanRevision;
  lanPlan=null;byId('lan-refresh').disabled=true;
  byId('lan-endpoints').hidden=true;byId('lan-enroll').hidden=true;
  set('lan-result','正在检测已生效的配置与本机域名解析…');
  try{
    const res=await fetch('/lan',{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)});
    const plan=await res.json();
    if(revision!==lanRevision)return;
    if(res.status===401)return logout(plan.error);
    if(!res.ok)throw Error(res.status===404?'管理进程需要更新。可先运行 repair-lan.cmd，或注销并重新打开管理页。':plan.error);
    lanPlan=plan;
    for(const element of document.querySelectorAll('[data-domain-only]'))element.hidden=!plan.domain;
    set('lan-url',plan.url);set('lan-pin',plan.fingerprint);
    const choose=byId('lan-address');
    choose.replaceChildren(...plan.options.map(o=>new Option(o.label+' · '+o.address,o.address)));
    if(plan.options.length>1){
      choose.prepend(new Option('请选择其他电脑可访问的网卡',''));choose.value='';
    }
    byId('lan-endpoints').hidden=false;byId('lan-enroll').hidden=false;selectAddress();
    showAddresses(snapshot);
  }catch(e){if(revision===lanRevision)set('lan-result',e.message);}
  finally{if(revision===lanRevision)byId('lan-refresh').disabled=false;}
}
byId('lan-address').onchange=selectAddress;
byId('lan-refresh').onclick=refreshLan;
byId('lan-download').onclick=async()=>{
  if(!lanPlan||!byId('lan-address').value)return;
  const address=byId('lan-address').value,{url,fingerprint}=lanPlan,revision=lanRevision;
  byId('lan-download').disabled=byId('lan-address').disabled=true;
  set('lan-message','正在通过所选网卡核实 HTTPS 地址和证书…');
  try{
    const res=await fetch('/lan-kit',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({address,url,fingerprint}),signal:AbortSignal.timeout(20000)});
    if(revision!==lanRevision)return;
    if(res.status===401)return logout((await res.json()).error);
    if(!res.ok)throw Error((await res.json()).error);
    const blob=await res.blob();
    if(revision!==lanRevision)return;
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);
    link.download='Luojian-LAN-'+address+'.zip';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    set('lan-message','验证通过。已请求浏览器下载接入包。');
  }catch(e){if(revision===lanRevision)set('lan-message',e.message);}
  finally{byId('lan-address').disabled=false;byId('lan-download').disabled=!byId('lan-address').value;}
};
async function operate(action,settings){
  if(busy||snapshot?.busy)return;
  const isConfig=action==='configure',running=snapshot.state==='running';
  const move=isConfig&&settings.dataDir.toLowerCase()!==base.dataDir.toLowerCase();
  const title=({Start:'启动服务',Stop:'停止服务',Restart:'重启服务',configure:running?'保存并重启服务':'保存服务配置'})[action];
  const dialog=byId('confirm');
  set('confirm-title',title);set('continue',title);
  const impact=running?(snapshot.runtime?`当前有 ${snapshot.runtime.clients} 条在线协作连接。`:'当前连接数未知。')+
    (action==='Stop'?'停止后，用户将暂时无法访问工程。':'服务重启会断开现有连接。'):'';
  set('impact',impact+(move?`将复制数据到 ${settings.dataDir}，逐个校验后切换，保留原目录。切换期间请勿修改文件。新目录对应独立工作空间，浏览器可能需要重新加入，原有本地记录仍保留在原工作空间。`:'')+(remoteConsole?'':'继续后请确认 Windows 管理员提示。'));
  if(isConfig&&settings.httpAddress){
    byId('impact').textContent+=' 将在 '+settings.httpAddress+' 启用未加密的 HTTP，密码和内容可能被截取。仅限可信的专用或域网络，允许本地子网访问本程序的 TCP 80，若被占用则使用 3212。';
  }
  dialog.returnValue='';dialog.showModal();
  await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
  if(dialog.returnValue!=='ok'||!key)return;
  busy=true;buttons();notice(move?'正在等待确认或复制并校验数据，请勿重复操作。':'正在等待确认或执行服务操作。');
  try{
    const data=await request({action,settings});
    if(isConfig)dirty=false;
    render(data);notice(title+'已完成。');
  }catch(e){notice(e.message,true);}
  finally{busy=false;buttons();}
}
for(const b of controls)b.onclick=()=>operate(b.dataset.control);
config.oninput=()=>{dirty=true;buttons();};
config.onsubmit=e=>{
  e.preventDefault();if(!base||!dirty)return;
  const values={...base};
  for(const el of config.elements)if(el.name)values[el.name]=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value.trim();
  values.dataDir=values.dataDir.replaceAll('/','\\').replace(/\\+$/,'');
  if(values.host==='127.0.0.1')values.httpAddress='';
  if(values.httpAddress&&values.httpAddress!==base.httpAddress&&snapshot.state!=='running')return notice('请先启动服务，再启用 IP 直连。',true);
  if(values.projectClients>values.maxClients)return notice('单工程连接上限不能超过全站上限。',true);
  if(JSON.stringify(base)===JSON.stringify(values)){populate(base);notice('配置没有变化。');return;}
  operate('configure',values);
};
const management=typeof createManagement==='function'?createManagement():null;
const maintenance=typeof createMaintenance==='function'?createMaintenance(buttons):null;
if(!management||!maintenance){
  byId('login').hidden=false;
  for(const el of byId('login-form').elements)el.disabled=true;
  set('login-error','管理组件未加载。请关闭旧管理页，从新版部署目录重新运行 manage-server.ps1，并检查解压是否完整。');
}else{
  if(remoteConsole&&initialKey)void maintenance.authenticate(initialKey);
  else if(key)refresh();else logout();
  initialKey='';
  setInterval(()=>{if(!document.hidden||maintenance.pending)refresh(false,true);},4000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(false,true);});
}
