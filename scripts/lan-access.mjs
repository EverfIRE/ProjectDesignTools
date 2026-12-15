import {readFile} from 'node:fs/promises';
import {Resolver} from 'node:dns/promises';
import path from 'node:path';
import {checkLanDomain,isLanIPv4,lanAddresses,validateLanDomain} from '../server/lan-domain.js';
import {checkPublicCA} from './lan-client.mjs';
import {buildClientKit} from './export-lan-client.mjs';

export function connectionPlan({settings:s,runtime,state},interfaces) {
  if(!s||state!=='running'||!runtime)throw Error('无法读取运行中的络简。请先确认服务已启动、本机 HTTPS 正常且使用内置证书。');
  if(!s.enabled&&!runtime.mcpCaFingerprint)throw Error('请升级并重启服务，或启用局域网域名。');
  if(s.host==='127.0.0.1'||s.host==='::1')throw Error('服务仅在本机监听。请在服务配置中选择“允许局域网访问”，保存并重启。');
  const domain=s.enabled?validateLanDomain(s.domain).toLowerCase():null;
  const port=runtime.lanPorts?.https?443:s.port;
  const url=domain?new URL(`https://${domain}:${port}`).origin:null;
  if(domain&&runtime.publicUrl!==url)throw Error('正在运行的地址与配置不一致。请核实环境变量、域名、端口，并重启服务。');
  const options=lanAddresses(s.host,interfaces).filter(item=>isLanIPv4(item.address));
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
    checkLanDomain({...status.settings,domain:plan.domain},dependencies),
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
  if(!selected||url!==expectedUrl)throw Error('服务地址或所选网卡已改变，请重新检查。');
  if(!url)return buildClientKit({url:selected.url,directory:status.settings.dataDir});
  const direct=status.runtime?.lanHttp?.url;
  const httpUrl=direct&&new URL(direct).hostname===address?direct:undefined;
  return buildClientKit({url,address,directory:status.settings.dataDir,servicePort:status.settings.port,httpUrl});
}
