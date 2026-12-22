#!/usr/bin/env node
// Run in the deployed copy. No administrator rights are needed for diagnosis or export.
import path from 'node:path';
import {homedir} from 'node:os';
import {mkdir,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readDiagnosticStatus,readStatus} from './server-admin.mjs';
import {deploymentKit,diagnoseLan} from './lan-access.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
async function diagnostic(values){
  const folder=values.output?path.dirname(path.resolve(values.output)):path.join(homedir(),'Downloads');
  await mkdir(folder,{recursive:true});
  async function issue(message){
    const file=path.join(folder,'Luojian-LAN-server-'+Date.now()+'.txt');
    await writeFile(file,'\uFEFF[SERVER] '+message+'\r\n',{flag:'wx',mode:0o600});
    console.log(message+'\n报告已保存  '+file);
  }
  let status;
  try{status=await readDiagnosticStatus();}
  catch{return issue('无法读取 Windows 服务器设置，请在安装服务的电脑核对服务配置和读取权限。');}
  const {state,settings:s,runtime:r,adapters}=status;
  if(!s)return issue('此电脑未找到已安装的络简服务。请将工具放在服务器运行。');
  if(!r)return issue('未通过服务器本机 HTTPS 状态检查。服务状态 '+state+'，主端口 '+s.port+'。请检查服务日志、数据目录与证书。');
  if(s.host==='127.0.0.1'||s.host==='::1')return issue('当前只监听本机。请在管理页选择允许局域网访问，或在可信内网运行 enable-lan-ip.cmd。');
  if(r.access?.mode==='domain'){
    try{
      const kit=await deploymentKit(status,r.access.address,r.access.origin);
      if(!r.access.ready)throw Error(r.access.message);
      if(!values.check){
        const output=path.resolve(values.output||path.join(folder,'Luojian-LAN-'+new URL(r.access.origin).hostname+'-'+Date.now()+'.zip'));
        if(path.extname(output).toLowerCase()!=='.zip')throw Error('Invalid ZIP name');
        await writeFile(output,kit.bytes,{flag:'wx',mode:0o600});
        console.log('已生成域名接入包',output);
      }
      return issue('已通过所选网卡核对 '+r.access.origin+' 的 HTTPS 证书和服务。请在访问设备核对域名解析。');
    }catch{return issue('域名接入验证失败，请检查服务器证书、网卡和实际端口。');}
  }
  if(!adapters.length)return issue('未找到内网 IPv4，请确认服务器已连接目标网络。');
  console.log('只读诊断，不修改网络、证书或服务配置。');
  if(r.lanHttp?.url)console.log('同子网浏览器入口  '+r.lanHttp.url);
  adapters.forEach((o,i)=>console.log(`  ${i+1}. ${o.label}  ${o.address}`));
  let item=adapters.find(o=>o.address===(values.address||s.httpAddress));
  if(!values.address&&!item&&adapters.length===1)item=adapters[0];
  if(!item&&!values.address&&process.stdin.isTTY){
    const ui=createInterface({input:process.stdin,output:process.stdout});
    try{item=adapters[Number(await ui.question('请选择同事能访问的网卡编号  '))-1];}finally{ui.close();}
  }
  if(!item)return issue('请选择实际的以太网或 Wi-Fi 地址，可用 --address 指定本机网卡。');
  const {address}=item;
  const port=r.lanPorts?.https?443:r.listenPort||s.port;
  const url=new URL(`https://${address}:${port}`).origin;
  const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(root,'scripts','diagnose-lan.ps1'),
    '-Server','-Address',address,'-ServicePort',String(s.port),'-Url',url,'-CaFile',path.join(s.dataDir,'.tls','local-ca.crt'),'-ReportDirectory',folder];
  if(r.lanHttp?.url&&new URL(r.lanHttp.url).hostname===address)args.push('-HttpUrl',r.lanHttp.url);
  if(s.httpAddress&&!r.lanHttp?.url)args.push('-HttpUnavailable');
  const result=spawnSync(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),args,{stdio:'inherit',windowsHide:true,timeout:90000});
  if(result.status!==0)return issue('诊断未完整执行。请检查内置 CA 证书、PowerShell 策略和脚本文件是否齐全。');
  if(values.check)return;
  try {
    const kit=await deploymentKit(await readDiagnosticStatus(),address,url);
    const output=path.resolve(values.output||path.join(folder,'Luojian-LAN-'+address+'-'+Date.now()+'.zip'));
    if(path.extname(output).toLowerCase()!=='.zip')throw Error('Invalid ZIP name');
    await writeFile(output,kit.bytes,{flag:'wx',mode:0o600});
    console.log('\n已生成可选的 HTTPS 接入和客户端诊断包。IP 直连无需下载。\n'+output);
  }catch{console.warn('未导出可选接入包。请核对 HTTPS 证书、网卡和输出文件。诊断报告已保留。');}
}
async function main(){
  const {values}=parseArgs({options:{check:{type:'boolean'},diagnose:{type:'boolean'},address:{type:'string'},output:{type:'string'}}});
  if(values.diagnose)return diagnostic(values);
  const status=await readStatus();
  const plan=await diagnoseLan(status);
  console.log('服务正在运行  '+plan.domain?'使用域名':'使用内网 IP');
  if(plan.warning)console.warn(plan.warning);
  console.log('服务器本机  '+new URL('https://127.0.0.1:'+(new URL(plan.options[0].url).port||443)).origin);
  if(!plan.publicCertificate)console.log('服务器根证书 SHA-256  '+plan.fingerprint);
  plan.options.forEach((item,i)=>console.log(`  ${i+1}. ${item.label}  ${item.url}`));
  const interactive=!!process.stdin.isTTY&&!values.check&&!values.output;
  const ui=interactive?createInterface({input:process.stdin,output:process.stdout}):null;
  let selected=plan.options.find(o=>o.address===values.address);
  try{
    if(!values.address&&plan.options.length===1)selected=plan.options[0];
    if(!values.address&&!selected&&ui){
      const n=Number(await ui.question('请选择其他电脑能访问的网卡编号，通常是以太网或 Wi-Fi（不要选虚拟网卡）  '));
      if(Number.isInteger(n))selected=plan.options[n-1];
    }
  } finally {ui?.close();}
  if(!selected){
    if(values.check&&!values.address){console.log('多张网卡，请用 --address 指定实际局域网 IPv4 以验证访问。');return;}
    throw Error('未选定正在监听的局域网网卡，请重新运行并选择上面列出的地址。');
  }
  const {address}=selected;
  console.log('验证所选网卡的 HTTPS 连接和站点证书…');
  const kit=await deploymentKit(await readStatus(),address,selected.url);
  if(kit.fingerprint!==plan.fingerprint)throw Error('服务器根证书发生变化，请重新检测。');
  console.log(`已验证络简 ${kit.version}  ${selected.url}`);
  console.log('MCP 连接地址  '+(selected.url+(plan.publicCertificate?'':'/#sha256='+kit.fingerprint)));
  if(!values.check){
    const output=values.output?path.resolve(values.output):path.join(homedir(),'Downloads','Luojian-LAN-'+address+'-'+Date.now()+'.zip');
    if(path.extname(output).toLowerCase()!=='.zip')throw Error('接入包文件名须以 .zip 结尾。');
    await mkdir(path.dirname(output),{recursive:true});
    await writeFile(output,kit.bytes,{flag:'wx',mode:0o600});
    console.log('\n已生成这台服务器的客户端接入包\n'+output);
    console.log('请在 ProjectDesign 插件市场安装或更新「络简 MCP」，使用上方的 MCP 连接地址。');
    console.log('其他电脑解压后运行 setup-browser.cmd。请将上方指纹通过可信渠道单独告知使用者。');
  }
  if(!interactive&&!values.check)return;
  const args=['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',path.join(root,'scripts','connect-browser.ps1'),
    '-Server','-Url',selected.url,'-Address',address,'-CaFile',path.join(status.settings.dataDir,'.tls','local-ca.crt')];
  if(values.check)args.push('-CheckOnly');
  console.log('\n检查服务器本机浏览器接入');
  const result=spawnSync(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),args,{stdio:'inherit',windowsHide:true});
  if(result.status!==0)throw Error('本机浏览器接入尚未完成，请检查以上提示。');
}
main().catch(error=>{
  if(error.code==='ERR_TLS_CERT_ALTNAME_INVALID')console.error('站点证书尚未包含当前 IP 地址。请核对服务配置并重启，再重新检测。');
  else console.error(error.message);
  process.exitCode=1;
});
