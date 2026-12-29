import {generateKeyPairSync,X509Certificate} from 'node:crypto';
import {lstat,mkdir,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createSecureContext} from 'node:tls';
import {completeChain,tlsReason,validateChain,verifyListener} from './duckdns-tls.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {isLanIPv4,lanAddresses} from './lan-domain.js';
import {publicHttpsOrigin,replaceFile} from './local-tls.js';
import {DomainError,duckName,updateDuck,records,addressMatches,issueCertificate,waitForRecord} from './duckdns-provider.js';

const hour=3600000;
const resolutionWarning='443 已通过公开证书验证，但服务器本机解析与目标地址不符。请核对代理或 DNS 缓存，并从其他内网设备测试域名。';
const fail=message=>{throw new DomainError(message);};
const directory=data=>join(data,'.tls','duckdns');
const file=data=>join(directory(data),'settings.json');
async function protect(data){
  const folder=directory(data);
  if(!(await lstat(join(data,'.tls'))).isDirectory())throw Error();
  await mkdir(folder,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  if(!(await lstat(folder)).isDirectory())throw Error();
  if(process.platform==='win32'){
    // Standalone installations have no virtual service account. Grant only the
    // running identity, SYSTEM and Administrators, never an inherited Users group.
    const system=join(process.env.SystemRoot,'System32');
    const options={windowsHide:true,timeout:10000};
    const run=promisify(execFile);
    const {stdout}=await run(join(system,'whoami.exe'),['/user','/fo','csv','/nh'],options);
    const sid=/"(S-1-\d+(?:-\d+)+)"\s*$/i.exec(stdout)?.[1];
    if(!sid)throw Error('无法确认当前 Windows 账户');
    const identities=new Set(['S-1-5-32-544','S-1-5-18',sid]);
    await run(join(system,'icacls.exe'),[folder,'/inheritance:r','/grant:r',
      ...Array.from(identities,id=>'*'+id+':(OI)(CI)F')],options);
  }
}
async function readSaved(data){
  for(const path of [join(data,'.tls'),directory(data)])if(!(await lstat(path)).isDirectory())throw Error();
  const info=await lstat(file(data));
  if(!info.isFile()||info.size>65536||info.nlink!==1)throw Error();
  const settings=JSON.parse(await readFile(file(data),'utf8'));
  if(duckName(settings.domain)!==settings.domain||!isLanIPv4(settings.address)||!settings.token||!settings.accountKey)throw Error();
  return settings;
}

// Never send account data, certificate keys or tokens to the control plane.
export async function savedPublicEndpoint(data){
  try{
    const {domain,address}=await readSaved(data);
    return {domain,address};
  }catch{return null;}
}

function identity({domain,address,cert,key}){
  publicHttpsOrigin('https://'+domain,cert);
  const leaf=new X509Certificate(cert);
  if(!leaf.checkHost(domain,{wildcards:false,subject:'never'})||leaf.ca)throw Error();
  return {domain,address,context:createSecureContext({cert,key}),expires:Date.parse(leaf.validTo),
    renewAt:Date.parse(leaf.validTo)-Math.min(30*24*hour,(Date.parse(leaf.validTo)-Date.parse(leaf.validFrom))/3),
    issuer:leaf.issuer.split('\n').find(field=>field.startsWith('CN='))?.slice(3),fingerprint:leaf.fingerprint256};
}

export function createDuckDns({data,host,selected,ensurePort,releasePort,addresses=()=>lanAddresses(host),
  update=updateDuck,lookup=records,matches=addressMatches,issue=issueCertificate,validate=validateChain,verify=verifyListener,wait=waitForRecord,now=Date.now}){
  let saved,active,task,timer,message='',stage='',dns=false,nextCheck=0,stopped=false;
  let preparation,unreadable=false,applying='';
  const shutdown=new AbortController();
  const available=address=>isLanIPv4(address)&&addresses().some(a=>a.address===address);
  const current=()=>active?.expires>now()?active:null;
  const origin=()=>dns&&current()?'https://'+active.domain:'';
  // Local DNS checks may fail behind a resolver or proxy even while a LAN
  // client has already established this exact, verified TLS connection.
  function servingOrigin(request){
    const entry=current(),socket=request?.socket;
    if(!entry||!socket?.encrypted||socket.localPort!==443||!socket.servername||socket.servername.toLowerCase()!==entry.domain)return '';
    const host=request.headers.host?.toLowerCase();
    if(host!==entry.domain&&host!==entry.domain+':443')return '';
    return socket.getCertificate()?.fingerprint256===entry.fingerprint?'https://'+entry.domain:'';
  }
  const status=()=>({domain:saved?.domain,address:saved?.address,configured:!!saved,pendingCertificate:!!saved?.candidate,busy:!!task,stage,message,
    expires:current()?.expires,renewAt:current()?.renewAt,issuer:current()?.issuer,fingerprint:current()?.fingerprint,url:origin(),nextCheck});
  const persist=async settings=>{
    await replaceFile(file(data),JSON.stringify(settings),0o600);
    saved=settings;unreadable=false;
  };
  async function activate(pair){
    stage='验证公开证书链';
    let entry,cert;
    const key=pair.key;
    try{
      cert=completeChain(pair.cert);
      entry=identity({domain:saved.domain,address:saved.address,cert,key});
    }catch{fail('证书与域名、有效期或私钥不匹配，请检查系统时间和域名配置。');}
    try{await validate(entry);}
    catch(error){fail('公开证书未启用，'+tlsReason(error)+'。已保留证书供重新验证。');}
    // Only validated keys are visible to the separate maintenance listener.
    if(pair===saved){
      if(cert!==saved.cert)await persist({...saved,cert});
    }else await persist({...saved,cert,key,candidate:undefined});
    active=entry;
    dns=false;
  }
  // Reserve the exact SNI before any workspace listener starts. Restoring
  // the saved identity only needs the local chain check. Network operations
  // (including the self-probe of port 443) must wait for listen().
  function prepare(){
    return preparation??=(async()=>{
      try{
        const config=await readSaved(data);
        if(selected&&(selected.hostname!==config.domain||selected.address!==config.address))return;
        saved=config;
      }
      catch(e){
        if(e.code!=='ENOENT'){
          unreadable=true;
          message='无法读取 DuckDNS 配置，请核对证书目录。';
        }
        return;
      }
      if(!saved.cert||!available(saved.address))return;
      try{
        if(Date.parse(new X509Certificate(saved.cert).validTo)>now())await activate(saved);
      }catch{
        // start() retries with the normal status, error and renewal handling.
      }
    })();
  }
  async function checkEndpoint(){
    stage='核对内网 443 证书';
    try{await verify(active);}
    catch(error){
      dns=false;
      fail('公开证书已安装，服务器自检 '+active.address+':443 未通过，'+tlsReason(error)+'。请从另一台内网设备验证域名。');
    }
    stage='检查内网解析';
    dns=await matches(saved);
    if(!dns)message=resolutionWarning;
  }
  async function run(input,signal){
    if(input.action==='disable'){
      await rm(file(data),{force:true});
      saved=active=null;dns=false;nextCheck=0;
      releasePort();
      message='已停用并移除本机凭据。DuckDNS 上的记录未删除。';
      return;
    }
    const options=input.action==='apply'?input:saved;
    const {domain,address}=options;
    if(!available(address)){dns=false;fail('目标网卡已不可用，请检查服务监听范围和内网地址。');}
    stage='检查 HTTPS 443 端口';
    try{await ensurePort(address);}catch{dns=false;fail('无法监听 HTTPS 443，请检查端口占用和服务权限。');}
    if(input.action==='apply'){
      stage='核对网卡和 DuckDNS 记录';
      try{await protect(data);}catch{fail('无法保护证书目录，请检查服务账户和数据目录权限。');}
      if((await lookup('AAAA',domain)).length)fail('已有 IPv6 记录，请先在 DuckDNS 核对并移除冲突的 AAAA 记录。');
      const accountKey=saved?.accountKey||generateKeyPairSync('ec',{namedCurve:'prime256v1',
        privateKeyEncoding:{type:'pkcs8',format:'pem'}}).privateKey;
      await update(options,signal);
      await persist({...saved,domain,address,token:options.token,accountKey});
      dns=false;
    }
    // Restore the last verified pair first so a failed renewal never exposes
    // an unverified candidate or displaces the working identity.
    if(!current()&&saved.cert&&Date.parse(new X509Certificate(saved.cert).validTo)>now())await activate(saved);
    if(saved.candidate&&Date.parse(new X509Certificate(saved.candidate.cert).validTo)<=now())
      await persist({...saved,candidate:undefined});
    try{
      if(saved.candidate)await activate(saved.candidate);
      else if(!current()||active.renewAt<=now())await requestCertificate(domain,signal);
    }catch(error){
      // A blocked NIC probe must not prevent future renewal. Recheck the
      // existing identity even if obtaining or validating its replacement fails.
      if(current())await checkEndpoint();
      throw error;
    }
    await checkEndpoint();
  }
  async function requestCertificate(domain,signal){
    stage='向 Let’s Encrypt 申请证书';
    const challenge='_acme-challenge.'+domain;
    const present=async txt=>{
      const existing=await lookup('TXT',challenge);
      if(existing.some(value=>value!==saved.pending&&value!==txt))fail('域名已有其他 TXT 记录，已停止签发以免覆盖。请核对 DuckDNS 记录。');
      await persist({...saved,pending:txt});
      await update(saved,signal,txt);
      stage='等待 DNS 验证记录生效';
      if(!await wait(async()=>(await lookup('TXT',challenge)).includes(txt),signal))
        fail('验证记录未及时生效，请稍后重新检测。');
      stage='等待 Let’s Encrypt 验证并签发';
    };
    const remove=async txt=>{
      if(saved.pending!==txt)return;
      const existing=await lookup('TXT',challenge);
      if(existing.length!==1||existing[0]!==txt)return;
      await update(saved,signal,txt,true);
      await persist({...saved,pending:undefined});
    };
    const pair=await issue(saved,signal,present,remove);
    // Persist immediately after issuance, before any fallible TLS or NIC probe.
    // Rechecking or restarting must not place a second order for this pair.
    await persist({...saved,candidate:{cert:pair.cert.toString(),key:pair.key.toString()}});
    signal.throwIfAborted();
    await activate(saved.candidate);
  }
  function launch(input){
    clearTimeout(timer);
    message='';stage='处理中';nextCheck=0;
    applying=input.action==='apply'?input.domain:'';
    const signal=AbortSignal.any([shutdown.signal,AbortSignal.timeout(480000)]);
    task=Promise.resolve().then(()=>run(input,signal)).catch(error=>{
      message=error instanceof DomainError?error.message:signal.aborted?'操作超时，请检查外网和 DNS 后重试。':'操作未完成，请检查服务账户和证书目录权限。';
      if(!saved)releasePort();
    }).finally(()=>{
      task=null;stage='';applying='';
      if(!saved||stopped)return;
      const delay=message||!current()?hour:Math.min(6*hour,Math.max(60000,active.renewAt-now()));
      nextCheck=now()+delay;
      timer=setTimeout(()=>launch({action:'check'}),delay);
      timer.unref();
    });
    return status();
  }
  return {
    status,origin,servingOrigin,prepare,
    activeDomain:()=>current()?.domain,
    // Missing, expired and unverified keys must never hand a public name
    // back to the local CA. Other LAN names and loopback keep their identity.
    needsIsolation:()=>!!(saved||applying||unreadable),
    isCandidate:name=>name===saved?.domain||!!applying&&name===applying||unreadable&&name.endsWith('.duckdns.org'),
    sni(name,callback){
      const entry=current();
      callback(null,entry?.domain===name.toLowerCase()?entry.context:null);
    },
    async start(){
      await prepare();
      if(saved&&!stopped&&!task)launch({action:'check'});
    },
    submit(input){
      if(task||stopped)fail('已有域名操作正在进行，请稍后重试。');
      if(input?.action==='apply'){
        const domain=duckName(input.domain),address=input.address;
        if(!available(address))fail('请选择服务正在监听的内网 IPv4 网卡。');
        if(saved&&(domain!==saved.domain||address!==saved.address))fail('更换域名或网卡前请先停用原配置。');
        if(input.agree!==true)fail('请确认修改解析并接受证书订户协议。');
        const token=input.token===''?saved?.token:input.token;
        if(typeof token!=='string'||!/^[-_a-zA-Z0-9]{16,128}$/.test(token))fail('请填写有效的 DuckDNS Token。');
        return launch({action:'apply',domain,address,token});
      }
      if(!saved||!['check','disable'].includes(input?.action))fail('尚未配置 DuckDNS 或操作无效。');
      return launch({action:input.action});
    },
    async idle(){await task;},
    async close(){stopped=true;clearTimeout(timer);shutdown.abort();await task;}
  };
}

// The maintenance process has its own TLS listener. Never pass settings or
// key bytes to a management response. Re-read on a new DuckDNS handshake.
export function maintenanceDomain(data){
  let last;
  return {
    // This listener has no resident workspace. Route candidate names to an
    // empty TLS context, then match the exact configured name inside sni().
    isCandidate:name=>name.endsWith('.duckdns.org'),
    async sni(name,done){
      name=name.toLowerCase();
      if(!name.endsWith('.duckdns.org'))return done(null,null);
      try{
        const config=await readSaved(data);
        if(config.domain!==name)return done(null,null);
        last=identity(config);
      }catch{last=null;}
      done(null,last?.context||null);
    },
    accepts(socket){
      return !!last&&socket.servername===last.domain&&socket.localAddress===last.address&&
        last.expires>Date.now()&&socket.getCertificate()?.fingerprint256===last.fingerprint;
    }
  };
}
