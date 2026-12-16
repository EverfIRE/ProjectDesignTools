import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { publicHttpsOrigin } from './local-tls.js';

export const DEFAULT_LAN_DOMAIN = 'luojian.Project.home';
const configFile = new URL('../lan.config.json', import.meta.url);

async function readConfiguration(file) {
  let body;
  try { body = await readFile(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  let config;
  try { config = JSON.parse(body.replace(/^\uFEFF/, '')); } catch {}
  if (!config || Array.isArray(config) || typeof config !== 'object' ||
      Object.keys(config).some(key => !['domain', 'enabled','standardPorts','httpAddress'].includes(key)) ||
      (config.httpAddress !== undefined && config.httpAddress !== '' && !isLanIPv4(config.httpAddress)) ||
      (config.standardPorts !== undefined && typeof config.standardPorts !== 'boolean') ||
      (config.enabled !== undefined && typeof config.enabled !== 'boolean') ||
      (config.domain !== undefined && typeof config.domain !== 'string')) {
    throw Error('lan.config.json 配置错误，请参考 examples/lan.config.json。');
  }
  return config;
}

export function validateLanDomain(value) {
  const name = value.trim().replace(/\.$/, '');
  if (name.length > 253 || !name.includes('.') || isIP(name) ||
      !name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ||
      !/[a-z]/i.test(name.split('.').at(-1))) {
    throw Error('局域网域名应为完整 DNS 名称，不含协议、端口或路径。');
  }
  return name;
}

// Only the server administrator can enable this mode. No project data, request
// headers or client-provided values are used to select an HTTPS origin.
export async function withLanDomain(options, env = process.env, file = configFile) {
  if (options.lan === false) return options;
  const configured = env.WENSHU_LAN_DOMAIN?.trim();
  // Ephemeral preview ports have no stable share URL. Keep previews isolated
  // from the deployment beside them unless LAN mode was explicitly requested.
  if (options.port === 0 && !options.lan && !configured) return options;
  const config = await readConfiguration(file);
  if(config?.httpAddress && options.tls)options={...options,httpAddress:config.httpAddress};
  if (!options.lan && !configured && (!config || config.enabled === false)) return options;
  if (!options.tls) throw Error('局域网域名模式需要 HTTPS，请取消 --http 和 WENSHU_HTTP=1，或使用 --no-lan。');
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw Error('局域网域名模式需要固定端口（1–65535）。');
  }
  const domain = validateLanDomain(configured || (config?.domain ?? DEFAULT_LAN_DOMAIN));
  const publicUrl = new URL(`https://${domain}:${options.port}`).origin;
  if (options.publicUrl && publicHttpsOrigin(options.publicUrl) !== publicUrl) {
    throw Error(`局域网地址 ${publicUrl} 与 WENSHU_PUBLIC_URL 冲突，请统一地址或使用 --no-lan。`);
  }
  const names = [options.tls.names, domain].filter(Boolean).join(',');
  // The stock container publishes only its configured port. Do not advertise
  // a port solely because WENSHU_LAN_DOMAIN is set inside that container.
  const preferStandard = config?.standardPorts ?? options.standardPorts ?? !!(options.service || options.lan || config);
  const standardPorts = !options.publicUrl && preferStandard;
  return { ...options, lan: true, domain, publicUrl, standardPorts, tls: { ...options.tls, names } };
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

export async function checkLanDomain({ domain, host, port }, {
  resolve = lookup, interfaces = networkInterfaces, timeoutMs = 2200,
} = {}) {
  const messages = [];
  let candidates = [];
  try { candidates = lanAddresses(host, interfaces()); } catch {}
  let answers = [], timer;
  try {
    answers = await Promise.race([
      resolve(domain, { all: true, family: 4 }),
      new Promise(done => { timer = setTimeout(() => done([]), timeoutMs); }),
    ]);
  } catch { /* Missing DNS or local resolver. The service can still accept IP connections. */ }
  finally { clearTimeout(timer); }
  const matches = answers.length > 0 &&
    answers.every(item => candidates.some(entry => item.address === entry.address));
  if (matches) messages.push(`本机解析正常：${domain} → ${answers.map(item => item.address).join('、')}。其他设备也需能解析此名称。`);
  else {
    messages.push(answers.length
      ? `${domain} 当前解析到 ${answers.map(item => item.address).join('、')}，与监听网卡不一致。`
      : `本机尚未解析 ${domain}。配置完成前，请先通过原地址访问。`);
    if (candidates.length) messages.push('请在内网 DNS 中选择客户端可达的网卡 IP 添加一条 A 记录：');
    else messages.push('未检测到可用的局域网 IPv4 地址，请检查监听地址或容器的宿主机映射。');
  }
  for (const { address, label } of candidates) {
    if (matches && !answers.some(item => item.address === address)) continue;
    const direct = new URL(`https://${address}:${port}`).origin;
    messages.push(`  ${label}  ${domain} → ${address}  （${direct}）`);
  }
  return { matches, messages, candidates, addresses:answers.map(item=>item.address) };
}
