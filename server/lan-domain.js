import { readFile } from 'node:fs/promises';
import {join} from 'node:path';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const configFile = new URL('../lan.config.json', import.meta.url);

export async function readConfiguration(file=configFile) {
  let body;
  try { body = await readFile(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  let config;
  try { config = JSON.parse(body.replace(/^\uFEFF/, '')); } catch {}
  if (!config || Array.isArray(config) || typeof config !== 'object' ||
      Object.keys(config).some(key => !['domain','accessMode','accessIp','enabled','standardPorts','httpAddress'].includes(key)) ||
      (config.httpAddress !== undefined && config.httpAddress !== '' && !isLanIPv4(config.httpAddress)) ||
      (config.standardPorts !== undefined && typeof config.standardPorts !== 'boolean') ||
      (config.enabled !== undefined && typeof config.enabled !== 'boolean') ||
      (config.domain !== undefined && typeof config.domain !== 'string')) {
    throw Error('lan.config.json 配置错误，请参考 examples/lan.config.json。');
  }
  return config;
}

export function validateLanDomain(value){
  const name=typeof value==='string'?value.trim().replace(/\.$/,'').toLowerCase():'';
  if(name.length>253||!name.includes('.')||isIP(name)||name.endsWith('.localhost')||
     !name.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))||
     !/[a-z]/.test(name.split('.').at(-1))||URL.parse('https://'+name)?.hostname!==name)
    throw Error('请填写完整域名，不含协议、端口或路径。');
  return name;
}

// Windows keeps the choice in the service record. Older releases reject new
// keys in lan.config.json, so that file must remain readable on rollback.
export async function managedEntry(base=process.env.ProgramFiles){
  if(!base)return;
  try{
    const file=join(base,'LuojianWorkspaceService','service.json');
    return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')).WorkspaceEntry;
  }catch(error){if(error.code!=='ENOENT')throw error;}
}

// Only a deliberate mode selection can reactivate a saved hostname.
export function accessSettings(config={}){
  const {accessMode='ip',accessIp=''}=config;
  if(!['ip','domain'].includes(accessMode)||typeof accessIp!=='string'||accessIp&&!isLanIPv4(accessIp))
    throw Error('请选择内网 IP 或域名，并核对服务器网卡。');
  const domain=config.accessMode&&config.domain?validateLanDomain(config.domain):'';
  if(accessMode==='domain'&&!domain)throw Error('域名模式需要填写完整域名。');
  return {accessMode,accessIp,domain};
}

export function resolveAccess(config,host,interfaces){
  const settings=accessSettings(config);
  if(host==='127.0.0.1'||host==='::1')return {mode:'ip',address:'127.0.0.1',hostname:'127.0.0.1'};
  const ips=lanAddresses(host,interfaces).map(o=>o.address).filter(isLanIPv4);
  const address=settings.accessIp||ips[0];
  if(!address&&settings.accessMode==='ip'&&['::','0.0.0.0'].includes(host))
    return {mode:'ip',address:'127.0.0.1',hostname:'127.0.0.1'};
  if(!address||!ips.includes(address))return null;
  return {mode:settings.accessMode,address,hostname:settings.accessMode==='domain'?settings.domain:address,
    alias:settings.domain||undefined};
}

export async function withLanSettings(options,file = configFile) {
  if (options.lan === false || options.port === 0 || !options.tls) return options;
  const config = await readConfiguration(file) || {};
  if(options.service)Object.assign(config,await managedEntry());
  const shared = options.host==='0.0.0.0'||options.host==='::'||isLanIPv4(options.host);
  const standardPorts=shared && !options.publicUrl && (config.standardPorts ??
    options.standardPorts ?? !!(options.service || options.lan || config.enabled));
  const managed=!options.publicUrl&&(options.service||config.accessMode!==undefined);
  const access=managed?resolveAccess(config,options.host):undefined;
  return {...options,standardPorts,...(managed&&{access,accessMode:config.accessMode||'ip'}),
    ...(config.httpAddress&&{httpAddress:config.httpAddress})};
}

export function isLanIPv4(address) {
  return isIP(address)===4 && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(address);
}

export function virtualAdapter(label) {
  return /virtual|vethernet|vmware|hyper-v|docker|wsl|vpn|tunnel|wireguard|tailscale|zerotier|^utun|^tun\d|^tap\d|虚拟/i.test(label);
}

export function lanAddresses(host, interfaces) {
  if (interfaces === undefined) {
    try { interfaces = networkInterfaces(); } catch { return []; }
  }
  const bound = host?.replace(/^::ffff:/i, '');
  const addresses = [];
  for (const [label, entries] of Object.entries(interfaces ?? {})) {
    for (const entry of entries ?? []) {
      if (!entry || entry.internal) continue;
      const address = entry.address?.replace(/^::ffff:/i, '');
      if (isIP(address) !== 4 || /^(0\.|127\.|169\.254\.)/.test(address) || parseInt(address,10) >= 224) continue;
      if (bound !== '0.0.0.0' && bound !== '::' && bound !== address) continue;
      addresses.push({ address, label });
    }
  }
  const rank = item => Number(virtualAdapter(item.label))*2 + Number(!isLanIPv4(item.address));
  const seen = new Set();
  return addresses.sort((a,b)=>rank(a)-rank(b)).filter(({address})=>!seen.has(address) && seen.add(address));
}
