#!/usr/bin/env node
// Run on an authorized client. This helper never reads project credentials.
import { installMcp } from './install-mcp.mjs';
import { pairing, downloadServerCA, localServerCA, serverAddress, knownCertificate } from '../third-party/luojian-mcp/dist/server-ca.mjs';
import { X509Certificate } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isLanIPv4 } from '../server/lan-domain.js';
import { setupWindowsLocalHttps } from '../server/windows-local-https.js';

export function checkPublicCA(bytes, expected) {
  const ca = new X509Certificate(bytes);
  const fingerprint = ca.fingerprint256.replaceAll(':', '').toLowerCase();
  if (!ca.ca || !ca.verify(ca.publicKey) || bytes.toString().includes('PRIVATE KEY')) {
    throw Error('请只使用服务器提供的公开 local-ca.crt 文件。');
  }
  if (expected && expected.replace(/[:\s]/g, '').toLowerCase() !== fingerprint) throw Error('根证书 SHA-256 与服务器不匹配，已停止。');
  return { ca, fingerprint };
}

export async function checkServer(origin, ca, address, onStage) {
  // An explicit adapter must never change the identity authenticated by TLS.
  if (address && !isLanIPv4(address) && address!=='127.0.0.1') throw Error('请使用本机或局域网 IPv4。');
  return new Promise((resolve, reject) => {
    const request = get(origin + '/api/v1/health', {
      ...(address?{family:4,autoSelectFamily:false,
        lookup:(_host,options,done)=>done(null,options.all?[{address,family:4}]:address,4)}:{}),
      ...(ca ? {ca:ca.toString()} : {}), agent: false, rejectUnauthorized: true, signal: AbortSignal.timeout(10000)
    }, response => {
      const leaf = response.socket.getPeerCertificate().raw;
      onStage?.('TLS',leaf);
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        if ((size += chunk.length) > 4096) response.destroy(Error('健康检查响应过大。'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks));
          if (response.statusCode !== 200 || data.ok!==true || typeof data.version !== 'string' ||
            (ca && !new X509Certificate(leaf).verify(ca.publicKey))) throw Error();
          resolve({ leaf, version: data.version });
        } catch { reject(Error('服务或证书与预期不一致，请检查服务器地址。')); }
      });
    });
    if(onStage)request.on('socket',socket=>{
      socket.once('connect',()=>onStage('TCP'));
      socket.once('secureConnect',()=>onStage('TLS',socket.getPeerCertificate()?.raw));
    });
    request.on('error', reject);
  });
}

async function createOnly(filename, bytes) {
  try { await writeFile(filename, bytes, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!(await readFile(filename)).equals(Buffer.from(bytes))) throw Error(`已有不同内容的文件，未覆盖：${filename}`);
  }
}

export async function configureMcp(url, ca, root = path.join(homedir(), '.config', 'luojian-mcp'), isolated = false) {
  if (typeof tls.setDefaultCACertificates !== 'function') throw Error('此版本 Node.js 缺少 caFile 支持，建议使用当前 Node.js 24。');
  const fingerprint = ca.fingerprint256.replaceAll(':', '').toLowerCase();
  const caFile = path.join(root, 'certs', fingerprint + '.crt');
  const config = path.join(root, 'config.json');
  await mkdir(path.dirname(caFile), {recursive:true,mode:0o700});
  await createOnly(caFile, ca.toString() + '\n');
  const profile = JSON.stringify({ url, caFile }, null, 2) + '\n';
  const separate = path.join(root, 'lan-'+new URL(url).hostname+'-'+(new URL(url).port||'443')+'-'+fingerprint.slice(0,12)+'.json');
  if (isolated) {
    await createOnly(separate,profile);
    return {config:separate,existing:false};
  }
  try { await writeFile(config, profile, {flag:'wx',mode:0o600}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Do not read, reuse or transfer the existing profile's password to a new server.
    await createOnly(separate, profile);
    return { config:separate, existing:true };
  }
  return { config, existing:false };
}

// Keep only the independently supplied pin and server origin. The connector
// obtains a fresh public certificate on startup, including after relocation.
export async function configurePairedMcp(origin, fingerprint, root = path.join(homedir(), '.config', 'luojian-mcp')) {
  if (typeof tls.setDefaultCACertificates !== 'function') throw Error('请使用 Node.js 24 安装 MCP。');
  const pin = pairing(origin,fingerprint).fingerprint;
  if (!pin) throw Error('MCP 连接地址缺少 SHA-256 指纹。');
  const url = new URL(origin);
  const config = path.join(root, 'paired-'+url.hostname.replaceAll(':','_')+'-'+(url.port||443)+'-'+pin.slice(0,12)+'.json');
  await mkdir(root,{recursive:true,mode:0o700});
  await createOnly(config,JSON.stringify({url:url.origin,caFingerprint:pin},null,2)+'\n');
  return {config};
}

async function configureDomainMcp(origin) {
  const root=path.join(homedir(),'.config','luojian-mcp');
  const previous=knownCertificate(origin,root);
  const pinned=await lstat(previous).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(pinned)throw Error('此域名已有本地证书绑定，已保留旧配置。请与管理员核对域名和证书变更，确认后备份并移走旧绑定再安装。文件为 '+previous);
  const config=path.join(root,'https-'+new URL(origin).hostname+'-'+(new URL(origin).port||443)+'.json');
  await mkdir(root,{recursive:true,mode:0o700});
  await createOnly(config,JSON.stringify({url:origin},null,2)+'\n');
  return {config};
}

async function main() {
  const { values } = parseArgs({options:{
    url:{type:'string'}, ca:{type:'string'}, fingerprint:{type:'string'},
    mcp:{type:'boolean'}, interactive:{type:'boolean'}, 'trust-windows':{type:'boolean'}, client:{type:'string'}, name:{type:'string'},
  }});
  const ui = values.interactive && process.stdin.isTTY ? createInterface({input:process.stdin,output:process.stdout}) : null;
  const ask = async message => (await ui?.question(message))?.trim() || '';
  const yes = async message => /^y(es)?$/i.test(await ask(message + ' [y/N] '));
  try {
    const optional = async file => (await readFile(new URL('../'+file,import.meta.url),'utf8').catch(error=>{
      if(error.code !== 'ENOENT') throw error;
      return '';
    })).trim();
    const suggested=await optional('lan-client-url.txt');
    const paired=values.ca?'':await optional('lan-mcp-url.txt');
    const target=values.url || paired || (values.ca?suggested:'') ||
      await ask('请填写络简服务器地址（如 https://192.168.1.20 或管理员提供的 MCP 连接地址）：') || suggested;
    if(!target)throw Error('请粘贴管理员提供的 MCP 连接地址。');
    const {origin,fingerprint:pin}=pairing(await serverAddress(target),values.fingerprint);
    const legacy=values.ca || (!pin && suggested && !paired && !values.url ? fileURLToPath(new URL('../local-ca.crt',import.meta.url)) : null);
    if (values['trust-windows'] && !values.fingerprint && !values.url?.includes('#sha256='))
      throw Error('安装 Windows 系统信任需要管理员单独提供的 --fingerprint 或完整的 --url 配对地址。仅使用 MCP 可去掉 --trust-windows。');

    const publicDomain=!pin&&!legacy&&/^[a-z0-9-]+\.duckdns\.org$/.test(new URL(origin).hostname);
    const ca=publicDomain?null:legacy ? checkPublicCA(await readFile(path.resolve(legacy)),pin).ca
      : pin ? await downloadServerCA(origin,pin) : await localServerCA(origin,{address:target});
    if(!publicDomain&&!ca)throw Error('未找到内置的局域网服务器证书。受信任的外部 HTTPS 服务可直接配置 MCP 的 url。');
    const fingerprint=ca?.fingerprint256.replaceAll(':','').toLowerCase();
    console.log(`服务器：${origin}`+(fingerprint?'\n根证书 SHA-256：'+fingerprint:''));
    if (!pin && legacy) {
      if (!ui || !await yes('请与管理员给出的服务器启动日志核对，指纹完全一致吗？')) throw Error('未确认根证书指纹，没有修改客户端设置。');
    }
    const endpoint=await checkServer(origin,ca);
    const { leaf, version } = endpoint;
    console.log(`已通过 TLS 校验，络简 ${version}。`);
    if (values['trust-windows'] && process.platform !== 'win32') throw Error('--trust-windows 仅适用于 Windows。');
    if (values['trust-windows']) {
      const trusted = await setupWindowsLocalHttps({publicCertificate:ca.raw,caFingerprint:fingerprint,leaf,ask,explicit:true});
      console.log(trusted ? 'Windows 当前用户已信任此证书。' : '未修改 Windows 证书信任设置。');
    }
    if (values.mcp || (ui && await yes('是否一并安装络简 MCP 并接入 Codex？保留已有连接。'))) {
      const profile = publicDomain ? await configureDomainMcp(origin) : legacy ? await configureMcp(origin,ca,undefined,true) : await configurePairedMcp(origin,fingerprint);
      const result = await installMcp(profile,{client:values.client,name:values.name});
      console.log('MCP 连接设置：'+profile.config);
      console.log(result.registered ? '已核实 Codex MCP 注册。请重新打开 Codex 任务。' : 'MCP 已安装，客户端请导入连接文件：'+result.descriptor);
    }
  } finally { ui?.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error('接入失败：' + error.message);
    if (['ENOTFOUND','EAI_AGAIN'].includes(error.code)) console.error('请从管理页「局域网接入」重新复制 MCP 连接地址，核对当前主机和 HTTPS 端口。');
    if (error.code === 'ENOENT') console.error('请确认接入包已完整解压，或使用管理员提供的 MCP 连接地址。');
    process.exitCode = 1;
  });
}
