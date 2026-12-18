#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import {networkInterfaces} from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { packagedMcp } from './install-mcp.mjs';
import { createZipWriter } from '../server/zip.js';
import { publicHttpsOrigin } from '../server/local-tls.js';
import { withLanDomain, validateLanDomain, isLanIPv4 } from '../server/lan-domain.js';
import { deviceLaunchers } from './device-launcher.mjs';
import { checkPublicCA, checkServer, isDuckDnsOrigin } from './lan-client.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const entries = [
  'setup-lan-client.bat', 'scripts/lan-client.mjs', 'scripts/install-mcp.mjs', 'scripts/set-lan-host.ps1',
  'server/lan-domain.js', 'server/windows-local-https.js', 'server/local-tls.js', 'docs/LAN_DOMAIN.md', 'docs/WINDOWS_SERVICE.md'
];

export async function installedService() {
  if(process.platform!=='win32'||!process.env.ProgramFiles)return null;
  const file=path.join(process.env.ProgramFiles,'LuojianWorkspaceService','service.json');
  try{
    const service=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
    return path.resolve(service.Root).toLowerCase()===path.resolve(root).toLowerCase()?service:null;
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}

export function verifiedDomainUrl(runtime, address) {
  const state=runtime?.duckdns;
  if(!state?.url || (address!==undefined && state.address!==address))return '';
  if(!isLanIPv4(state.address)||!isDuckDnsOrigin(state.url)||state.domain&&state.url!=='https://'+state.domain)
    throw Error('DuckDNS 域名或网卡已变化，请重新检测。');
  return state.url;
}

export function assertLocalKitAllowed(runtime,address,url) {
  const duck=runtime?.lanDomainTarget||runtime?.duckdns;
  if(!runtime?.lanDomainTarget&&!duck?.configured&&!duck?.url)return;
  const name=duck.domain || (duck.url&&new URL(duck.url).hostname);
  if(!address||address===duck.address||url&&new URL(url).hostname===name)
    throw Error('该网卡或域名已配置 DuckDNS。请先下载域名诊断包，待 443 和域名验证通过后再生成接入包。');
}

const diagnosticLaunch = [
  '@echo off','setlocal EnableExtensions DisableDelayedExpansion','chcp 65001 >nul',
  '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0scripts\\diagnose-domain.ps1"',
  'set "RESULT=%ERRORLEVEL%"','pause','exit /b %RESULT%','',
].join('\r\n');

async function includeDomainCheck(add,domain,address,fingerprint) {
  if(typeof domain!=='string'||!isDuckDnsOrigin('https://'+domain)||!isLanIPv4(address))throw Error('请核对 DuckDNS 域名和内网 IPv4。');
  if(fingerprint!==undefined&&(typeof fingerprint!=='string'||!/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint)))
    throw Error('诊断用的站点证书 SHA-256 格式不正确。');
  await add('diagnose-domain.cmd',diagnosticLaunch);
  await add('scripts/diagnose-domain.ps1',await readFile(path.join(root,'scripts/diagnose-domain.ps1')));
  await add('domain-check.json',JSON.stringify({domain,address,fingerprint})+'\n');
}

// The affected PC must be able to run this even if the server cannot verify
// its own DNS or HTTPS listener. Only include the fixed target and checker.
export async function buildDomainDiagnosticKit({domain,address,fingerprint}) {
  const chunks=[];
  const zip=createZipWriter({writeFile:bytes=>chunks.push(bytes),sync:()=>{}},{maxBytes:128*1024});
  const add=(name,bytes)=>zip.add('Luojian-Domain-Check/'+name,bytes);
  await includeDomainCheck(add,domain,address,fingerprint);
  await add('diagnose-domain.sh',`#!/bin/sh
set -- '${domain}' '${address}' '${fingerprint||''}'
`+await readFile(path.join(root,'scripts/diagnose-domain.sh'),'utf8'));
  await add('README.txt','\uFEFF'+[
    '请在无法访问的 Windows 电脑上解压整个文件夹，双击 diagnose-domain.cmd。无需安装软件或申请管理员权限。',
    'macOS 或 Linux 在解压目录打开终端，运行 sh diagnose-domain.sh。证书比对需要支持 certs 输出的 curl 和 openssl。',
    '工具检查指定网卡 443 的证书和络简健康接口，并单独检查域名访问。Windows 还会列出系统解析结果。不修改网络设置或信任列表。',
    '检查结果仅在窗口内显示。结果含域名和内网地址，请只向可信管理员反馈。',
    '仅在确认来源可信时运行。若系统安全策略阻止运行，请联系管理员。遇到证书警告请暂停登录。',
    fingerprint?'诊断会比对下载时的站点证书 SHA-256，仅作本次排查参考，不写入系统信任。证书续签后请重新下载诊断包。':
      '此包无服务器证书参考值。可比对两条访问路径的站点证书，无法排除两条路径均经过同一代理。',
    'TLS_LOCAL_CA、TLS_DIFFERENT 或 TLS_UNVERIFIED 表示尚未确认目标站点证书。请暂停登录，核对服务端证书、代理和签发者，再用新诊断包复测。',
    '同一内网使用 Clash Verge 或 Mihomo 时，可查看 Clash-Verge.txt。诊断本身不会修改代理规则。'
  ].join('\r\n'));
  await add('Clash-Verge.txt','\uFEFF'+[
    '仅用于允许访问公司内网的设备。受管理的配置请交给网络管理员。',
    '先确认服务器网卡仍是 '+address+'。只访问 https://'+domain+'/ ，不要把浏览器地址改成 IP。',
    '在 Clash Verge 中使用规则模式。右键当前订阅，选择「编辑规则」，将以下两条放在前置规则最上方。保留其他规则。',
    '', 'DOMAIN,'+domain+',DIRECT','IP-CIDR,'+address+'/32,DIRECT,no-resolve','',
    '保存并应用，关闭该站点的旧连接再打开完整链接。在连接记录中核对完整域名、目标地址和出站链是否命中 DIRECT，重新运行诊断。',
    '198.18 开头的虚拟地址可能是正常的 Fake-IP。若域名访问成功，无需改 DNS。',
    '若 DIRECT_OK 或 HEALTH_OK 通过但 DOMAIN_FAIL，请核对内网 DNS 对该域名的 A 记录、代理解析和浏览器安全 DNS。',
    'DIRECT 规则只选择出站路径。若解析到错误地址，请让网管检查 Mihomo 的上游 DNS 和该域名的 hosts 映射。',
    '仅当 DNS 解析失败且网管确认服务器使用固定内网地址时，可在 Mihomo 配置的顶层 hosts 合并以下映射。已有 hosts 时只追加缩进的那一行，保留其他设置，不改系统 hosts。',
    '', 'hosts:', '  "'+domain+'": "'+address+'"','',
    '若出现 TLS_LOCAL_CA、TLS_DIFFERENT 或 TLS_UNVERIFIED，请暂停登录。证书续签后请重新下载诊断包。',
    '若 TCP 443 不通，请根据 ROUTE 检查 TUN、网卡、网络隔离及服务器防火墙。若证书告警，暂停登录并核对证书。',
    '恢复时删除上面两条新增规则和可选映射。服务器换地址时同步撤销旧映射和旧 /32 规则，再核对新地址。',
    'https://www.clashverge.dev/guide/rules.html',
    'https://wiki.metacubex.one/config/rules/',
    'https://wiki.metacubex.one/config/dns/hosts/'
  ].join('\r\n'));
  await zip.finish();
  return Buffer.concat(chunks);
}

export async function buildClientKit({url,address:ip,directory,servicePort,httpUrl,publicDomain=false}) {
  url=publicHttpsOrigin(url);
  const host = new URL(url).hostname;
  const domain = !ip && isLanIPv4(host) ? null : validateLanDomain(host);
  if (ip && !isLanIPv4(ip)) {
    throw Error('--address 须为服务器内网 IPv4 地址。');
  }
  if(publicDomain&&!isDuckDnsOrigin(url))throw Error('请使用已验证的 DuckDNS 域名。');
  const {ca,fingerprint} = publicDomain ? {fingerprint:''}
    : checkPublicCA(await readFile(path.resolve(directory,'.tls','local-ca.crt')));
  const {version,leaf} = await checkServer(url,ca,ip);
  const endpoint=new URL(url);
  // The selected address is a verification route only for public HTTPS.
  // Neither the launchers nor MCP should inherit it as a second identity.
  const localAddress=publicDomain?undefined:ip;
  if(localAddress)endpoint.hostname=localAddress;
  const paired=publicDomain ? url : publicHttpsOrigin(endpoint.origin,leaf)+'/#sha256='+fingerprint;
  const notes = [
    '络简客户端接入', '', `服务器地址  ${url}`,
    '首次访问请用当前桌面用户打开本包中的 open-luojian.cmd（Windows），或在本目录执行 sh open-luojian.sh（macOS、Linux）。',
    '启动器向上述 HTTPS 工作空间提交当前电脑的署名，优先使用中文姓名，再用默认浏览器打开。须先确保该地址的证书已受信任。',
    '浏览器保存后可直接打开同地址的工程链接。已有手动昵称和 WPS 账号署名不变。',
    ...(localAddress ? [`局域网 DNS 记录  ${domain} → ${localAddress}`, '',
      '正常访问请直接打开上方链接。如打不开，Windows 可运行 diagnose-lan.cmd 生成只读诊断报告。',
      '无统一配置时，可选用 setup-browser.cmd。无需 Node.js。先与管理员单独提供的 SHA-256 核对一致。',
      '依提示处理本机解析、代理和证书信任，使用上方带 https:// 的完整链接。'] : []),
    '', '请仅使用管理员通过可信渠道提供的接入包。安装 MCP 请使用 Node.js 24，双击 setup-lan-client.bat。',
    publicDomain ? '浏览器和 MCP 使用同一个 HTTPS 域名，按公开证书链验证。无需安装本地根证书。'
      : 'MCP 自动连接 '+endpoint.origin+' 获取并验证公开证书。首次授权还需浏览器信任服务器的 HTTPS 证书，详见 AI-INSTALL.md。',
    ...(publicDomain&&ip?['无法访问时，在受影响的 Windows 设备双击 diagnose-domain.cmd 只读检测。其他系统使用 node scripts/lan-client.mjs --diagnose。结果含内网地址，请仅向可信管理员反馈。']:[]),
    '请勿共享自己的工程密码或会话。详见 docs/LAN_DOMAIN.md。'
  ].join('\r\n');
  const bytes=await clientArchive({notes,ip:localAddress,url,servicePort,httpUrl,paired,ca,checkAddress:publicDomain?ip:undefined});
  return {bytes,version,fingerprint};
}

export async function buildGenericMcpKit() {
  return clientArchive({notes:[
    '络简 MCP 1.0.4 通用接入包（浏览器授权需使用本次发布的络简服务）','',
    '在可信内网直接填写服务器地址，例如 http://192.168.1.20。也可使用管理员提供的带指纹地址。',
    '安装 Node.js 24 后，双击 setup-lan-client.bat 并粘贴地址。AI 安装请阅读 AI-INSTALL.md。',
    '程序将自动获取并核对服务器公开证书，不修改系统信任。此包不包含任何部署地址、证书或工程凭据。'
  ].join('\r\n')});
}

async function clientArchive({notes,ip,url,servicePort,httpUrl,paired,ca,checkAddress}) {
  const bundle=await packagedMcp();
  const chunks=[];
  const zip=createZipWriter({writeFile:bytes=>chunks.push(bytes),sync:()=>{}},{maxBytes:12*1024*1024});
  const add = (name,bytes) => zip.add('Luojian-LAN-Client/'+name,bytes);
  for (const name of entries) await add(name,await readFile(path.join(root,name)));
  if(checkAddress)await includeDomainCheck(add,new URL(url).hostname,checkAddress);
  if(ip){
    for(const name of ['setup-browser.cmd','diagnose-lan.cmd','scripts/diagnose-lan.ps1','scripts/lan-target.ps1','scripts/connect-browser.ps1','scripts/LanCertificateProbe.cs'])
      await add(name,await readFile(path.join(root,name)));
    await add('lan-client-address.txt',ip+'\n');
    const nic=Object.values(networkInterfaces()).flat().find(item=>item.address===ip);
    const prefixLength=nic?.cidr?Number(nic.cidr.split('/')[1]):null;
    const primary=servicePort||Number(new URL(url).port||443);
    await add('lan-network.json',JSON.stringify({servicePort:primary,prefixLength,httpUrl})+'\n');
  }
  for (const [name,data] of bundle) await add(name,data);
  await add('AI-INSTALL.md',await readFile(path.join(root,'docs','AI-INSTALL.md')));
  await add('package.json','{"private":true,"type":"module"}\n');
  await add('连接说明.txt','\uFEFF'+notes+'\r\n');
  if (paired) {
    const {windows,unix}=deviceLaunchers(url);
    await add('open-luojian.cmd',windows);
    await add('open-luojian.sh',unix);
    await add('lan-client-url.txt',url+'\n');
    await add('lan-mcp-url.txt',paired+'\n');
    // Only the optional browser helper needs a public certificate file.
    if(ip)await add('local-ca.crt',ca.toString()+'\n');
  }
  await zip.finish();
  return Buffer.concat(chunks);
}

async function main() {
  const {values} = parseArgs({options:{
    url:{type:'string'}, 'data-dir':{type:'string'}, address:{type:'string'}, output:{type:'string'},generic:{type:'boolean'}
  }});
  const output = path.resolve(values.output || 'Luojian-LAN-Client.zip');
  if (path.extname(output).toLowerCase() !== '.zip') throw Error('请指定新的 .zip 文件名。');
  if (values.generic) {
    await writeFile(output,await buildGenericMcpKit(),{flag:'wx',mode:0o600});
    console.log('MCP 通用接入包已生成 '+output);
    return;
  }
  const service=await installedService();
  const live=service&&!values.url?(await (await import('./server-admin.mjs')).readStatus()).runtime:null;
  const domainUrl=verifiedDomainUrl(live,values.address);
  const url = values.url ? publicHttpsOrigin(values.url) : domainUrl || live?.publicUrl|| (await withLanDomain({
    lan:true, tls:{}, port:Number(service?.Port || process.env.PORT || 3210), publicUrl:process.env.WENSHU_PUBLIC_URL
  })).publicUrl;
  const directory = values['data-dir'] || service?.DataDir || process.env.DATA_DIR || path.join(root,'data');
  if(!domainUrl)assertLocalKitAllowed(live,values.address,url);
  const {bytes,version,fingerprint}=await buildClientKit({url,directory,address:values.address|| (domainUrl?live.duckdns.address:undefined),
    publicDomain:!!domainUrl||!!values.url&&isDuckDnsOrigin(url),servicePort:values.url?undefined:service?.Port});
  await writeFile(output,bytes,{flag:'wx',mode:0o600});
  console.log(`络简 ${version} 接入包：${output}\n地址：${url}`+
    (fingerprint?'\n请通过可信渠道另发根证书 SHA-256：'+fingerprint:'\n已通过公开 HTTPS 证书验证。'));
}

if (process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{ console.error('接入包生成失败：'+error.message); process.exitCode=1; });
