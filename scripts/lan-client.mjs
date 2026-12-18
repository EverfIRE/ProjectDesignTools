#!/usr/bin/env node
// Run on an authorized client. This helper never reads project credentials.
import { installMcp } from './install-mcp.mjs';
import { pairing, downloadServerCA, localServerCA, serverAddress, knownCertificate } from '../third-party/luojian-mcp/dist/server-ca.mjs';
import { X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_LAN_DOMAIN, isLanIPv4 } from '../server/lan-domain.js';
import { publicHttpsOrigin } from '../server/local-tls.js';
import { setupWindowsLocalHttps } from '../server/windows-local-https.js';

export function checkPublicCA(bytes, expected) {
  const ca = new X509Certificate(bytes);
  const fingerprint = ca.fingerprint256.replaceAll(':', '').toLowerCase();
  if (!ca.ca || !ca.verify(ca.publicKey) || bytes.toString().includes('PRIVATE KEY')) {
    throw Error('请只使用服务器提供的公开 local-ca.crt 文件。');
  }
  if (expected && expected.replace(/[:\s]/g, '').toLowerCase() !== fingerprint) throw Error('根证书 SHA-256 与服务器不匹配，已停止。');
  return { ca, fingerprint };
}

export async function checkServer(origin, ca, address, onStage) {
  // Dial the selected adapter before DNS exists. Keep HTTPS Host, SNI and
  // certificate name validation bound to the original domain.
  if (address && !isLanIPv4(address) && address!=='127.0.0.1') throw Error('请使用本机或局域网 IPv4。');
  return new Promise((resolve, reject) => {
    const request = get(origin + '/api/v1/health', {
      ...(address?{family:4,autoSelectFamily:false,
        lookup:(_host,options,done)=>done(null,options.all?[{address,family:4}]:address,4)}:{}),
      ...(ca ? {ca:ca.toString()} : {}), agent: false, rejectUnauthorized: true, signal: AbortSignal.timeout(10000)
    }, response => {
      const leaf = response.socket.getPeerCertificate().raw;
      onStage?.('TLS',leaf);
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        if ((size += chunk.length) > 4096) response.destroy(Error('健康检查响应过大。'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks));
          if (response.statusCode !== 200 || data.ok!==true || typeof data.version !== 'string' ||
            (ca && !new X509Certificate(leaf).verify(ca.publicKey))) throw Error();
          resolve({ leaf, version: data.version });
        } catch { reject(Error('服务或证书与预期不一致，请检查服务器地址。')); }
      });
    });
    if(onStage)request.on('socket',socket=>{
      socket.once('connect',()=>onStage('TCP'));
      socket.once('secureConnect',()=>onStage('TLS',socket.getPeerCertificate()?.raw));
    });
    request.on('error', reject);
  });
}

async function createOnly(filename, bytes) {
  try { await writeFile(filename, bytes, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!(await readFile(filename)).equals(Buffer.from(bytes))) throw Error(`已有不同内容的文件，未覆盖：${filename}`);
  }
}

export async function configureMcp(url, ca, root = path.join(homedir(), '.config', 'luojian-mcp'), isolated = false) {
  if (typeof tls.setDefaultCACertificates !== 'function') throw Error('此版本 Node.js 缺少 caFile 支持，建议使用当前 Node.js 24。');
  const fingerprint = ca.fingerprint256.replaceAll(':', '').toLowerCase();
  const caFile = path.join(root, 'certs', fingerprint + '.crt');
  const config = path.join(root, 'config.json');
  await mkdir(path.dirname(caFile), {recursive:true,mode:0o700});
  await createOnly(caFile, ca.toString() + '\n');
  const profile = JSON.stringify({ url, caFile }, null, 2) + '\n';
  const separate = path.join(root, 'lan-'+new URL(url).hostname+'-'+(new URL(url).port||'443')+'-'+fingerprint.slice(0,12)+'.json');
  if (isolated) {
    await createOnly(separate,profile);
    return {config:separate,existing:false};
  }
  try { await writeFile(config, profile, {flag:'wx',mode:0o600}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Do not read, reuse or transfer the existing profile's password to a new server.
    await createOnly(separate, profile);
    return { config:separate, existing:true };
  }
  return { config, existing:false };
}

// Keep only the independently supplied pin and server origin. The connector
// obtains a fresh public certificate on startup, including after relocation.
export async function configurePairedMcp(origin, fingerprint, root = path.join(homedir(), '.config', 'luojian-mcp')) {
  if (typeof tls.setDefaultCACertificates !== 'function') throw Error('请使用 Node.js 24 安装 MCP。');
  const pin = pairing(origin,fingerprint).fingerprint;
  if (!pin) throw Error('MCP 连接地址缺少 SHA-256 指纹。');
  const url = new URL(origin);
  const config = path.join(root, 'paired-'+url.hostname.replaceAll(':','_')+'-'+(url.port||443)+'-'+pin.slice(0,12)+'.json');
  await mkdir(root,{recursive:true,mode:0o700});
  await createOnly(config,JSON.stringify({url:url.origin,caFingerprint:pin},null,2)+'\n');
  return {config};
}

// Only the verified public listener uses DuckDNS on 443. Explicitly pinned
// LAN profiles retain their existing CA and never switch trust mechanisms.
export function isDuckDnsOrigin(origin) {
  return typeof origin==='string' && /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.duckdns\.org$/.test(origin);
}

export async function diagnoseDomain({domain,address,fingerprint},{resolve=lookup,probe=checkServer,timeoutMs=5000}={}) {
  if(typeof domain!=='string'||!isDuckDnsOrigin('https://'+domain)||!isLanIPv4(address)||
    (fingerprint!==undefined&&(typeof fingerprint!=='string'||!/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint))))
    throw Error('请使用完整的 DuckDNS 域名接入包，核对域名和预期内网网卡。');
  const url='https://'+domain;
  const lines=['域名 '+url+'，预期网卡 '+address+'。结果仅向可信管理员反馈。'];
  async function dns() {
    let timer;
    try {
      const answers=await Promise.race([resolve(domain,{all:true}),new Promise(done=>{
        timer=setTimeout(()=>done([]),timeoutMs);
      })]);
      const ips=[...new Set(answers.map(item=>item.address))];
      if(!ips.length)throw Error();
      return ips.length===1&&ips[0]===address?'[DNS_OK] 系统解析与预期网卡一致。':
        '[DNS_MISMATCH] 当前解析为 '+ips.slice(0,8).join('、')+'。请检查 DNS、代理或 VPN。虚拟代理地址可能仍可访问，以下方域名实测为准。';
    }catch{return '[DNS_FAIL] 系统解析失败或超时，请检查内网 DNS 和代理。';}
    finally{clearTimeout(timer);}
  }
  // The fixed-address probe preserves SNI and HTTP Host. An independent
  // ordinary HTTPS request can still succeed via a virtual DNS address.
  async function health(ip) {
    const result={step:'TCP'};
    try{
      const {version,leaf}=await probe(url,null,ip,(completed,raw)=>{
        result.step=completed==='TCP'?'TLS':'HEALTH';
        if(raw)result.leaf=raw;
      });
      result.step='HEALTH';
      if(leaf)result.leaf=leaf;
      if(typeof version==='string'&&/^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/.test(version))result.version=version;
    }catch{/* Never print an upstream error, URL or response. */}
    if(result.leaf)try{result.cert=new X509Certificate(result.leaf);}catch{}
    return result;
  }
  const [record,direct,normal]=await Promise.all([dns(),health(address),health()]);
  lines.push(record);
  if(!fingerprint)lines.push('[TLS_NO_REFERENCE] 未提供站点证书参考值，只能对照两条路径，无法排除相同的代理。');
  function checkLeaf({cert},mode) {
    if(!cert)lines.push('[TLS_UNVERIFIED] '+mode+' 未读取到站点证书。');
    else if(/Luojian Workspace Local CA/i.test(cert.issuer))
      lines.push('[TLS_LOCAL_CA] '+mode+' 收到了络简本地证书。请暂停登录，核对 DuckDNS 公开证书与 443 监听。');
    else if(fingerprint&&cert.fingerprint256!==fingerprint)
      lines.push('[TLS_DIFFERENT] '+mode+' 站点证书与诊断包不符，请暂停登录并核对代理与签发者。若已续签请重新下载诊断包。');
    else if(direct.cert&&cert.fingerprint256!==direct.cert.fingerprint256)
      lines.push('[TLS_DIFFERENT] 两条路径的站点证书不同，请暂停登录，检查代理、目标地址和签发者。');
    else if(!fingerprint&&!direct.cert)
      lines.push('[TLS_UNVERIFIED] 未能取得直连证书，缺少站点证书参考值。请下载带证书参考值的诊断包。');
    else return true;
    return false;
  }
  if(direct.step==='TCP')lines.push('[TCP_FAIL] 预期网卡 TCP 443 未连接，请检查监听地址、防火墙、访客网和无线隔离。');
  else {
    lines.push('[TCP_OK] 已连接预期网卡 TCP 443。');
    if(direct.step==='TLS')lines.push('[TLS_FAIL] 直连 TLS 握手或证书验证失败，请核对域名、证书链、系统时间和代理。请勿跳过警告。');
    else if(checkLeaf(direct,'网卡直连')) {
      lines.push('[TLS_OK] 直连时 Node.js 已验证域名和证书链。');
      lines.push(direct.version?'[HEALTH_OK] 络简健康接口正常，版本 '+direct.version+'。':
        '[HEALTH_FAIL] 未收到有效的络简健康响应，请核对 443 服务和反向代理。');
    }
  }
  const verified=normal.step==='HEALTH'&&checkLeaf(normal,'域名访问');
  const ok=!!normal.version&&verified;
  lines.push(ok?'[DOMAIN_OK] Node.js 已通过域名访问络简，版本 '+normal.version+'。浏览器仍告警时请检查完整域名、浏览器代理和证书签发者。':
    '[DOMAIN_FAIL] 域名访问未通过 '+(normal.step==='HEALTH'&&!verified?'证书比对':normal.step)+' 检查。请对照直连结果检查 DNS、代理和证书。');
  return {ok,lines};
}

async function configureDomainMcp(origin) {
  const root=path.join(homedir(),'.config','luojian-mcp');
  const previous=knownCertificate(origin,root);
  const pinned=await lstat(previous).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(pinned)throw Error('此域名已有本地证书绑定，已保留旧配置。请与管理员核对域名和证书变更，确认后备份并移走旧绑定再安装。文件为 '+previous);
  const config=path.join(root,'https-'+new URL(origin).hostname+'.json');
  await mkdir(root,{recursive:true,mode:0o700});
  await createOnly(config,JSON.stringify({url:origin},null,2)+'\n');
  return {config};
}

async function main() {
  const { values } = parseArgs({options:{
    url:{type:'string'}, ca:{type:'string'}, fingerprint:{type:'string'},
    mcp:{type:'boolean'}, interactive:{type:'boolean'}, 'trust-windows':{type:'boolean'}, client:{type:'string'}, name:{type:'string'},
    diagnose:{type:'boolean'}
  }});
  if(values.diagnose){
    const target=await readFile(new URL('../domain-check.json',import.meta.url),'utf8');
    const result=await diagnoseDomain(JSON.parse(target));
    console.log(result.lines.join('\n'));
    if(!result.ok)process.exitCode=1;
    return;
  }
  const ui = values.interactive && process.stdin.isTTY ? createInterface({input:process.stdin,output:process.stdout}) : null;
  const ask = async message => (await ui?.question(message))?.trim() || '';
  const yes = async message => /^y(es)?$/i.test(await ask(message + ' [y/N] '));
  try {
    const optional = async file => (await readFile(new URL('../'+file,import.meta.url),'utf8').catch(error=>{
      if(error.code !== 'ENOENT') throw error;
      return '';
    })).trim();
    const suggested=await optional('lan-client-url.txt');
    const paired=values.ca?'':await optional('lan-mcp-url.txt');
    const target=values.url || paired || (values.ca?suggested:'') ||
      await ask('请填写络简服务器地址（如 http://192.168.1.20 或管理员提供的 MCP 连接地址）：') || suggested || `https://${DEFAULT_LAN_DOMAIN}`;
    const {origin,fingerprint:pin}=pairing(await serverAddress(target),values.fingerprint);
    const legacy=values.ca || (!pin && suggested && !paired && !values.url ? fileURLToPath(new URL('../local-ca.crt',import.meta.url)) : null);
    if (values['trust-windows'] && !values.fingerprint && !values.url?.includes('#sha256='))
      throw Error('安装 Windows 系统信任需要管理员单独提供的 --fingerprint 或完整的 --url 配对地址。仅使用 MCP 可去掉 --trust-windows。');
    const publicDomain=!legacy&&!pin&&isDuckDnsOrigin(origin);
    const ca=publicDomain ? null : legacy ? checkPublicCA(await readFile(path.resolve(legacy)),pin).ca
      : pin ? await downloadServerCA(origin,pin) : await localServerCA(origin,{address:target});
    if(!publicDomain&&!ca)throw Error('未找到内置的局域网服务器证书。受信任的外部 HTTPS 服务可直接配置 MCP 的 url。');
    const fingerprint=ca?.fingerprint256.replaceAll(':','').toLowerCase();
    console.log(`服务器：${origin}`+(fingerprint?'\n根证书 SHA-256：'+fingerprint:''));
    if (!pin && legacy) {
      if (!ui || !await yes('请与管理员给出的服务器启动日志核对，指纹完全一致吗？')) throw Error('未确认根证书指纹，没有修改客户端设置。');
    }
    const endpoint=await checkServer(origin, ca).catch(async error=>{
      if(!legacy||!suggested||origin!==publicHttpsOrigin(suggested))throw error;
      const ip=await readFile(new URL('../lan-client-address.txt',import.meta.url),'utf8').then(s=>s.trim(),()=>'');
      if(!isLanIPv4(ip))throw error;
      await checkServer(origin,ca,ip);
      throw Error(`已通过 ${ip} 验证服务器与域名证书，但通过域名访问失败。请先运行 setup-browser.cmd 或设置内网 DNS，让 ${new URL(origin).hostname} 指向 ${ip}。${error.message}`);
    });
    const { leaf, version } = endpoint;
    console.log(`已通过 TLS 校验，络简 ${version}。`);
    if (values['trust-windows'] && process.platform !== 'win32') throw Error('--trust-windows 仅适用于 Windows。');
    if (values['trust-windows']) {
      const trusted = await setupWindowsLocalHttps({publicCertificate:ca.raw,caFingerprint:fingerprint,leaf,ask,explicit:true});
      console.log(trusted ? 'Windows 当前用户已信任此证书。' : '未修改 Windows 证书信任设置。');
    }
    if (values.mcp || (ui && await yes('是否一并安装络简 MCP 并接入 Codex？保留已有连接。'))) {
      const profile = publicDomain ? await configureDomainMcp(origin)
        : legacy ? await configureMcp(origin,ca,undefined,true) : await configurePairedMcp(origin,fingerprint);
      const result = await installMcp(profile,{client:values.client,name:values.name});
      console.log('MCP 连接设置：'+profile.config);
      console.log(result.registered ? '已核实 Codex MCP 注册。请重新打开 Codex 任务。' : 'MCP 已安装，客户端请导入连接文件：'+result.descriptor);
    }
  } finally { ui?.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error('接入失败：' + error.message);
    if (['ENOTFOUND','EAI_AGAIN'].includes(error.code)) console.error('请检查内网 DNS，或按说明在本机添加 hosts 映射。');
    if (error.code === 'ENOENT') console.error('请确认接入包已完整解压，或使用管理员提供的 MCP 连接地址。');
    process.exitCode = 1;
  });
}
