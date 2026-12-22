#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import {networkInterfaces} from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { packagedMcp } from './install-mcp.mjs';
import { createZipWriter } from '../server/zip.js';
import { publicHttpsOrigin } from '../server/local-tls.js';
import {X509Certificate} from 'node:crypto';
import { isLanIPv4,validateLanDomain } from '../server/lan-domain.js';
import { deviceLaunchers } from './device-launcher.mjs';
import { checkPublicCA, checkServer } from './lan-client.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const entries = [
  'setup-lan-client.bat', 'scripts/lan-client.mjs', 'scripts/install-mcp.mjs',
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

export async function buildClientKit({url,address,domain,publicCertificate,directory,servicePort,httpUrl}) {
  url=publicHttpsOrigin(url);
  const host=new URL(url).hostname;
  const ip=address||host;
  if(!isLanIPv4(ip)||(domain?validateLanDomain(domain)!==host:host!==ip))throw Error('请指定当前服务器的内网 IPv4 和 HTTPS 端口。');
  if(publicCertificate){
    if(!domain?.endsWith('.duckdns.org'))throw Error('请核对公开证书域名。');
    const {version,leaf}=await checkServer(url,null,ip);
    const fingerprint=new X509Certificate(leaf).fingerprint256;
    const notes=['络简域名接入',url,'请直接用浏览器打开上方地址。遇到证书告警请暂停登录。',
      'Windows 使用 Node.js 24，双击 setup-lan-client.bat 安装 MCP。已有插件可将连接地址改为上方地址并重新授权。'].join('\r\n');
    return {version,fingerprint,bytes:await clientArchive({notes,url,paired:url})};
  }
  const {ca,fingerprint}=checkPublicCA(await readFile(path.resolve(directory,'.tls','local-ca.crt')));
  const {version,leaf}=await checkServer(url,ca,ip);
  const paired=publicHttpsOrigin(url,leaf)+'/#sha256='+fingerprint;
  const notes=[
    '络简客户端接入','', '服务器地址  '+url,
    '首次接入请通过可信渠道向管理员核对根证书 SHA-256。看到证书警告时请暂停登录。',
    'Windows 双击 setup-browser.cmd，按提示核对并确认信任。macOS 和 Linux 请让管理员按组织策略配置信任。',
    '已信任后在日常浏览器打开上方地址。也可双击 open-luojian.cmd 或执行 sh open-luojian.sh，使用本机登录名作为默认署名。已有昵称和 WPS 署名不变。',
    '安装 MCP 请使用 Node.js 24，双击 setup-lan-client.bat。MCP 使用上述地址和证书指纹，不改系统信任，首次授权仍需浏览器信任。',
    'Windows 连接失败时运行 diagnose-lan.cmd，诊断结果仅发给管理员。','请勿共享工程密码或会话。'
  ].join('\r\n');
  const bytes=await clientArchive({notes,ip,url,servicePort,httpUrl,paired,ca});
  return {bytes,version,fingerprint};
}

export async function buildGenericMcpKit() {
  const bundle=await packagedMcp();
  const {version}=JSON.parse(bundle.get('third-party/luojian-mcp/.codex-plugin/plugin.json'));
  return clientArchive({bundle,notes:[
    '络简 MCP '+version+' 通用接入包（浏览器授权需使用本次发布的络简服务）','',
    '在可信内网直接填写服务器地址，例如 https://192.168.1.20。也可使用管理员提供的带指纹地址。',
    '安装 Node.js 24 后，双击 setup-lan-client.bat 并粘贴地址。AI 安装请阅读 AI-INSTALL.md。',
    '程序将自动获取并核对服务器公开证书，不修改系统信任。此包不包含任何部署地址、证书或工程凭据。'
  ].join('\r\n')});
}

async function clientArchive({notes,ip,url,servicePort,httpUrl,paired,ca,bundle}) {
  bundle??=await packagedMcp();
  const chunks=[];
  const zip=createZipWriter({writeFile:bytes=>chunks.push(bytes),sync:()=>{}},{maxBytes:12*1024*1024});
  const add = (name,bytes) => zip.add('Luojian-LAN-Client/'+name,bytes,undefined,{executable:name==='open-luojian.sh'});
  for (const name of entries) await add(name,await readFile(path.join(root,name)));
  if(ip){
    for(const name of ['setup-browser.cmd','diagnose-lan.cmd','scripts/diagnose-lan.ps1','scripts/lan-target.ps1','scripts/connect-browser.ps1','scripts/LanCertificateProbe.cs'])
      await add(name,await readFile(path.join(root,name)));
    await add('lan-client-address.txt',ip+'\n');
    const nic=Object.values(networkInterfaces()).flat().find(item=>item.address===ip);
    const prefixLength=nic?.cidr?Number(nic.cidr.split('/')[1]):null;
    const primary=servicePort||Number(new URL(url).port||443);
    await add('lan-network.json',JSON.stringify({servicePort:primary,prefixLength,httpUrl,...(new URL(url).hostname!==ip&&{domain:new URL(url).hostname})})+'\n');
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
  const status=service?await (await import('./server-admin.mjs')).readStatus():null;
  const live=status?.runtime;
  if(live?.access){
    const {deploymentKit}=await import('./lan-access.mjs');
    const {address,origin}=live.access;
    if(values.address&&values.address!==address||values.url&&publicHttpsOrigin(values.url)!==origin)
      throw Error('提供的地址与当前访问方式不一致，请在管理页重新检查。');
    const kit=await deploymentKit(status,address,origin);
    await writeFile(output,kit.bytes,{flag:'wx',mode:0o600});
    console.log('接入包已生成',origin,output);
    return;
  }
  const port=live?.lanPorts?.https?443:(live?.listenPort||service?.Port||process.env.PORT||3210);
  if(!values.url&&!isLanIPv4(values.address))throw Error('请用 --address 指定服务器的内网 IPv4。');
  const url=publicHttpsOrigin(values.url||'https://'+values.address+':'+port);
  const directory=values['data-dir']||service?.DataDir||process.env.DATA_DIR||path.join(root,'data');
  const {bytes,version,fingerprint}=await buildClientKit({url,directory,address:values.address,servicePort:service?.Port});
  await writeFile(output,bytes,{flag:'wx',mode:0o600});
  console.log(`络简 ${version} 接入包：${output}\n地址：${url}`+
    (fingerprint?'\n请通过可信渠道另发根证书 SHA-256：'+fingerprint:'\n已通过公开 HTTPS 证书验证。'));
}

if (process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{ console.error('接入包生成失败：'+error.message); process.exitCode=1; });
