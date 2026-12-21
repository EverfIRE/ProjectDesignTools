import https from 'node:https';
import {APP_VERSION} from '../public/core/app-version.js';
import {runController} from './controller-host.mjs';
import {credentials,readAccounts,changeAccount,directory,derivePassword} from './maintenance-accounts.mjs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile, appendFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { networkInterfaces } from 'node:os';
import { loadServerTls } from '../server/local-tls.js';
import {createSecureContext} from 'node:tls';
import {maintenanceDomain} from '../server/duckdns.js';
import {isolateDomainTls} from '../server/duckdns-https.js';
import { managedEntry,readConfiguration,resolveAccess,isLanIPv4 } from '../server/lan-domain.js';
import { readStatus, createConsoleApi, serveConsoleAsset, installedUpdates, control as applySettings } from './server-admin.mjs';

const random = () => randomBytes(32).toString('hex');
const digest = value=>createHash('sha256').update(value).digest('hex');
const fail = (status,message)=>{throw Object.assign(Error(message),{status});};
const local = '127.0.0.1';
const numeric = ip=>ip.split('.').reduce((a,b)=>(a<<8)+Number(b),0);
export function permittedPeer(server,peer,interfaces=networkInterfaces()) {
  if(server===local) return peer===local;
  return isLanIPv4(peer) && isLanIPv4(server) && Object.values(interfaces).flat().some(i=>
    i.address===server && i.netmask && numeric(i.netmask)!==0 &&
    ((numeric(peer)^numeric(server)) & numeric(i.netmask))===0);
}
async function body(req,max=4096) {
  const length=Number(req.headers['content-length']);
  if(!Number.isSafeInteger(length)||length<=0||length>max)fail(413,'请求大小无效');
  const chunks=[];
  let size=0;
  for await(const part of req) {
    size+=part.length;
    if(size>max)fail(413,'请求过大');
    chunks.push(part);
  }
  if (length!==size) fail(400,'请求不完整');
  const data=Buffer.concat(chunks);
  try{return JSON.parse(data.toString('utf8'));}catch{fail(400,'参数不正确');}
}
export async function openRemoteAdmin({tls,domain,currentEntry,store,updater,status,control,bootstrap=random(),host='0.0.0.0',port=3213,now=Date.now,...options}) {
  await readAccounts(store);
  const failures=new Map(),sessions=new Map(),setupExpiry=now()+5*60000;
  const lock={busy:false};
  const handle=createConsoleApi({status,updater,apply:control,...options,lock});
  let checking=0;
  const audit=(name,ip,action,result)=>appendFile(join(store,'maintenance.log'),
    JSON.stringify({at:new Date().toISOString(),name,ip,action,result})+'\n',{mode:0o600});
  function session(name,ip,owner=false,salt) {
    for (const [id,item] of sessions) if(item.until<=now()||item.expires<=now())sessions.delete(id);
    if(sessions.size>=128)fail(429,'会话已满，请稍后重试');
    const token=random();
    sessions.set(digest(token),{name,ip,owner,salt,until:now()+15*60000,expires:now()+3600000});
    return {token,name,owner};
  }
  const server=https.createServer({...tls,minVersion:'TLSv1.2',requestTimeout:180000,headersTimeout:10000},async(req,res)=>{
    const ip=req.socket.remoteAddress,addr=req.socket.localAddress;
    const sni=req.socket.servername;
    const authority=domain?.accepts(req.socket)?sni:addr;
    const origin='https://'+authority+':'+server.address().port;
    const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'none'; base-uri 'none'");
    try{
      if(req.headers.forwarded||req.headers['x-forwarded-for']||!permittedPeer(addr,ip)||'https://'+req.headers.host!==origin||
        req.headers.origin && req.headers.origin!==origin||
        !(req.method==='GET'&&req.url==='/')&&req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site']))fail(403,'仅允许本机及同子网 HTTPS 访问');
      const route=req.url;
      if(currentEntry&&addr!==local){
        const selected=await currentEntry();
        if(!selected||selected.address!==addr||selected.hostname!==authority){
          if(selected&&isLanIPv4(selected.address)&&route==='/'&&req.method==='GET'){
            res.writeHead(302,{Location:'https://'+selected.hostname+':'+server.address().port+'/#'});
            return res.end();
          }
          return reply(409,{error:'管理地址已切换，请从当前入口重新登录。',code:'ENTRY_CHANGED'});
        }
      }
      if(await serveConsoleAsset(req,res))return;
      const post=req.method==='POST';
      if(!post&&req.method!=='GET')fail(404,'操作不存在');
      if(post&&(req.headers.origin!==origin||req.headers['content-type']!==(route==='/update'?'application/octet-stream':'application/json')))
        fail(403,'来源或请求格式不正确');
      if(post&&route==='/setup'){
        const data=await body(req);
        if(ip!==local||!bootstrap||now()>=setupExpiry||data?.key!==bootstrap)fail(403,'本机设置入口已失效，请重新启动维护工具');
        bootstrap=null;
        return reply(200,session('本机管理员',ip,true));
      }
      if(post&&route==='/login'){
        const {name,password}=credentials(await body(req));
        for(const [id,limit] of failures) if(limit.until<=now()) failures.delete(id);
        const limit=failures.get(ip)??{count:0,until:now()+300000};
        if(limit.count>=6||checking>=3||failures.size>=2048)fail(429,'尝试次数过多，请稍后再试');
        failures.set(ip,limit);limit.count++;checking++;
        let user;
        let verified=false;
        try{
          user=(await readAccounts(store)).find(a=>a.name===name);
          const hash=await derivePassword(password,user?.salt??random());
          verified=user && timingSafeEqual(hash,Buffer.from(user.hash,'hex'));
        }finally{checking--;}
        await audit(name,ip,'login',verified?'ok':'denied');
        if(!verified||!(await readAccounts(store)).some(a=>a.name===name&&a.salt===user.salt))fail(401,'账号或密码不正确');
        failures.delete(ip);
        return reply(200,session(name,ip,false,user.salt));
      }
      const auth=req.headers.authorization||'';
      const id=digest(auth.startsWith('Bearer ')?auth.slice(7):''),actor=sessions.get(id);
      if(!actor||actor.ip!==ip||actor.until<=now()||actor.expires<=now())fail(401,'请使用维护管理员账号重新登录');
      // A local Windows administrator can also revoke/reset accounts while
      // 3213 stays open. A new salt invalidates earlier sessions on next use.
      const accounts=await readAccounts(store);
      const matches=rows=>actor.owner||rows.some(a=>a.name===actor.name&&a.salt===actor.salt);
      if(!matches(accounts)){
        sessions.delete(id);fail(401,'账号已变更，请重新登录。');
      }
      // Recheck after slow uploads and before committing account changes.
      const valid=async()=>(actor.owner||matches(await readAccounts(store)))&&
        sessions.get(id)===actor&&actor.until>now()&&actor.expires>now();
      if(route!=='/status'||req.headers['x-admin-poll']!=='1')actor.until=now()+900000;
      if(post&&route==='/logout'){sessions.delete(id);return reply(200,{});}
      const accountAdmin=actor.owner||accounts.some(a=>a.name===actor.name&&a.manageAccounts===true);
      const extra=({runtime},maintenance,verified)=>({
        // Flat counters keep the previous maintenance client working during a transition.
        clients:runtime?.clients,uploads:runtime?.uploads,queued:runtime?.queued,version:runtime?.version,
        previous:maintenance.previous,interrupted:maintenance.interrupted,
        administrator:actor.name,
        ...(accountAdmin&&{owner:actor.owner,...directory(accounts),addresses:runtime?.access?
            runtime.access.ready&&isLanIPv4(runtime.access.address)?
              runtime.access.publicCertificate?(verified?.verified?[verified.url]:[]):
              ['https://'+new URL(runtime.access.origin).hostname+':'+server.address().port+'/']:[]
            :Object.values(networkInterfaces()).flat().filter(i=>isLanIPv4(i.address)).map(i=>'https://'+i.address+':'+server.address().port+'/')}),
      });
      if(!post||!['/account','/remove'].includes(route)){
        return await handle(req,res,{origin,port:server.address().port,valid,extra,remote:true,
          audit:(action,result)=>audit(actor.name,ip,action,result)});
      }
      if(!accountAdmin)fail(403,'请由服务器本机管理员授予账号管理权限。');
      if(lock.busy)fail(409,'已有维护操作正在执行');
      const action=lock.busy=route.slice(1);
      try{
        const input=await body(req);
        if(!await valid())fail(401,'登录已过期');
        await audit(actor.name,ip,action,'begin');
        await changeAccount(store,action,input,actor,valid);
        for(const [key,item] of sessions)if(!item.owner&&item.name===input.name)sessions.delete(key);
        await audit(actor.name,ip,action,input.name);
        return reply(200,{result:input.name});
      }catch(error){
        await audit(actor.name,ip,action,'failed');
        throw error;
      }finally{lock.busy=false;}
    }catch(error){
      reply([400,401,403,404,409,413,429].includes(error.status)?error.status:400,
        {error:error.code||error instanceof TypeError?'操作未完成，请在服务器核对安装目录、权限和服务状态':error.message});
    }
  });
  if(domain?.isCandidate)isolateDomainTls(server,domain);
  server.maxConnections=48;
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(port,host,ok);});
  return {server,bootstrap};
}

async function main({restart,reloaded}){
  if(process.platform!=='win32')throw Error('请在安装工作空间服务的 Windows 服务器上运行');
  const root=fileURLToPath(new URL('../',import.meta.url));
  const store=join(process.env.ProgramFiles,'LuojianWorkspaceService','maintenance');
  const {settings}=await readStatus();
  if(!settings)throw Error('请先运行 start.bat 安装工作空间服务');
  await readFile(join(settings.dataDir,'.tls','local-ca.crt'));
  const {options}=await loadServerTls(settings.dataDir,'0.0.0.0',{existingOnly:true});
  const system=join(process.env.SystemRoot,'System32');
  async function control(action){
    if(!['Stop','Start','Restart'].includes(action))throw Error('服务操作无效');
    // package.json gets its own explicit service ACL in service-runtime.ps1.
    if(action==='Start')await promisify(execFile)(join(system,'icacls.exe'),
      [join(root,'package.json'),'/grant','NT SERVICE\\LuojianWorkspace:RX'],{windowsHide:true,timeout:15000});
    // Do not run installation scripts from an incoming release with elevated privileges.
    const script="$ErrorActionPreference='Stop';$s=Get-Service -Name LuojianWorkspace;"+
      (action==='Start'?'':"$s.Stop();$s.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60));")+
      (action==='Stop'?'':"$s.Refresh();$s.Start();$s.WaitForStatus('Running',[TimeSpan]::FromSeconds(60));");
    await promisify(execFile)(join(system,'WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',script],{timeout:130000,windowsHide:true});
  }
  const updater=installedUpdates(readStatus,control);
  const currentEntry=async()=>resolveAccess(await managedEntry()||await readConfiguration()||{},'0.0.0.0');
  const domain=maintenanceDomain(settings.dataDir);
  const acceptsPublic=domain.accepts;
  let localName,localContext;
  options.SNICallback=async(name,done)=>{
    try{
      const selected=await currentEntry();
      if(!selected||selected.alias!==name||name.endsWith('.duckdns.org'))return done(null,null);
      if(localName!==name){
        const identity=await loadServerTls(settings.dataDir,'0.0.0.0',{existingOnly:true,names:name});
        localContext=createSecureContext(identity.options);localName=name;
      }
      done(null,localContext);
    }catch(error){done(error);}
  };
  domain.accepts=socket=>acceptsPublic(socket)||!!localName&&socket.servername===localName;
  const {bootstrap,server}=await openRemoteAdmin({tls:options,domain,currentEntry,restart,store,status:readStatus,control:applySettings,updater});
  void readStatus({version:APP_VERSION,kind:'remote'}).catch(()=>{});
  const address='https://127.0.0.1:3213/#'+bootstrap;
  console.log('局域网维护已开启。关闭此窗口会结束远程管理，请勿在升级中途关闭。');
  if(reloaded)console.log('远程管理已切换版本，请重新登录管理页。');
  execFile(join(system,'rundll32.exe'),['url.dll,FileProtocolHandler',address],error=>{
    if(error)console.error('无法打开默认浏览器，请设置后重新启动。');
  });
  return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  runController(import.meta.url,main).catch(error=>{console.error(error.message);process.exitCode=1;});
