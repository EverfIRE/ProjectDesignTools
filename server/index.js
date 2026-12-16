#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { createApp, DEFAULT_DATA_DIR } from './app.js';
import { desktopNickname } from './local-profile.js';
import { environmentTls } from './local-tls.js';
import { withLanDomain, checkLanDomain } from './lan-domain.js';
import { localHttpsOrigins, openWindowsHttps, setupWindowsLocalHttps } from './windows-local-https.js';

export { createApp };

function argumentsFor(argv) {
  const options = { port: process.env.PORT ?? '3210', host: process.env.HOST || '0.0.0.0',
    dataDir: process.env.DATA_DIR || DEFAULT_DATA_DIR, tls: environmentTls(),
    publicUrl:process.env.WENSHU_PUBLIC_URL };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index], separator = argument.indexOf('=');
    const flag = separator < 0 ? argument : argument.slice(0,separator);
    const inline = separator < 0 ? undefined : argument.slice(separator+1);
    if (flag === '--port' || flag === '--host' || flag === '--data-dir') {
      const value = inline ?? argv[++index];
      if (!value?.trim() || inline === undefined && value.startsWith('--')) throw new Error(`${flag} 缺少参数`);
      options[flag === '--port' ? 'port' : flag === '--host' ? 'host' : 'dataDir'] = value;
    } else if (flag === '--choose-data-dir' && inline === undefined) options.chooseDataDir = true;
    else if (flag === '--lan' && inline === undefined) options.lan = true;
    else if (flag === '--no-lan' && inline === undefined) options.lan = false;
    else if (flag === '--http') options.tls = undefined;
    else if (flag === '--trust-local-https') options.trustLocalHttps = true;
    else if (flag === '--local-https-setup') options.localHttpsSetup = true;
    else if (flag === '--no-local-https-setup') options.localHttpsSetup = false;
    else if (flag === '--service') options.service = true;
    else if (flag === '--no-material-plugin') options.materialPlugin = false;
    else if (flag === '--strictPort') {
      // Preview runners append the Vite-compatible flag; Node never auto-increments a busy port.
      continue;
    } else if (flag === '--help' || flag === '-h') return null;
    else throw new Error(`无法识别的启动参数：${flag}`);
  }
  if (!/^\d+$/.test(String(options.port))) throw new Error('端口必须是整数');
  options.port = Number(options.port);
  return options;
}

async function askAtConsole(message, stop, closedValue = '') {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const controller = new AbortController();
  prompt.once('close', () => controller.abort());
  prompt.once('SIGINT', () => { prompt.close(); void stop(); });
  try { return await prompt.question(message, { signal: controller.signal }); }
  catch (error) { if (error.name !== 'AbortError' && error.code !== 'ERR_USE_AFTER_CLOSE') throw error; return closedValue; }
  finally { prompt.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let app;
  try {
    const args = argumentsFor(process.argv.slice(2));
    // Keep the application secret out of renderer, plugin and utility subprocesses.
    const wpsEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('WENSHU_WPS_')));
    delete process.env.WENSHU_WPS_APP_SECRET;
    const options = args && await withLanDomain(args);
    if (!options) console.log('--lan 启用局域网域名，管理员可设置 lan.config.json 或 WENSHU_LAN_DOMAIN。--no-lan 临时停用。');
    if (!options) console.log('用法：node server/index.js [--port 3210] [--host 0.0.0.0] [--data-dir 路径] [--choose-data-dir] [--http] [--trust-local-https] [--local-https-setup|--no-local-https-setup] [--no-material-plugin]\n--choose-data-dir 在启动前输入服务器的数据目录，回车保留启动配置中的目录。\n默认 HTTPS。环境变量：PORT、HOST、DATA_DIR、WENSHU_HTTP、WENSHU_TLS_CERT、WENSHU_TLS_KEY、WENSHU_TLS_NAMES、WENSHU_PUBLIC_URL、WENSHU_MATERIAL_PLUGIN（off 停用材质插件）');
    else {
      const interactive = process.stdin.isTTY && process.stdout.isTTY;
      const windowsConsole = process.platform === 'win32' && interactive;
      if (options.trustLocalHttps && (!windowsConsole || !options.tls || options.tls.certFile || options.tls.keyFile)) {
        throw Error('--trust-local-https 需要 Windows 交互式终端和络简内置 HTTPS 证书');
      }
      if (options.chooseDataDir) {
        if (!interactive) throw Error('--choose-data-dir 需要交互式终端。无人值守部署请设置 DATA_DIR 或传入 --data-dir。');
        const answer = await askAtConsole(`输入服务器数据目录，回车使用 ${path.resolve(options.dataDir)}\n> `,
          () => { process.exitCode = 130; }, null);
        if (answer === null || process.exitCode === 130) throw Error('已取消选择数据目录');
        const directory = answer.trim().replace(/^(["'])(.*)\1$/u,'$2');
        if (directory) options.dataDir = directory;
      }
      if (interactive && !options.service) options.desktopNickname = desktopNickname;
      if(options.service&&process.env.ProgramFiles){
        const file=path.join(process.env.ProgramFiles,'LuojianWorkspaceService','monitor.key');
        options.monitorKey=await readFile(file,'utf8').then(value=>value.trim(),()=>'');
      }
      app = await createApp({...options,wpsEnv});
      let stopping = false;
      const stop = async () => {
        if (stopping) return;
        stopping = true;
        try { await app.close(); process.exitCode = 0; }
        catch (error) { console.error(`停止服务失败：${error.message}`); process.exitCode = 1; }
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      if (options.service) {
        // Only the service host holds this pipe. No network shutdown endpoint.
        const shutdown = () => { process.stdin.destroy(); void stop(); };
        process.stdin.once('end',shutdown);
        process.stdin.once('error',shutdown);
        process.stdin.once('data',shutdown);
        console.log('LUOJIAN_READY');
      }

      const publicUrl=app.publicUrl;
      if(app.lanHttp?.url)console.log(`同子网 HTTP 入口（未加密）：${app.lanHttp.url}${app.lanHttp.standardError?'，80 不可用，已使用备用端口。':''}`);
      if(app.lanHttp?.error)console.warn(`同子网 HTTP 入口未开启（${app.lanHttp.error}），请检查所选网卡与端口。`);
      const displayHost = options.host === '0.0.0.0' ? '127.0.0.1' : options.host === '::' ? '::1' : options.host;
      const localOrigins = app.protocol === 'https' ? localHttpsOrigins(options.host, app.port, options.lan ? '' : publicUrl) : [];
      const displayUrl = publicUrl || localOrigins[0] || `${app.protocol}://${displayHost.includes(':') ? `[${displayHost}]` : displayHost}:${app.port}`;
      console.log(`络简 已启动：${displayUrl}`);
      if (options.lan) {
        console.log(`局域网分享地址：${publicUrl}。本机原地址：${localOrigins.join('、')}。`);
        if(app.lanPorts?.httpsError)console.warn(`HTTPS 443 不可用（${app.lanPorts.httpsError}），保留原端口。请检查端口占用或配置反向代理。`);
        if(app.lanPorts?.redirectError)console.warn(`HTTP 80 不可用（${app.lanPorts.redirectError}），请直接使用 ${publicUrl}。`);
        const { matches, messages } = await checkLanDomain({...options,port:app.lanPorts?.https?443:app.port});
        for (const message of messages) console.log(message);
        if(!matches&&options.service)console.log('可在服务器运行 repair-lan.cmd 检查域名并生成客户端接入包。');
        if (matches && !localOrigins.includes(publicUrl)) localOrigins.unshift(publicUrl);
      } else if (localOrigins.length > 1) console.log(`本机也可访问：${localOrigins[1]}。请沿用原来的地址以打开已有本地工程。`);
      if (!publicUrl && (options.host === '0.0.0.0' || options.host === '::')) {
        try {
          for (const addresses of Object.values(networkInterfaces())) for (const address of addresses || []) {
            if (address.family === 'IPv4' && !address.internal) console.log(`局域网地址：${app.protocol}://${address.address}:${app.port}`);
          }
        } catch {
          console.warn('系统不允许枚举网卡地址；服务已启动，请使用服务器的实际局域网 IP 访问。');
        }
      }
      if (app.caPath) console.log(`络简根证书：${app.caPath}\nSHA-256：${app.caFingerprint}\n访问内置 HTTPS 的设备需要信任该证书。`);
      console.log(`项目数据目录：${app.dataDir}`);
      if (!options.service) console.log('按 Ctrl+C 停止服务。');

      const setup = !stopping && app.caPath && windowsConsole && (options.trustLocalHttps || (options.localHttpsSetup && (!publicUrl || options.lan)));
      if (setup) {
        try {
          const trusted = await setupWindowsLocalHttps({
            caPath: app.caPath, caFingerprint: app.caFingerprint, leaf: app.tlsCertificate,
            explicit: options.trustLocalHttps, ask: message => askAtConsole(message, stop),
          });
          if (!stopping && trusted) {
            console.log('Windows 已信任络简站点证书。');
            if (options.localHttpsSetup && localOrigins.length) {
              for (const [index, origin] of localOrigins.entries()) console.log(`  ${index + 1}. ${origin}`);
              const choice = (await askAtConsole('输入网址编号用默认浏览器打开，直接回车保留在终端。 ', stop)).trim();
              if (!stopping && /^[1-9]$/.test(choice) && localOrigins[Number(choice) - 1]) {
                const origin = localOrigins[Number(choice) - 1];
                await openWindowsHttps(origin).catch(() => console.warn(`未能启动默认浏览器，请打开 ${origin}`));
              }
            }
          } else if (!stopping) {
            console.log('尚未加入证书信任。服务仍在运行，可在下次启动时设置，或交由设备管理员安装上述证书。');
          }
        } catch (error) {
          if (options.trustLocalHttps) throw error;
          console.warn(`Windows HTTPS 设置未完成：${error.message}\n服务仍在运行，可通过启动日志中的证书和地址检查配置。`);
        }
      }
    }
  } catch (error) {
    await app?.close().catch(() => {});
    console.error(`络简启动失败：${error.message}`);
    if (process.exitCode !== 130) process.exitCode = 1;
  }
}
