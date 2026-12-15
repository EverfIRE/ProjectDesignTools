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
import { checkPublicCA, checkServer } from './lan-client.mjs';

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

export async function buildClientKit({url,address:ip,directory,servicePort,httpUrl}) {
  url=publicHttpsOrigin(url);
  const host = new URL(url).hostname;
  const domain = !ip && isLanIPv4(host) ? null : validateLanDomain(host);
  if (ip && !isLanIPv4(ip)) {
    throw Error('--address 须为服务器内网 IPv4 地址。');
  }
  const {ca,fingerprint} = checkPublicCA(await readFile(path.resolve(directory,'.tls','local-ca.crt')));
  const {version,leaf} = await checkServer(url,ca,ip);
  const endpoint=new URL(url);
  if(ip)endpoint.hostname=ip;
  const paired=publicHttpsOrigin(endpoint.origin,leaf)+'/#sha256='+fingerprint;
  const notes = [
    '络简客户端接入', '', `服务器地址  ${url}`,
    '首次访问请用当前桌面用户打开本包中的 open-luojian.cmd（Windows），或在本目录执行 sh open-luojian.sh（macOS、Linux）。',
    '启动器向上述 HTTPS 工作空间提交当前电脑的署名，优先使用中文姓名，再用默认浏览器打开。须先确保该地址的证书已受信任。',
    '浏览器保存后可直接打开同地址的工程链接。已有手动昵称和 WPS 账号署名不变。',
    ...(ip ? [`局域网 DNS 记录  ${domain} → ${ip}`, '',
      '正常访问请直接打开上方链接。如打不开，Windows 可运行 diagnose-lan.cmd 生成只读诊断报告。',
      '无统一配置时，可选用 setup-browser.cmd。无需 Node.js。先与管理员单独提供的 SHA-256 核对一致。',
      '依提示处理本机解析、代理和证书信任，使用上方带 https:// 的完整链接。'] : []),
    '', '请仅使用管理员通过可信渠道提供的接入包。安装 MCP 请使用 Node.js 24，双击 setup-lan-client.bat。',
    'MCP 自动连接 '+endpoint.origin+' 获取并验证公开证书，无需配置域名或 Windows 信任。AI 安装请阅读 AI-INSTALL.md。',
    '请勿共享自己的工程密码或会话。详见 docs/LAN_DOMAIN.md。'
  ].join('\r\n');
  const bytes=await clientArchive({notes,ip,url,servicePort,httpUrl,paired,ca});
  return {bytes,version,fingerprint};
}

export async function buildGenericMcpKit() {
  return clientArchive({notes:[
    '络简 MCP 通用接入包（适用于络简 1.24.4 及以上的内置 HTTPS）','',
    '在可信内网直接填写服务器地址，例如 http://192.168.1.20。也可使用管理员提供的带指纹地址。',
    '安装 Node.js 24 后，双击 setup-lan-client.bat 并粘贴地址。AI 安装请阅读 AI-INSTALL.md。',
    '程序将自动获取并核对服务器公开证书，不修改系统信任。此包不包含任何部署地址、证书或工程凭据。'
  ].join('\r\n')});
}

async function clientArchive({notes,ip,url,servicePort,httpUrl,paired,ca}) {
  const bundle=await packagedMcp();
  const chunks=[];
  const zip=createZipWriter({writeFile:bytes=>chunks.push(bytes),sync:()=>{}},{maxBytes:12*1024*1024});
  const add = (name,bytes) => zip.add('Luojian-LAN-Client/'+name,bytes);
  for (const name of entries) await add(name,await readFile(path.join(root,name)));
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
  const url = values.url ? publicHttpsOrigin(values.url) : live?.publicUrl|| (await withLanDomain({
    lan:true, tls:{}, port:Number(service?.Port || process.env.PORT || 3210), publicUrl:process.env.WENSHU_PUBLIC_URL
  })).publicUrl;
  const directory = values['data-dir'] || service?.DataDir || process.env.DATA_DIR || path.join(root,'data');
  const {bytes,version,fingerprint}=await buildClientKit({url,directory,address:values.address,servicePort:values.url?undefined:service?.Port});
  await writeFile(output,bytes,{flag:'wx',mode:0o600});
  console.log(`络简 ${version} 接入包：${output}\n地址：${url}\n请通过可信渠道另发根证书 SHA-256：${fingerprint}`);
}

if (process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{ console.error('接入包生成失败：'+error.message); process.exitCode=1; });
