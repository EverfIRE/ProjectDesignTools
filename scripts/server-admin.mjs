#!/usr/bin/env node
// Independent local-only controller. Never starts an application data store.
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import {mkdir,open,readFile,writeFile,readdir,lstat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {duckName} from '../server/duckdns-provider.js';
import {verifyListener,tlsReason} from '../server/duckdns-tls.js';
import {accessSettings,isLanIPv4} from '../server/lan-domain.js';
import {policyCommand,policyMessage} from './lan-policy.mjs';
import {diagnoseLan,deploymentKit,serviceAdapters} from './lan-access.mjs';
import {checkAccountInput} from './maintenance-accounts.mjs';
import {invokePowerShell,WpsAdminError,validateWpsSettings,validateDirectoryCheck,readWpsSettings,saveWpsSettings} from './wps-admin.mjs';

import {APP_VERSION} from '../public/core/app-version.js';
import {readAdminAsset} from './admin-assets.mjs';
import {createUpdater,maxUpload,verifyControllerRelease} from './app-update.mjs';
import {runController} from './controller-host.mjs';
import {installedVersion} from '../server/release-status.js';

const run=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
const serviceDir=path.join(process.env.ProgramFiles||'C:\\Program Files','LuojianWorkspaceService');
const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const readOptional=file=>readFile(file).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
const parse=bytes=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
const adminAssets=new Map([['/',['index.html','text/html']],['/admin.css',['admin.css','text/css']],['/admin.js',['admin.js','text/javascript']]]);
for(const file of ['management.js','maintenance.js','wps-access-picker.js','wps-access-picker.css']){
  adminAssets.set('/'+file,[file,file.endsWith('.css')?'text/css':'text/javascript']);
}
const json=(res,status,data)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
};
export function redactLog(line){
  // A truncated first line can begin halfway through a secret. Discard it in logTail.
  return line.replace(/\?[^\s]*/g,'?[已隐藏]')
    .replace(/(?:authorization|\bbearer\b|cookie|password|app[_-]?secret|secret|token|access[._-]?key|monitor[._-]?key|密钥|密码|\b(?:code|state|key|grant|verifier|identityKey|sessionid)["']?\s*[:=]).*/i,'[凭据已隐藏]')
    .replace(/(?:^|[^\w-])[\w-]{43}(?=$|[^\w-])/g,' [已隐藏]')
    .replace(/\b(?:mg_)?[a-f\d]{32,}\b/gi,'[已隐藏]');
}
async function logTail(){
  let file;
  try {
    file=await open(path.join(serviceDir,'logs','service.log'),'r');
    const {size}=await file.stat(), tail=Buffer.alloc(Math.min(size,32768));
    await file.read(tail,0,tail.length,size-tail.length);
    return tail.toString('utf8').split(/\r?\n/).slice(size>tail.length?1:0).filter(Boolean).slice(-48).reverse().map(redactLog);
  } catch {return [];} finally {await file?.close();}
}
const projectRoute=/^\/wps-projects(?:\/[A-Za-z_][A-Za-z0-9_-]{0,63}(\/directory\?[a-zA-Z0-9_=&-]{1,256})?)?$/;
const noMonitor='无法读取本机管理信息。请用启动服务的 Windows 账号打开管理页，升级后先停止再启动服务。';
async function localService(settings,route,{diagnostic=false,body,controller}={}) {
  const monitoring=route==='/api/local-runtime';
  const ca=await readFile(path.join(settings.DataDir,'.tls','local-ca.crt'));
  const secret=diagnostic?'':(await readFile(path.join(serviceDir,'monitor.key'),'utf8').catch(()=>'')).trim();
  const headers={'X-Luojian-Local-Monitor':'1'};
  if(/^[a-f0-9]{64}$/.test(secret))headers['X-Luojian-Monitor-Key']=secret;
  else if(!monitoring)throw new WpsAdminError(noMonitor);
  if(monitoring&&controller&&headers['X-Luojian-Monitor-Key'])
    headers['X-Luojian-Controller']=JSON.stringify(controller);
  if(body)headers['Content-Type']='application/json';
  return new Promise((resolve,reject)=>{
    const method=!body?'GET':['/api/local-admin/server-projects/delete','/api/local-admin/recycle/restore','/api/local-admin/mcp-grants/revoke','/api/local-admin/wps/check-directory'].includes(route)?'POST':'PUT';
    const req=https.request({hostname:'127.0.0.1',port:settings.Port,path:route,method,
      ca,agent:false,headers,signal:AbortSignal.timeout(monitoring?2400:25000)
    },res=>{
      const chunks=[];
      let bytes=0;
      res.on('data',chunk=>{
        if((bytes+=chunk.length)>2*1024*1024)res.destroy(Error('Invalid response'));
        else chunks.push(chunk);
      });
      res.on('error',reject);
      res.on('end',()=>{try{
        const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(res.statusCode!==200){
          const message=res.statusCode===404&&data.code==='NOT_FOUND'?noMonitor:data.error||'无法读取项目权限。';
          if(res.statusCode===401&&data.code==='MCP_LOGIN_REQUIRED')throw Object.assign(new WpsAdminError('该授权已失效，请刷新授权列表。'),{status:409,code:data.code});
          throw Object.assign(new WpsAdminError(message),{status:res.statusCode,code:data.code});
        }
        if(monitoring&&(!data.version||!data.startedAt))throw Error('Offline');
        if(diagnostic){delete data.activity;delete data.wps;}
        resolve(data);
      }catch(error){reject(error);}});
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  });
}
async function projectAccess(route,body){
  const current=parse(await readFile(path.join(serviceDir,'service.json')));
  if(path.resolve(current.Root).toLowerCase()!==path.resolve(root).toLowerCase())throw new WpsAdminError('请从安装目录打开管理页面。');
  return localService(current,'/api/local-admin'+route,{body});
}
async function diagnoseDirectory({appId,appSecret,companyId,rootDepartmentId}){
  // A new secret stays in the local controller. For a saved secret, only
  // forward the public identifiers over the authenticated loopback channel.
  if(appSecret){
    const {checkWpsDirectory}=await import('../server/wps-department-directory.js');
    return checkWpsDirectory({appId,appSecret,companyId,rootDepartmentId});
  }
  try{return await projectAccess('/wps/check-directory',{appId,companyId,rootDepartmentId});}
  catch(error){
    if(error instanceof WpsAdminError)throw error;
    throw new WpsAdminError('无法复用当前服务的应用密钥。请先启动服务，或输入应用密钥后再检测。');
  }
}

async function serviceState(){
  const {stdout}=await run(path.join(process.env.SystemRoot,'System32','sc.exe'),['query','LuojianWorkspace'],{windowsHide:true,timeout:5000});
  const state=/:\s*(\d+)\s+(?:STOPPED|START_PENDING|STOP_PENDING|RUNNING|CONTINUE_PENDING|PAUSE_PENDING|PAUSED)\b/.exec(stdout)?.[1];
  return ({1:'stopped',2:'starting',3:'stopping',4:'running'})[state]||'unknown';
}

export function readStatus(controller){return serviceStatus(serviceDir,false,controller);}

// A portable diagnostic can inspect the installed instance. The management
// API still insists on its own installation directory before allowing control.
export function readDiagnosticStatus(directory=serviceDir){return serviceStatus(directory,true);}

async function serviceStatus(directory,diagnostic,controller){
  const service=await readOptional(path.join(directory,'service.json'));
  if(!service) return {state:'missing',logs:[],runtime:null};
  const current=parse(service);
  if(!diagnostic && path.resolve(current.Root).toLowerCase()!==path.resolve(root).toLowerCase()) throw Error('服务使用另一个程序目录，请从安装目录打开管理页面。');
  const lan=await readOptional(path.join(current.Root,'lan.config.json')),name=lan?parse(lan):{};
  if(controller){
    const info=await updateInfo({dataDir:current.DataDir}).catch(()=>null);
    controller={...controller,interrupted:info?.interrupted,previous:info?.previous};
  }
  const [runtime,state,logs,addresses]=await Promise.all([localService(current,'/api/local-runtime',{diagnostic,controller}).catch(()=>null),serviceState().catch(()=>'unknown'),diagnostic?[]:logTail(),serviceAdapters()]);
  const settings={dataDir:current.DataDir,host:current.Host,port:current.Port,maxClients:current.MaxClients,projectClients:current.ProjectClients,
    ...accessSettings(current.WorkspaceEntry||name),standardPorts:name.standardPorts!==false,httpAddress:name.httpAddress||'',
    serviceHash:digest(service),lanHash:lan?digest(lan):''};
  // A saved alias may still be editable in the manager, but is not an active endpoint.
  if(diagnostic&&settings.accessMode!=='domain')delete settings.domain;
  return {runtime,state:runtime?'running':state,settings,dataDir:current.DataDir,logs,...addresses};
}
export function validateSettings(input,adminPort,previous) {
  if(!input || !['127.0.0.1','0.0.0.0'].includes(input.host))throw Error('请选择有效的监听范围。');
  const {port,host,maxClients,projectClients,serviceHash,lanHash}=input;
  if(input.enabled||!input.accessMode&&input.domain)throw Error('请刷新管理页面，选择内网 IP 或域名模式。');
  if(previous?.accessMode&&!input.accessMode)throw Error('管理页面版本过旧，请重新加载后再保存访问方式。');
  const access=input.accessMode?accessSettings(input):{};
  if(access.accessMode==='domain'&&host==='127.0.0.1')throw Error('使用域名时请允许局域网访问。');
  if(!Number.isInteger(port)||port<1||port>65535||[adminPort,3211,3213].includes(port))throw Error('端口须在 1–65535 内，不能与管理页重复。');
  if(!Number.isInteger(maxClients)||maxClients>10000||!Number.isInteger(projectClients)||projectClients<1||maxClients<projectClients)throw Error('单工程连接上限须在 1 到全站上限之间，全站最多 10000。');
  if(!/^[a-f0-9]{64}$/.test(serviceHash)||!(lanHash===''||/^[a-f0-9]{64}$/.test(lanHash)))throw Error('设置版本无效，请刷新。');
  const dataDir=String(input.dataDir||'').trim().replaceAll('/','\\').replace(/\\+$/,'');
  if(!/^[a-z]:\\[^\\]/i.test(dataDir)||dataDir.length>240||/[:*?"<>|\x00-\x1f]/.test(dataDir.slice(2))||
      /[. ](?:\\|$)|\\(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|\\|$)/i.test(dataDir))throw Error('请填写完整的本机磁盘目录，如 D:\\Luojian\\Data。');
  if(input.standardPorts!==undefined&&typeof input.standardPorts!=='boolean')throw Error('无端口访问设置无效。');
  const {httpAddress,standardPorts}=input;
  if(httpAddress!==undefined&&httpAddress!==''&&(!isLanIPv4(httpAddress)||host!=='0.0.0.0'))throw Error('请允许局域网访问，并选择服务器内网 IPv4。');
  return {dataDir,host,port,maxClients,projectClients,serviceHash,lanHash,...access,
    ...(standardPorts!==undefined?{standardPorts}:{}),...(httpAddress!==undefined?{httpAddress}:{})};
}
async function checkDestination(source,target) {
  if (source.toLowerCase()===target.toLowerCase())return;
  const dir=path.win32.resolve(target).toLowerCase()+'\\';
  for(const value of [root,source,process.env.SystemRoot,process.env.ProgramFiles,process.env.ProgramData].filter(Boolean)){
    const other=path.win32.resolve(value).toLowerCase()+'\\';
    if(dir.startsWith(other)||other.startsWith(dir))throw Error('请选择程序目录、系统目录及原数据目录之外的独立目录。');
  }
  try {
    const entry=await lstat(target);
    if(!entry.isDirectory()||entry.isSymbolicLink()||(await readdir(target)).length)throw Error('目标必须是空目录或新目录，不能覆盖已有文件。');
  }catch(error){if(error.code!=='ENOENT')throw error;}
}
async function changeHttpsSubnet({action,address,port,subnet}){
  if(action==='check'){
    const {stdout}=await run(powershell,['-NoProfile','-NonInteractive','-Command',policyCommand({address,port,subnet})],
      {windowsHide:true,timeout:30000}).catch(error=>({stdout:error.stdout||''}));
    return policyMessage(stdout);
  }
  try {
    await run(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
      path.join(root,'scripts','lan-subnet.ps1'),'-Action',action,'-Address',address,'-Port',String(port),'-Subnet',subnet],{windowsHide:true});
  } catch { throw Error('未能确认防火墙规则。请检查 Windows 管理员授权、专用或域网络、服务监听及公司组策略。'); }
}

export async function control(action,settings) {
  const options=action==='configure'?['configure-service.ps1','-Settings',Buffer.from(JSON.stringify(settings)).toString('base64')]:
    ['windows-service.ps1','-Action',action];
  const [file,...args]=options;
  try {
    await run(powershell,['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',path.join(root,'scripts',file),...args],{windowsHide:true});
  } catch {throw Error(settings?.httpAddress?'未确认 IP 直连配置。请核对管理员确认、专用或域网络、端口 80 和 3212、防火墙与服务日志。':'操作未完成。请检查 Windows 管理员确认、存储目录权限与剩余空间、端口和服务日志，再刷新核对。');}
}

export async function serveConsoleAsset(req,res){
  if(req.method!=='GET'||!adminAssets.has(req.url))return false;
  const [file,mime]=adminAssets.get(req.url);
  // Keep legacy URLs available to tabs opened before the update.
  const bytes=file.startsWith('wps-access-picker.')
    ?await readFile(new URL('../public/permissions/'+file,import.meta.url))
    :await readAdminAsset(file);
  res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});
  res.end(bytes);
  return true;
}

async function updateInfo(settings){
  if(!settings||!await readOptional(path.join(root,'UPDATE_PUBLIC_KEY')))return {unavailable:'请先安装带更新公钥的完整运行包。'};
  return createUpdater({root,dataDir:settings.dataDir}).info();
}

// Resolve the current data directory on every operation, including after a migration.
export function installedUpdates(status,serviceControl){
  async function updater(){
    const {settings}=await status();
    if(!settings)throw Error('请先运行 start.bat 安装服务。');
    return createUpdater({root,dataDir:settings.dataDir,status,control:serviceControl});
  }
  return {
    info:current=>updateInfo(current.settings),
    async install(bytes,options){return (await updater()).install(bytes,options);},
    async rollback(){return (await updater()).rollback();},
  };
}

// Only the two authenticated transports below and in remote-admin.mjs may call this router.
// It never accepts a path to forward, an arbitrary command, or a client-supplied monitor key.
export async function manageLocalAccounts(operation,input,invoke=invokePowerShell){
  checkAccountInput(operation,input);
  const answer=await invoke({action:'maintenance-accounts',operation,input}).catch(()=>null);
  if(answer?.error==='admin')throw Error('未获得 Windows 管理员授权，请在服务器确认后重试。');
  if(answer?.error==='account'&&typeof answer.message==='string')throw Error(answer.message);
  if(!Array.isArray(answer?.accounts)||!Array.isArray(answer?.managers))
    throw Error('未能确认维护账号，请在 Windows 服务安装目录运行新版管理工具并核对管理员权限。');
  return {accounts:answer.accounts,managers:answer.managers,...(operation!=='read'&&{result:input.name})};
}

export function createManagementHttpsCheck({verify=verifyListener,now=Date.now}={}){
  let cached;
  return async function check({runtime,adapters},port){
    const access=runtime?.access;
    const state=access?.publicCertificate?{...access,configured:true,domain:URL.parse(access.origin)?.hostname,
      url:access.ready?access.origin:''}:null;
    if(!state?.configured){cached=undefined;return;}
    const {domain,address,fingerprint,expires}=state;
    const result={domain,port,verified:false};
    if(!isLanIPv4(address)||!adapters?.some(item=>item.address===address)){
      cached=undefined;
      return {...result,message:'尚未确认域名对应的本机网卡，请检查局域网接入。'};
    }
    let validName=false;
    try{validName=duckName(domain)===domain;}catch{}
    if(!validName||!state.url||!(expires>now())||!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint)){
      cached=undefined;
      return {...result,message:'尚未取得工作空间已核验的域名和证书指纹，请先核对工作空间版本与 443 检测结果。'};
    }
    const key=[domain,address,port,fingerprint,runtime.startedAt].join('|');
    if(cached?.key===key&&cached.until>now())return cached.check;
    const entry=cached={key,until:now()+8000};
    entry.check=(async()=>{
      try{
        await verify({domain,address,fingerprint},port,undefined,2000);
        entry.until=Math.min(now()+30000,expires);
        return {...result,verified:true,url:'https://'+domain+':'+port+'/',message:'管理端口与工作空间的公开证书一致。'};
      }catch(e){
        const message=e.code==='ECONNREFUSED'?'未连接到远程管理端口。仅使用本机管理时无需开启远程管理。':
          '管理端口未通过证书核验，'+tlsReason(e)+'。';
        return {...result,message};
      }
    })();
    return entry.check;
  };
}

export function createConsoleApi({status=readStatus,checkManagementHttps=createManagementHttpsCheck(),apply=control,diagnose=diagnoseLan,createKit=deploymentKit,
    readWps=readWpsSettings,saveWps=saveWpsSettings,checkDirectory=diagnoseDirectory,projects=projectAccess,
    lock={busy:false},updater=installedUpdates(status,apply),restart,installed=installedVersion,
    localAccounts,subnetChange=changeHttpsSubnet,verifyController=verifyControllerRelease}={}){
  const adminEvents=[];
  function record(action,status,projectId,code){
    const level=status>=500?'error':status>=400||code==='WPS_DIRECTORY_CHECK_FAILED'?'warn':'info';
    adminEvents.unshift({action,at:Date.now(),level,status,projectId,source:'system',
      ...(typeof code==='string'&&/^[A-Z][A-Z0-9_]{1,63}$/.test(code)?{code}:{})});
    if(adminEvents.length>48)adminEvents.pop();
  }
  let operationInProgress=null;
  const inspect=remote=>status===readStatus
    ?readStatus({version:APP_VERSION,kind:remote?'remote':'local',operation:operationInProgress})
    :status();
  async function snapshot(extra,managementPort,completed=false){
    const current=await inspect(!!extra);
    const [maintenance,installedTag]=await Promise.all([
      updater.info(current).catch(()=>({unavailable:'无法读取更新记录，请检查服务器安装目录与权限。'})),
      installed()
    ]);
    const managementHttps=extra&&await checkManagementHttps(current,managementPort);
    return {...current,...(managementHttps&&{managementHttps}),...(!extra&&localAccounts&&{localAccountManagement:true}),logs:current.logs?.map(redactLog),adminEvents,busy:completed?false:lock.busy,
      maintenance:{...maintenance,forceUpdate:true,controllerVersion:APP_VERSION,installedVersion:installedTag,
        controllerReload:!!restart&&!maintenance.unavailable},...extra?.(current,maintenance,managementHttps)};
  }
  return async function handle(req,res,{origin,port,extra,valid=()=>true,audit=async()=>{},remote=false}){
    let operation,projectId;
    try{
      if(req.method==='GET'&&req.url==='/status')return json(res,200,await snapshot(extra,remote?port:3213));
      if(req.method==='GET'&&req.url==='/lan')return json(res,200,await diagnose(await status()));
      if(req.method==='GET'&&/^\/(?:server-projects|recycle)(?:\?offset=\d{1,9}&q=[a-zA-Z0-9%+*_.~-]{0,1300})?$/.test(req.url)){
        operation=req.url.startsWith('/server-projects')?'读取服务器工程':'读取服务器回收站';
        return json(res,200,await projects(req.url));
      }
      if(req.method==='GET'&&req.url==='/mcp-grants'){
        operation='读取 MCP 授权';
        return json(res,200,await projects(req.url));
      }
      const scope=projectRoute.exec(req.url);
      if(scope)projectId=req.url.split('/')[2];
      if(req.method==='GET'&&scope){
        operation=scope[1]?'查询 WPS 通讯录':'读取项目权限';
        return json(res,200,await projects(req.url));
      }
      const writeProject=scope&&!scope[1]&&req.url!=='/wps-projects';
      const account=!remote&&localAccounts&&['/accounts/read','/account','/remove'].includes(req.url);
      const upload=req.url==='/update',rollback=req.url==='/rollback',reload=req.url==='/controller/reload';
      const subnetRequest=!remote&&req.url==='/lan-subnet';
      if(req.method!=='POST'||!account&&!subnetRequest&&!writeProject&&!upload&&!rollback&&!reload&&!['/control','/lan-kit','/wps','/wps/read','/wps/check-directory','/mcp-grants/revoke','/recycle/restore','/server-projects/delete'].includes(req.url))return json(res,404,{error:'找不到此操作。'});
      if(req.headers.origin!==origin||req.headers['content-type']!==(upload?'application/octet-stream':'application/json'))return json(res,403,{error:'请求来源不匹配。'});
      if(lock.busy)return json(res,409,{error:'已有服务操作正在进行。'});
      const mode=req.headers['x-luojian-update-mode'];
      if(mode!==undefined&&(!upload||mode!=='force'))return json(res,400,{error:'不支持此更新模式。'});
      const force=upload&&mode==='force';
      const limit=upload?maxUpload:writeProject?512*1024:['/wps','/wps/check-directory'].includes(req.url)?32768:4096;
      const length=Number(req.headers['content-length']);
      if(length>limit||upload&&(!Number.isSafeInteger(length)||length<=0))return json(res,413,{error:'请求大小无效。'});
      lock.busy=remote?req.url.slice(1):true;
      const event=writeProject?'project-access':req.url.slice(1);
      try{
        const chunks=[];
        let size=0;
        for await(const part of req){if((size+=part.length)>limit)return json(res,413,{error:'参数过长。'});chunks.push(part);}
        if(!await valid())return json(res,401,{error:'登录已过期，请重新登录。'});
        let data;
        try{data=upload?Buffer.concat(chunks):JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
        if(!data||typeof data!=='object'||Array.isArray(data))return json(res,400,{error:'请求参数格式错误。'});
        if(account){
          const mode=req.url==='/accounts/read'?'read':req.url.slice(1);
          return json(res,200,await localAccounts(mode,data));
        }
        const {action,settings,address,url,fingerprint}=data;
        if(req.url==='/control'&&!['Start','Stop','Restart','configure'].includes(action))return json(res,400,{error:'未知操作。'});
        const label=force?'force-update':req.url==='/control'?action:event;
        await audit(label,'begin');
        if(!await valid())return json(res,401,{error:'登录已过期，请重新登录。'});
        res.once('finish',()=>{audit(label,res.statusCode<400?'ok':'failed').catch(()=>{});});
        if(subnetRequest){
          const {subnet}=data;
          if(Object.keys(data).length!==4||!['allow','revoke','check'].includes(action)||typeof address!=='string'||!isLanIPv4(address)||
             typeof subnet!=='string'||!subnet.endsWith('.0/24')||!isLanIPv4(subnet.slice(0,-3)))
            return json(res,400,{error:'请填写内网网段，例如 10.128.32.0/24。'});
          const plan=await diagnose(await status());
          if(!plan.options.some(item=>item.address===address&&item.url===url))
            return json(res,409,{error:'当前工作空间入口已变化，请重新检测后操作。'});
          const endpoint=new URL(url),servicePort=Number(endpoint.port||443);
          if(endpoint.protocol!=='https:'||[80,3211,3212,3213].includes(servicePort))
            return json(res,400,{error:'仅支持工作空间 HTTPS 端口。'});
          if(!await valid())return json(res,401,{error:'登录已过期，请重新登录。'});
          const message=await subnetChange({action,address,port:servicePort,subnet});
          if(action==='check')return json(res,200,{action,address,port:servicePort,subnet,message});
          record(action==='allow'?'允许跨网段访问':'撤销跨网段访问',200);
          return json(res,200,{action,address,port:servicePort,subnet});
        }
        if(upload||rollback||reload){
          operationInProgress=reload?'reload':rollback?'rollback':'update';
          let result;
          if(reload){
            if(!restart)return json(res,409,{error:'请在安装目录重新打开管理工具。'});
            if(Object.keys(data).length!==1||typeof data.expectedVersion!=='string')
              return json(res,400,{error:'请提供要切换的安装版本。'});
            const current=await inspect(remote);
            const maintenance=await updater.info(current);
            result=await installed();
            if(!result||result===APP_VERSION||result!==data.expectedVersion||result!==current.runtime?.version||
              !current.settings||current.state!=='running'||maintenance.interrupted||maintenance.unavailable)
              return json(res,409,{error:'请先确认服务运行版本与安装版本一致，并完成未结束的更新。'});
            await verifyController(root,current.settings.dataDir,result);
            if(!await valid())return json(res,401,{error:'登录已过期，请重新登录。'});
          }else{
            if(status===readStatus)await inspect(remote).catch(()=>{});
            if(!await valid())return json(res,401,{error:'登录已过期，请重新登录。'});
            result=upload?await updater.install(data,{force}):await updater.rollback();
          }
          // Only a completed install, verified rollback or explicit authenticated
          // switch can replace the controller. Never trigger a swap from a GET.
          if(restart&&result&&result!==APP_VERSION){
            lock.reloading=true;
            const switchController=()=>{res.off('finish',switchController);res.off('close',switchController);restart();};
            if(res.destroyed)switchController();
            else {res.once('finish',switchController);res.once('close',switchController);}
            res.setHeader('Connection','close');
            return json(res,200,{result,controllerRestart:true});
          }
          return json(res,200,{result});
        }
        const current=['/control','/wps','/wps/read','/lan-kit'].includes(req.url)?await status():null;
        if(['/control','/wps'].includes(req.url)){
          if((await updater.info(current)).interrupted)return json(res,409,{error:'请先在版本更新中恢复未完成的更新。'});
          if(remote&&req.url==='/control'&&['Stop','Restart'].includes(action)&&
            (!current.runtime||current.runtime.clients||current.runtime.uploads||current.runtime.queued))
            return json(res,409,{error:'运行状态未确认或仍有在线用户及未完成操作。'});
        }
        if(req.url==='/wps/check-directory'){
          operation='检测 WPS 通讯录与用户组';
          const result=await checkDirectory(validateDirectoryCheck(data));
          const failed=result.checks.filter(check=>!check.ok).length;
          record(failed?operation+' · '+failed+' 项未通过':operation,200,undefined,failed?'WPS_DIRECTORY_CHECK_FAILED':undefined);
          return json(res,200,result);
        }
        if(req.url==='/server-projects/delete'){
          operation='删除服务器工程';
          const {projectId:id,confirmName,expectedRevision}=data;
          if(Object.keys(data).length!==3||typeof id!=='string'||!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(id)||
            typeof confirmName!=='string'||!confirmName.trim()||confirmName.length>200||
            !Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw new WpsAdminError('请核对工程编号、名称和版本。');
          projectId=id;
          const result=await projects(req.url,{projectId,confirmName,expectedRevision});
          record(operation,200,projectId);
          return json(res,200,result);
        }
        if(req.url==='/recycle/restore'){
          operation='恢复服务器回收记录';
          if(Object.keys(data).length!==1||typeof data.trashId!=='string'||!/^([dr])_[a-f0-9]{32}$/.test(data.trashId))
            throw new WpsAdminError('回收记录编号无效。');
          const result=await projects(req.url,{trashId:data.trashId});
          record(operation,200,result.projectId);
          return json(res,200,result);
        }
        if(req.url==='/mcp-grants/revoke'){
          operation='撤销 MCP 授权';
          if(Object.keys(data).length!==2||typeof data.projectId!=='string'||!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(data.projectId)||
             typeof data.id!=='string'||!/^mg_[a-f0-9]{32}$/.test(data.id))throw new WpsAdminError('工程编号或授权编号无效。');
          projectId=data.projectId;
          const result=await projects(req.url,{projectId,id:data.id});
          record(operation,200,projectId);
          return json(res,200,result);
        }
        if(writeProject||req.url==='/wps/read'||req.url==='/wps'){
          const reading=req.url==='/wps/read';
          operation=writeProject?'保存 WPS 项目权限':reading?'读取 WPS 配置':action==='remove'?'移除 WPS 配置':'保存 WPS 配置';
          if(reading&&Object.keys(data).length)throw new WpsAdminError('读取配置不接受额外参数。');
          const active=current?.runtime?.access;
          const callback=active?.origin&&active.origin+'/api/auth/wps/callback';
          if(req.url==='/wps'&&data.action==='save'&&active&&data.redirectUri!==callback)
            throw new WpsAdminError('服务入口已改变，请重新读取当前回调并在 WPS 开放平台核对。');
          const result=writeProject?await projects(req.url,data):reading?await readWps():await saveWps(validateWpsSettings(data));
          if(callback&&!writeProject&&!result.unreadable)result.redirectUri=callback;
          record(operation,200,projectId);
          return json(res,200,result);
        }
        if(current.state==='missing')throw Error('请先在程序目录运行 start.bat 安装服务。');
        if(req.url==='/lan-kit'){
          const kit=await createKit(current,address,url);
          if(kit.fingerprint!==fingerprint)throw Error('服务器根证书发生变化，请重新检测。');
          res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="Luojian-LAN-Client.zip"'});
          res.end(kit.bytes);return;
        }
        if(action==='configure'){
          const parsed=validateSettings(settings,port,current.settings);
          if(parsed.accessIp&&!current.adapters?.some(o=>o.address===parsed.accessIp))throw Error('所选 HTTPS 网卡已改变，请重新读取。');
          if(parsed.accessMode==='domain'&&parsed.domain.endsWith('.duckdns.org')){
            const {savedPublicEndpoint}=await import('../server/duckdns.js');
            const stored=current.runtime?.savedDomain?
              {domain:current.runtime.savedDomain,address:current.runtime.savedAddress}:await savedPublicEndpoint(current.settings.dataDir);
            if(!stored||stored.domain!==parsed.domain||parsed.accessIp&&stored.address!==parsed.accessIp)
              throw Error('没有匹配此域名和网卡的 DuckDNS 证书配置，请核对原数据目录。');
            parsed.accessIp=stored.address;
          }
          if(parsed.httpAddress&&!current.adapters?.some(o=>o.address===parsed.httpAddress))throw Error('所选网卡已改变，请重新读取。');
          if(parsed.lanHash!==current.settings.lanHash||parsed.serviceHash!==current.settings.serviceHash)throw Error('其他管理员已修改设置，请重新读取。');
          await checkDestination(current.settings.dataDir,parsed.dataDir);
          await apply(action,parsed);
        }else await apply(action);
        return json(res,200,await snapshot(extra,remote?port:3213,true));
      }finally{
        const reportFinished=operationInProgress&&!lock.reloading&&status===readStatus;
        operationInProgress=null;
        if(!lock.reloading)lock.busy=false;
        if(reportFinished)void inspect(remote).catch(()=>{});
      }
    } catch(error){
      if(req.url.startsWith('/wps')||req.url.startsWith('/mcp-grants')){
        const failure=error instanceof WpsAdminError;
        const statusCode=failure?error.status||400:503;
        if(operation)record(operation,statusCode,projectId,failure?error.code:undefined);
        return json(res,statusCode,{error:failure?error.message:'无法确认操作结果，请检查服务状态、管理员权限和日志后重新读取。'});
      }
      if(req.url==='/update'||req.url==='/rollback'||req.url==='/controller/reload')return json(res,400,{error:error.code||error instanceof TypeError?'操作未完成，请核对安装目录、服务和管理员权限。':error.message});
      const lanError=req.url==='/lan-kit'?'无法通过所选网卡验证 HTTPS 连接，请检查端口、监听范围和证书。':'无法读取服务设置或运行状态。';
      return json(res,400,{error:error.code?lanError:error.message});
    }
  };
}

export async function createAdmin({port=3211,key,...options}={}) {
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('请提供本机管理密钥。');
  const handle=createConsoleApi({localAccounts:process.platform==='win32'?manageLocalAccounts:undefined,...options});
  const server=http.createServer({requestTimeout:180000,headersTimeout:10000},async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if(req.headers.host!==host || req.socket.remoteAddress!=='127.0.0.1' ||
       req.headers.origin && req.headers.origin!=='http://'+host ||
       req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))return json(res,403,{error:'仅限服务器本机。'});
    try{
      if(await serveConsoleAsset(req,res))return;
      if (req.method==='GET'&&req.url==='/identity')return json(res,200,{fingerprint:digest(key),protocol:10,version:APP_VERSION});
      const token=Buffer.from(req.headers.authorization||''), expected=Buffer.from('Bearer '+key);
      if(token.length!==expected.length||!timingSafeEqual(token,expected))return json(res,401,{error:'请使用本机管理密钥登录。'});
      await handle(req,res,{origin:'http://'+host,port:server.address().port});
    }catch{json(res,500,{error:'无法读取管理页面，请检查安装包。'});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return server;
}

async function main({restart}){
  const dir=path.join(process.env.LOCALAPPDATA,'Luojian','Admin');
  await mkdir(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,'access.key');
  try{await writeFile(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  const key=(await readFile(file,'utf8')).trim();
  const server=await createAdmin({key,restart});
  void readStatus({version:APP_VERSION,kind:'local'}).catch(()=>{});
  console.log('管理页 http://127.0.0.1:3211/  ·  密钥文件 '+file);
  return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))runController(import.meta.url,main).catch(error=>{console.error(error.message);process.exitCode=1;});
