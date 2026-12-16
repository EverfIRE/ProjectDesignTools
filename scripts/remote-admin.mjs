import https from 'node:https';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile, rename, appendFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { networkInterfaces } from 'node:os';
import { loadServerTls } from '../server/local-tls.js';
import { isLanIPv4 } from '../server/lan-domain.js';
import { readStatus } from './server-admin.mjs';
import { createUpdater, maxUpload } from './app-update.mjs';

const random = () => randomBytes(32).toString('hex');
const digest = value=>createHash('sha256').update(value).digest('hex');
const derive = (password,salt)=>promisify(scrypt)(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
const fail = (status,message)=>{throw Object.assign(Error(message),{status});};
const local = '127.0.0.1';
const assetTypes = {'/':['remote.html','text/html'],'/remote.css':['remote.css','text/css'],'/remote.js':['remote.js','text/javascript']};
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
  if(max===maxUpload)return data;
  try{return JSON.parse(data.toString('utf8'));}catch{fail(400,'参数不正确');}
}
function credentials(data,setup=false){
  if(typeof data?.name!=='string'||!/^[\p{L}\p{N}_.-]{1,40}$/u.test(data.name)||
      typeof data.password!=='string'||data.password.length>256||setup&&data.password.trim().length<15)
    fail(400,'账号限 1–40 个字母、汉字、数字、点、下划线或短横线，密码至少 15 个字符');
  return data;
}

export async function openRemoteAdmin({tls,store,updater,status,control,bootstrap=random(),host='0.0.0.0',port=3213,now=Date.now}) {
  const file=join(store,'administrators.json');
  let accounts=await readFile(file,'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  const failures=new Map(),sessions=new Map(),setupExpiry=now()+5*60000;
  let busy='',checking=0;
  const audit=(name,ip,action,result)=>appendFile(join(store,'maintenance.log'),
    JSON.stringify({at:new Date().toISOString(),name,ip,action,result})+'\n',{mode:0o600});
  function session(name,ip,owner=false) {
    for (const [id,item] of sessions) if(item.until<=now()||item.expires<=now())sessions.delete(id);
    if(sessions.size>=128)fail(429,'会话已满，请稍后重试');
    const token=random();
    sessions.set(digest(token),{name,ip,owner,until:now()+15*60000,expires:now()+3600000});
    return {token,name,owner};
  }
  const server=https.createServer({...tls,minVersion:'TLSv1.2',requestTimeout:180000,headersTimeout:10000},async(req,res)=>{
    const ip=req.socket.remoteAddress,addr=req.socket.localAddress,origin='https://'+addr+':'+server.address().port;
    const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'none'; base-uri 'none'");
    try{
      if(!permittedPeer(addr,ip)||'https://'+req.headers.host!==origin||
        req.headers.origin && req.headers.origin!==origin||
        !(req.method==='GET'&&req.url==='/')&&req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site']))fail(403,'仅允许本机及同子网 HTTPS 访问');
      const route=req.url;
      if(req.method==='GET'&&Object.hasOwn(assetTypes,route)){
        const [file,mime]=assetTypes[route];
        const content=await readFile(new URL('./admin/'+file,import.meta.url));
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});res.end(content);return;
      }
      const post=req.method==='POST';
      if(!post&&!(req.method==='GET'&&route==='/status'))fail(404,'操作不存在');
      if(post&&(req.headers.origin!==origin||req.headers['content-type']!==(route==='/update'?'application/octet-stream':'application/json')))
        fail(403,'来源或请求格式不正确');
      if(route==='/setup'){
        const data=await body(req);
        if(ip!==local||!bootstrap||now()>=setupExpiry||data?.key!==bootstrap)fail(403,'本机设置入口已失效，请重新启动维护工具');
        bootstrap=null;
        return reply(200,session('本机管理员',ip,true));
      }
      if(route==='/login'){
        const {name,password}=credentials(await body(req));
        for(const [id,limit] of failures) if(limit.until<=now()) failures.delete(id);
        const limit=failures.get(ip)??{count:0,until:now()+300000};
        if(limit.count>=6||checking>=3||failures.size>=2048)fail(429,'尝试次数过多，请稍后再试');
        failures.set(ip,limit);limit.count++;checking++;
        const user=accounts.find(a=>a.name===name);
        let verified=false;
        try{
          const hash=await derive(password,user?.salt??random());
          verified=user && accounts.includes(user) && timingSafeEqual(hash,Buffer.from(user.hash,'hex'));
        }finally{checking--;}
        await audit(name,ip,'login',verified?'ok':'denied');
        if(!verified||!accounts.includes(user))fail(401,'账号或密码不正确');
        failures.delete(ip);
        return reply(200,session(name,ip));
      }
      const auth=req.headers.authorization||'';
      const id=digest(auth.startsWith('Bearer ')?auth.slice(7):''),actor=sessions.get(id);
      if(!actor||actor.ip!==ip||actor.until<=now()||actor.expires<=now())fail(401,'请使用维护管理员账号重新登录');
      actor.until=now()+900000;
      if(route==='/logout'){sessions.delete(id);return reply(200,{});}
      if(route==='/status'){
        const {state,runtime}=await status();
        const {clients,uploads,queued,version,startedAt}=runtime??{};
        return reply(200,{state,clients,uploads,queued,version,startedAt,busy,...await updater.info(),
          ...(actor.owner&&{accounts:accounts.map(a=>a.name),addresses:Object.values(networkInterfaces()).flat()
            .filter(i=>isLanIPv4(i.address)).map(i=>'https://'+i.address+':'+server.address().port+'/')})});
      }
      if(!['/account','/remove','/control','/update','/rollback'].includes(route))fail(404,'操作不存在');
      if((route==='/account'||route==='/remove')&&!actor.owner)fail(403,'仅服务器本机可维护账号');
      if(busy)fail(409,'已有维护操作正在执行');
      // Reserve the maintenance slot before buffering an upload.
      let action=busy=route.slice(1);
      try{
        const input=await body(req,route==='/update'?maxUpload:4096);
        if(!sessions.has(id)||actor.until<=now()||actor.expires<=now())fail(401,'登录已过期');
        if(route==='/control'){
          if(!['Start','Stop','Restart'].includes(input?.action))fail(400,'不支持的服务操作');
          action=busy=input.action;
        }
        await audit(actor.name,ip,action,'begin');
        let result;
        if(route==='/account'||route==='/remove'){
          const next=accounts.filter(a=>a.name!==input.name);
          if(route==='/account'){
            const {name,password}=credentials(input,true),salt=random();
            if(next.length>=64)fail(400,'管理员数量已达上限');
            next.push({name,salt,hash:(await derive(password,salt)).toString('hex')});
          }else if(next.length===accounts.length)fail(400,'账号不存在');
          await writeFile(file+'.tmp',JSON.stringify(next),{mode:0o600});
          await rename(file+'.tmp',file);accounts=next;
          for(const [key,item] of sessions)if(!item.owner&&item.name===input.name)sessions.delete(key);
          result=input.name;
        }else if(route==='/update')result=await updater.install(input);
        else if(route==='/rollback')result=await updater.rollback();
        else {
          const current=await status();
          if((await updater.info()).interrupted)fail(409,'请先恢复未完成的更新');
          if(action!=='Start'&&(!current.runtime||current.runtime.clients||current.runtime.uploads||current.runtime.queued))
            fail(409,'运行状态未确认或仍有在线用户及未完成操作');
          await control(action);
        }
        await audit(actor.name,ip,action,result??'ok');
        return reply(200,{result});
      }catch(error){
        await audit(actor.name,ip,action,'failed');
        throw error;
      }finally{busy='';}
    }catch(error){
      reply([400,401,403,404,409,413,429].includes(error.status)?error.status:400,
        {error:error.code||error instanceof TypeError?'操作未完成，请在服务器核对安装目录、权限和服务状态':error.message});
    }
  });
  server.maxConnections=48;
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(port,host,ok);});
  return {server,bootstrap};
}

async function main(){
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
  const updater=createUpdater({root,dataDir:settings.dataDir,status:readStatus,control});
  const {bootstrap}=await openRemoteAdmin({tls:options,store,status:readStatus,control,updater});
  const address='https://127.0.0.1:3213/#'+bootstrap;
  console.log('局域网维护已开启。关闭此窗口会结束远程管理，请勿在升级中途关闭。');
  execFile(join(system,'rundll32.exe'),['url.dll,FileProtocolHandler',address],error=>{
    if(error)console.error('无法打开默认浏览器，请设置后重新启动。');
  });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
