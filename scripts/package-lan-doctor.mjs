#!/usr/bin/env node
// Build a self-contained diagnostic without loading the installed server's JS.
// The only data copied on site into an optional client kit is the verified
// public root, active address and connection metadata.
import {build} from 'esbuild';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {APP_VERSION} from '../public/core/app-version.js';
import {createZipWriter} from '../server/zip.js';
import {bundleAcme} from './bundle-acme.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const {metafile}=await build({absWorkingDir:root,entryPoints:['scripts/repair-lan.mjs'],bundle:true,
  format:'esm',platform:'node',external:['./acme.cjs'],treeShaking:false,metafile:true,write:false});
const modules=Object.keys(metafile.inputs);
const clientModules=new Set(['public/computer-name.js','public/vendor/markdown/marked.esm.js']);
if(modules.some(f=>!clientModules.has(f)&&!/^(?:server|public\/core|scripts)\/[a-zA-Z0-9-]+\.m?js$/.test(f)))throw Error('诊断依赖中出现未审核路径。');
const files=[...modules,'diagnose-lan.cmd','scripts/diagnose-lan.ps1','scripts/lan-target.ps1',
  'scripts/connect-browser.ps1','scripts/LanCertificateProbe.cs',
  'setup-browser.cmd','docs/AI-INSTALL.md','docs/LAN_DOMAIN.md','docs/WINDOWS_SERVICE.md',
  'public/vendor/markdown/LICENSE','LICENSE','THIRD_PARTY_NOTICES.md'];
const chunks=[];
const writer=createZipWriter({writeFile:b=>chunks.push(b),sync:()=>{}},{maxBytes:12*1024*1024});
const add=(name,bytes)=>writer.add('Luojian-LAN-Diagnostics/'+name,bytes);
for(const name of files)await add(name,await readFile(path.join(root,name)));
await add('server/acme.cjs',await bundleAcme(root));
await add('package.json','{"type":"module","private":true}\n');
await add('使用说明.txt','\uFEFF'+[
  '络简局域网诊断 '+APP_VERSION,'',
  '在安装络简 Windows 服务的电脑解压到独立目录，双击 diagnose-lan.cmd，选择同事能访问的网卡。',
  '无需覆盖程序或重启服务。报告保存在当前用户的“下载”目录，文件名为 Luojian-LAN-server-*.txt。',
  '报告含所选内网 IP和公开证书指纹，反馈前请确认可以分享。工具不上传报告。',
  '当 HTTPS 地址可验证时还可生成可选的接入包，包中 diagnose-lan.cmd 可在其他 Windows 电脑排查。',
  'IP 直连用户不用安装任何程序。启用 IP 直连需要在服务器升级到 1.24.3 并使用 enable-lan-ip.cmd。'
].join('\r\n'));
await writer.finish();
const bytes=Buffer.concat(chunks);
const output=path.join(root,'dist','LuojianLAN_Diagnostics_v'+APP_VERSION+'.zip');
await mkdir(path.dirname(output),{recursive:true});
await writeFile(output,bytes);
const sha=createHash('sha256').update(bytes).digest('hex');
await writeFile(output+'.sha256',sha+'  '+path.basename(output)+'\n');
console.log(path.basename(output),bytes.length,sha);
