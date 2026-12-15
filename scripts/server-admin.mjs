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
import {DEFAULT_LAN_DOMAIN,validateLanDomain,isLanIPv4,lanAddresses} from '../server/lan-domain.js';
import {diagnoseLan,deploymentKit} from './lan-access.mjs';

const run=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
const serviceDir=path.join(process.env.ProgramFiles||'C:\\Program Files','LuojianWorkspaceService');
const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const readOptional=file=>readFile(file).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
const parse=bytes=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
const adminAssets=new Map([['/',['index.html','text/html']],['/admin.css',['admin.css','text/css']],['/admin.js',['admin.js','text/javascript']]]);
const json=(res,status,data)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
};
async function logTail(){
  let file;
  try {
    file=await open(path.join(serviceDir,'logs','service.log'),'r');
    const {size}=await file.stat(), tail=Buffer.alloc(Math.min(size,32768));
    await file.read(tail,0,tail.length,size-tail.length);
    return tail.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-48).reverse();
  } catch {return [];} finally {await file?.close();}
}
async function localRuntime(settings) {
  const ca=await readFile(path.join(settings.DataDir,'.tls','local-ca.crt'));
  return new Promise((resolve,reject)=>{
    const req=https.get('https://127.0.0.1:'+settings.Port+'/api/local-runtime',{
      ca,agent:false,headers:{'X-Luojian-Local-Monitor':'1'},signal:AbortSignal.timeout(2400)
    },res=>{
      let body='';
      res.on('data',chunk=>{body+=chunk;if(body.length>8192)res.destroy(Error('Invalid response'));});
      res.on('error',reject);
      res.on('end',()=>{try{
        const data=JSON.parse(body);
        if(res.statusCode!==200||!data.version||!data.startedAt)throw Error('Offline');
        resolve(data);
      }catch(error){reject(error);}});
    });
    req.on('error',reject);
  });
}
async function serviceState(){
  const {stdout}=await run(path.join(process.env.SystemRoot,'System32','sc.exe'),['query','LuojianWorkspace'],{windowsHide:true,timeout:5000});
  const state=/:\s*(\d+)\s+(?:STOPPED|START_PENDING|STOP_PENDING|RUNNING|CONTINUE_PENDING|PAUSE_PENDING|PAUSED)\b/.exec(stdout)?.[1];
  return ({1:'stopped',2:'starting',3:'stopping',4:'running'})[state]||'unknown';
}

export function readStatus(){return serviceStatus(serviceDir,false);}

// A portable diagnostic can inspect the installed instance. The management
// API still insists on its own installation directory before allowing control.
export function readDiagnosticStatus(directory=serviceDir){return serviceStatus(directory,true);}

async function serviceStatus(directory,diagnostic){
  const service=await readOptional(path.join(directory,'service.json'));
  if(!service) return {state:'missing',logs:[],runtime:null};
  const current=parse(service);
  if(!diagnostic && path.resolve(current.Root).toLowerCase()!==path.resolve(root).toLowerCase()) throw Error('服务使用另一个程序目录，请从安装目录打开管理页面。');
  const lan=await readOptional(path.join(current.Root,'lan.config.json')),name=lan?parse(lan):{};
  const [runtime,state,logs]=await Promise.all([localRuntime(current).catch(()=>null),serviceState().catch(()=>'unknown'),diagnostic?[]:logTail()]);
  const settings={dataDir:current.DataDir,host:current.Host,port:current.Port,maxClients:current.MaxClients,projectClients:current.ProjectClients,
    domain:name.domain||DEFAULT_LAN_DOMAIN,enabled:!!(current.Lan||(lan&&name.enabled!==false)),standardPorts:name.standardPorts!==false,httpAddress:name.httpAddress||'',
    serviceHash:digest(service),lanHash:lan?digest(lan):''};
  const adapters=lanAddresses('0.0.0.0').filter(o=>isLanIPv4(o.address));
  return {runtime,state:runtime?'running':state,settings,dataDir:current.DataDir,logs,adapters};
}
export function validateSettings(input,adminPort) {
  if(!input || typeof input.enabled!=='boolean'||!['127.0.0.1','0.0.0.0'].includes(input.host))throw Error('请选择有效的监听范围。');
  const {port,host,enabled,maxClients,projectClients,serviceHash,lanHash}=input;
  const domain=validateLanDomain(String(input.domain??''));
  if(!Number.isInteger(port)||port<1||port>65535||port===adminPort)throw Error('端口须在 1–65535 内，不能与管理页重复。');
  if(!Number.isInteger(maxClients)||maxClients>10000||!Number.isInteger(projectClients)||projectClients<1||maxClients<projectClients)throw Error('单工程连接上限须在 1 到全站上限之间，全站最多 10000。');
  if(!/^[a-f0-9]{64}$/.test(serviceHash)||!(lanHash===''||/^[a-f0-9]{64}$/.test(lanHash)))throw Error('设置版本无效，请刷新。');
  const dataDir=String(input.dataDir||'').trim().replaceAll('/','\\').replace(/\\+$/,'');
  if(!/^[a-z]:\\[^\\]/i.test(dataDir)||dataDir.length>240||/[:*?"<>|\x00-\x1f]/.test(dataDir.slice(2))||
      /[. ](?:\\|$)|\\(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|\\|$)/i.test(dataDir))throw Error('请填写完整的本机磁盘目录，如 D:\\Luojian\\Data。');
  if(input.standardPorts!==undefined&&typeof input.standardPorts!=='boolean')throw Error('无端口访问设置无效。');
  const {httpAddress,standardPorts}=input;
  if(httpAddress!==undefined&&httpAddress!==''&&(!isLanIPv4(httpAddress)||host!=='0.0.0.0'))throw Error('请允许局域网访问，并选择服务器内网 IPv4。');
  return {dataDir,host,port,enabled,domain,maxClients,projectClients,serviceHash,lanHash,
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
export async function control(action,settings) {
  const options=action==='configure'?['configure-service.ps1','-Settings',Buffer.from(JSON.stringify(settings)).toString('base64')]:
    ['windows-service.ps1','-Action',action];
  const [file,...args]=options;
  try {
    await run(powershell,['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',path.join(root,'scripts',file),...args],{windowsHide:true});
  } catch {throw Error(settings?.httpAddress?'未确认 IP 直连配置。请核对管理员确认、专用或域网络、端口 80 和 3212、防火墙与服务日志。':'操作未完成。请检查 Windows 管理员确认、存储目录权限与剩余空间、端口和服务日志，再刷新核对。');}
}

export async function createAdmin({port=3211,key,status=readStatus,apply=control,diagnose=diagnoseLan,createKit=deploymentKit}={}) {
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('请提供本机管理密钥。');
  let busy=false;
  const server=http.createServer({requestTimeout:15000},async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if(req.headers.host!==host || req.socket.remoteAddress!=='127.0.0.1' ||
       req.headers.origin && req.headers.origin!=='http://'+host ||
       req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))return json(res,403,{error:'仅限服务器本机。'});
    try {
      if(req.method==='GET' && adminAssets.has(req.url)) {
        const [file,mime]=adminAssets.get(req.url);
        const bytes=await readFile(new URL('./admin/'+file,import.meta.url));
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});res.end(bytes);return;
      }
      if (req.method==='GET'&&req.url==='/identity')return json(res,200,{fingerprint:digest(key)});
      const token=Buffer.from(req.headers.authorization||''), expected=Buffer.from('Bearer '+key);
      if(token.length!==expected.length||!timingSafeEqual(token,expected))return json(res,401,{error:'请使用本机管理密钥登录。'});
      if(req.method==='GET'&&req.url==='/status')return json(res,200,{...await status(),busy});
      if(req.method==='GET'&&req.url==='/lan')return json(res,200,await diagnose(await status()));
      if(req.method!=='POST'||!['/control','/lan-kit'].includes(req.url))return json(res,404,{error:'找不到此操作。'});
      if(req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return json(res,403,{error:'请求来源不匹配。'});
      if(busy)return json(res,409,{error:'已有服务操作正在进行。'});
      let data='';
      for await(const part of req){data+=part;if(data.length>4096)return json(res,413,{error:'参数过长。'});}
      const {action,settings,address,url,fingerprint}=JSON.parse(data);
      if(req.url==='/control'&&!['Start','Stop','Restart','configure'].includes(action))return json(res,400,{error:'未知操作。'});
      if(busy)return json(res,409,{error:'已有服务操作正在进行。'});
      busy=true;
      try{
        const current=await status();
        if(current.state==='missing')throw Error('请先在程序目录运行 start.bat 安装服务。');
        if(req.url==='/lan-kit'){
          const kit=await createKit(current,address,url);
          if(kit.fingerprint!==fingerprint)throw Error('服务器根证书发生变化，请重新检测。');
          res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="Luojian-LAN-Client.zip"'});
          res.end(kit.bytes);return;
        }
        if(action==='configure'){
          const parsed=validateSettings(settings,server.address().port);
          if(parsed.httpAddress&&!current.adapters?.some(o=>o.address===parsed.httpAddress))throw Error('所选网卡已改变，请重新读取。');
          if(parsed.lanHash!==current.settings.lanHash||parsed.serviceHash!==current.settings.serviceHash)throw Error('其他管理员已修改设置，请重新读取。');
          await checkDestination(current.settings.dataDir,parsed.dataDir);
          await apply(action,parsed);
        }else await apply(action);
        return json(res,200,await status());
      }finally{busy=false;}
    } catch(error){
      const lanError=req.url==='/lan-kit'?'无法通过所选网卡验证 HTTPS 连接，请检查端口、监听范围和证书。':'无法读取服务设置或运行状态。';
      return json(res,400,{error:error.code?lanError:error.message});
    }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return server;
}

async function main(){
  const dir=path.join(process.env.LOCALAPPDATA,'Luojian','Admin');
  await mkdir(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,'access.key');
  try{await writeFile(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  const key=(await readFile(file,'utf8')).trim();
  await createAdmin({key});
  console.log('管理页 http://127.0.0.1:3211/  ·  密钥文件 '+file);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
