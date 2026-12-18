import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {Resolver} from 'node:dns/promises';
import path from 'node:path';
import {checkLanDomain,isLanIPv4,lanAddresses,virtualAdapter,validateLanDomain} from '../server/lan-domain.js';
import {checkPublicCA} from './lan-client.mjs';
import {assertLocalKitAllowed,buildClientKit,verifiedDomainUrl} from './export-lan-client.mjs';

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
  if(!s.enabled&&!runtime.mcpCaFingerprint)throw Error('请升级并重启服务，或启用局域网域名。');
  const host=(runtime.listenHost??s.host).replace(/^::ffff:/i,'');
  if(host.startsWith('127.')||host==='::1')throw Error('服务仅在本机监听。请在服务配置中选择“允许局域网访问”，保存并重启。');
  const domain=s.enabled?validateLanDomain(s.domain).toLowerCase():null;
  const port=runtime.lanPorts?.https?443:(runtime.listenPort??s.port);
  const url=domain?new URL(`https://${domain}:${port}`).origin:null;
  if(domain&&runtime.publicUrl!==url)throw Error('正在运行的地址与配置不一致。请核实环境变量、域名、端口，并重启服务。');
  const candidates=interfaces===undefined&&adapters?adapters:lanAddresses(host,interfaces);
  const options=candidates.filter(item=>isLanIPv4(item.address)&&(['::','0.0.0.0'].includes(host)||host===item.address));
  if(!options.length)throw Error('未找到正在监听的内网 IPv4，请检查网卡、监听范围和服务器地址。');
  const warning=runtime.lanPorts?.httpsError?'HTTPS 443 未能监听，当前保留原端口。请检查占用，或由现有反向代理接入。':
    runtime.lanPorts?.redirectError?'请使用带 https:// 的完整地址；HTTP 自动跳转未启用。':
    !runtime.lanPorts&&s.standardPorts!==false&&port!==443?'当前服务仍使用原端口。更新后请重启服务，再生成接入包。':'';
  return {domain,url,warning,options:options.map(({label,address})=>({label,address,url:new URL(`https://${address}:${port}`).origin}))};
}

// The OS resolver can succeed via a local hosts entry. Query A records
// separately, so its result is never mistaken for LAN-wide availability.
async function dnsRecords(domain,{resolveDns,timeoutMs=2200}) {
  const dns=resolveDns?null:new Resolver({timeout:timeoutMs,tries:1});
  let timer;
  try {
    return await Promise.race([
      resolveDns?resolveDns(domain):dns.resolve4(domain+'.'),
      new Promise(done=>{timer=setTimeout(()=>done(null),timeoutMs);}),
    ]);
  } catch(error){return ['ENODATA','ENOTFOUND'].includes(error.code)?[]:null;}
  finally{clearTimeout(timer);dns?.cancel();}
}

export async function diagnoseLan(status,dependencies={}) {
  const plan=connectionPlan(status,dependencies.interfaces?.());
  const {fingerprint}=checkPublicCA(await readFile(path.join(status.settings.dataDir,'.tls','local-ca.crt')),status.runtime.mcpCaFingerprint);
  if(!plan.domain)return {...plan,fingerprint,addresses:[],matches:false,dnsAddresses:null};
  const [{matches,addresses},dnsAddresses]=await Promise.all([
    checkLanDomain({...status.settings,host:status.runtime.listenHost??status.settings.host,domain:plan.domain},{
      interfaces:status.adapters?()=>Object.groupBy(status.adapters,o=>o.label):undefined,...dependencies
    }),
    dnsRecords(plan.domain,dependencies)
  ]);
  for(const item of plan.options){
    item.dnsMatches=!!dnsAddresses?.length&&dnsAddresses.every(address=>address===item.address);
  }
  return {...plan,addresses,matches,dnsAddresses,fingerprint};
}

export async function deploymentKit(status,address,expectedUrl) {
  const {url,options}=connectionPlan(status);
  const selected=options.find(o=>o.address===address);
  const domainUrl=verifiedDomainUrl(status.runtime,address);
  if(!selected||(domainUrl||url)!==expectedUrl)throw Error('服务地址或所选网卡已改变，请重新检查。');
  if(domainUrl)return buildClientKit({url:domainUrl,address,publicDomain:true});
  assertLocalKitAllowed(status.runtime,address,url);
  if(!url)return buildClientKit({url:selected.url,directory:status.settings.dataDir});
  const direct=status.runtime?.lanHttp?.url;
  const httpUrl=direct&&new URL(direct).hostname===address?direct:undefined;
  return buildClientKit({url,address,directory:status.settings.dataDir,servicePort:status.runtime.listenPort??status.settings.port,httpUrl});
}
