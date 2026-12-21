import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {isLanIPv4,lanAddresses,virtualAdapter,validateLanDomain} from '../server/lan-domain.js';
import {checkPublicCA} from './lan-client.mjs';
import {buildClientKit} from './export-lan-client.mjs';

// On some Windows hosts libuv reports only loopback or virtual interfaces.
// Ask the local .NET network stack, never DNS or a remote address service.
let fallback,expires=0;
async function windowsAddresses(){
  if(fallback&&Date.now()<expires)return fallback;
  expires=Date.now()+20000;
  const command=`
    $ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
    $rows=foreach($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()){
      if($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback'){continue}
      foreach($ip in $nic.GetIPProperties().UnicastAddresses){
        if($ip.Address.AddressFamily -eq 'InterNetwork'){
          [pscustomobject]@{label=$nic.Name;address=$ip.Address.ToString()}
        }
      }
    }
    ConvertTo-Json -InputObject @($rows) -Compress`;
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  fallback=promisify(execFile)(exe,['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:3000})
    .then(({stdout})=>JSON.parse(stdout.trim())).catch(()=>[]);
  return fallback;
}

export async function serviceAdapters(interfaces,readFallback=process.platform==='win32'?windowsAddresses:null){
  const entries=lanAddresses('0.0.0.0',interfaces);
  if(readFallback&&!entries.some(o=>!virtualAdapter(o.label)&&isLanIPv4(o.address))){
    try{entries.push(...await readFallback());}catch{}
  }
  const httpsAdapters=lanAddresses('0.0.0.0',Object.groupBy(entries,o=>o.label));
  return {adapters:httpsAdapters.filter(o=>isLanIPv4(o.address)),httpsAdapters};
}

export function connectionPlan({settings:s,runtime,state,adapters},interfaces) {
  if(!s||state!=='running'||!runtime)throw Error('无法读取运行中的络简。请先确认服务已启动、本机 HTTPS 正常且使用内置证书。');
  if(!runtime.mcpCaFingerprint&&!runtime.access?.publicCertificate)throw Error('请确认服务使用内置 HTTPS 证书并已重启。');
  const host=(runtime.listenHost??s.host).replace(/^::ffff:/i,'');
  if(host.startsWith('127.')||host==='::1')throw Error('服务仅在本机监听。请在服务配置中选择“允许局域网访问”，保存并重启。');
  const port=runtime.lanPorts?.https?443:(runtime.listenPort??s.port);
  const candidates=interfaces===undefined&&adapters?adapters:lanAddresses(host,interfaces);
  const options=candidates.filter(item=>isLanIPv4(item.address)&&(['::','0.0.0.0'].includes(host)||host===item.address));
  if(!options.length)throw Error('未找到正在监听的内网 IPv4，请检查网卡、监听范围和服务器地址。');
  const warning=runtime.lanPorts?.httpsError?'HTTPS 443 未能监听，请使用带端口的地址。':'';
  if(runtime.access){
    const {mode,origin,address,ready,publicCertificate,message}=runtime.access;
    if(!ready)throw Error(message||'当前访问入口尚未就绪，请检查证书。');
    const adapter=options.find(o=>o.address===address);
    const domain=mode==='domain'?validateLanDomain(new URL(origin).hostname):undefined;
    if(!adapter||new URL('https://'+(domain||address)+':'+port).origin!==origin||
       s.accessMode&&mode!==s.accessMode||s.accessIp&&address!==s.accessIp||domain&&s.domain!==domain)
      throw Error('运行入口与配置不一致，请核对网卡和端口并重启服务。');
    return {warning,managed:true,publicCertificate,domain,options:[{label:adapter.label,address,url:origin}]};
  }
  return {warning,options:options.map(({label,address})=>({label,address,url:new URL(`https://${address}:${port}`).origin}))};
}

export async function diagnoseLan(status,dependencies={}) {
  const plan=connectionPlan(status,dependencies.interfaces?.());
  if(plan.publicCertificate)return {...plan,fingerprint:status.runtime.access.fingerprint};
  const {fingerprint}=checkPublicCA(await readFile(path.join(status.settings.dataDir,'.tls','local-ca.crt')),status.runtime.mcpCaFingerprint);
  return {...plan,fingerprint};
}

export async function deploymentKit(status,address,expectedUrl) {
  const {options,domain,publicCertificate}=connectionPlan(status);
  const selected=options.find(o=>o.address===address);
  if(!selected||selected.url!==expectedUrl)throw Error('服务地址或所选网卡已改变，请重新检查。');
  const direct=status.runtime?.lanHttp?.url;
  const httpUrl=direct&&new URL(direct).hostname===address?direct:undefined;
  return buildClientKit({url:selected.url,address,domain,publicCertificate,directory:status.settings.dataDir,
    servicePort:status.runtime.listenPort??status.settings.port,httpUrl:domain?undefined:httpUrl});
}
