import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isIP } from 'node:net';

export class BrowserError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'BrowserError';
    this.code = code;
  }
}

function aborted(signal) {
  return signal?.reason instanceof Error ? signal.reason : new BrowserError('RENDER_CANCELLED', '页面渲染已取消');
}

function debuggerURL(value) {
  let url;
  try { url = new URL(value); } catch { /* Rejected below. */ }
  if (!url || url.protocol !== 'ws:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || !url.port || !/^\/devtools\/(browser|page)\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
      url.search || url.hash) {
    throw new BrowserError('RENDER_DEBUGGER_INVALID', '浏览器调试连接必须来自独立的本机渲染进程');
  }
  return url.href;
}

/** A small CDP transport, deliberately not an HTTP or user-script endpoint.
 * Protocol: https://chromedevtools.github.io/devtools-protocol/
 */
export async function connectCDP(url, { signal, timeoutMs = 10000 } = {}) {
  if (signal?.aborted) throw aborted(signal);
  const socket = new WebSocket(debuggerURL(url), {
    handshakeTimeout: timeoutMs, followRedirects: false, maxPayload: 48 * 1024 * 1024,
  });
  let nextId = 0, closed = false;
  const pending = new Map(), listeners = new Map();
  const closedError = () => new BrowserError('RENDER_BROWSER_DISCONNECTED', '渲染浏览器连接已关闭');

  function fail(error) {
    if (closed) return;
    closed = true;
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
    listeners.clear();
  }
  const onAbort = () => { fail(aborted(signal)); socket.terminate(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  socket.on('close', () => { signal?.removeEventListener('abort', onAbort); fail(closedError()); });
  socket.on('error', error => fail(new BrowserError('RENDER_BROWSER_CONNECTION_FAILED', '无法连接独立的渲染浏览器', { cause: error })));
  socket.on('message', bytes => {
    let message;
    try {
      message = JSON.parse(bytes.toString());
      if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('Invalid CDP message');
    }
    catch {
      fail(new BrowserError('RENDER_PROTOCOL_ERROR', '渲染浏览器返回了无效的调试消息'));
      socket.terminate();
      return;
    }
    if (message.id !== undefined) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) {
        const error = new BrowserError('RENDER_PROTOCOL_ERROR', `浏览器操作失败：${entry.method}`);
        error.protocolCode = message.error.code;
        entry.reject(error);
      } else entry.resolve(message.result ?? {});
      return;
    }
    if (typeof message.method === 'string') {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params ?? {}, message.sessionId);
    }
  });

  try {
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        socket.off('open', onOpen); socket.off('error', onError); socket.off('close', onClose);
        signal?.removeEventListener('abort', abort);
      };
      const onOpen = () => { cleanup(); resolve(); };
      const onError = error => { cleanup(); reject(new BrowserError('RENDER_BROWSER_CONNECTION_FAILED', '无法连接独立的渲染浏览器', { cause: error })); };
      const onClose = () => { cleanup(); reject(closedError()); };
      const abort = () => { cleanup(); reject(aborted(signal)); };
      socket.once('open', onOpen); socket.once('error', onError); socket.once('close', onClose);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
  } catch (error) {
    socket.terminate();
    throw error;
  }

  return {
    send(method, params = {}, sessionId) {
      if (closed || socket.readyState !== WebSocket.OPEN) return Promise.reject(signal?.aborted ? aborted(signal) : closedError());
      if (pending.size >= 256) return Promise.reject(new BrowserError('RENDER_PROTOCOL_LIMIT', '浏览器待处理操作过多'));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new BrowserError('RENDER_TIMEOUT', `浏览器操作超时：${method}`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer, method });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }), error => {
          if (!error) return;
          const entry = pending.get(id);
          if (entry) { pending.delete(id); clearTimeout(entry.timer); entry.reject(closedError()); }
        });
      });
    },
    on(method, listener) {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(listener);
      return () => {
        listeners.get(method)?.delete(listener);
        if (!listeners.get(method)?.size) listeners.delete(method);
      };
    },
    close() {
      signal?.removeEventListener('abort', onAbort);
      fail(closedError());
      socket.terminate();
    },
  };
}

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
async function deadline(promise,ms,message){
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new BrowserError('RENDER_CLEANUP_FAILED',message)),ms);})]);}
 finally{clearTimeout(timer);}
}

export async function stopWindowsTree(child,closed,{spawnProcess=spawn}={}){
 // Only the PID returned by our own spawn is targeted; never kill by image name.
 if(child.exitCode!==null||child.signalCode!==null)return;
 const killer=spawnProcess('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore',windowsHide:true});
 try{
  const result=await deadline(new Promise((resolve,reject)=>{killer.once('error',reject);killer.once('close',code=>resolve(code));}),10000,'终止独立渲染进程树超时');
  // A concurrent natural exit can make taskkill return "PID not found". Waiting
  // for our process's close below distinguishes that from a surviving process.
  await deadline(closed,10000,`独立渲染进程尚未关闭${result!==0?`（终止命令退出码 ${result}）`:''}`);
 }catch(error){
  killer.kill();child.kill('SIGKILL');
  try{await deadline(closed,5000,'独立渲染进程尚未关闭');}catch{}
  throw new BrowserError('RENDER_CLEANUP_FAILED','无法确认独立渲染进程树已终止',{cause:error});
 }
}

/** Always launches a fresh profile. Never attaches to a person's existing browser. */
export async function launchChromium({ executable, signal, noSandbox = false, selfHost, tlsPin, tempRoot = tmpdir(), startupTimeoutMs = 10000 }) {
  if (signal?.aborted) throw aborted(signal);
  if (selfHost !== undefined && !isIP(selfHost)) throw new BrowserError('RENDER_ORIGIN_UNAVAILABLE', '渲染进程只能连接已验证的本机数字地址');
  if (tlsPin !== undefined && !/^[A-Za-z0-9+/]{43}=$/.test(tlsPin)) throw new TypeError('Invalid TLS public key fingerprint');
  const profile = await mkdtemp(path.join(tempRoot, 'wenshu-render-'));
  let child, exit, closed, disposed;
  const dispose = () => disposed ??= (async () => {
    try{
      if (child?.pid) {
        // Drain diagnostics on startup failure/abort too. The 'exit' event alone
        // does not mean inherited stdio or subprocess file handles have closed.
        child.stderr?.resume();
        if (process.platform === 'win32') await stopWindowsTree(child,closed);
        else {
          try { process.kill(-child.pid, 'SIGTERM'); } catch { /* The process may already have exited. */ }
          await Promise.race([exit, delay(250)]);
          try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Also stop any remaining browser subprocesses. */ }
        }
        await deadline(closed,10000,'独立渲染进程与输入输出句柄未能关闭');
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 75 });
    }catch(error){
      // A failed cleanup is surfaced, not reported as a completed timeout. Do
      // not let an inherited diagnostic pipe keep the application alive forever.
      child?.stderr?.destroy();child?.unref();
      if(error?.code==='RENDER_CLEANUP_FAILED')throw error;
      throw new BrowserError('RENDER_CLEANUP_FAILED','无法删除独立渲染浏览器的临时目录',{cause:error});
    }
  })();

  try {
    if (signal?.aborted) throw aborted(signal);
    const args = [
      '--headless', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
      '--no-proxy-server',
      '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
      '--disable-extensions', '--disable-sync', '--disable-client-side-phishing-detection',
      '--safebrowsing-disable-auto-update', '--disable-dev-shm-usage',
      '--metrics-recording-only', '--password-store=basic', '--use-mock-keychain',
      '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication',
      `--host-resolver-rules=MAP * ~NOTFOUND, ${[...new Set(['127.0.0.1', '::1', selfHost].filter(Boolean))].map(host => `EXCLUDE ${host}`).join(', ')}`,
      ...(tlsPin ? [`--ignore-certificate-errors-spki-list=${tlsPin}`] : []),
      ...(noSandbox ? ['--no-sandbox'] : []), 'about:blank',
    ];
    child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    exit = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
    closed = new Promise(resolve => child.once('close',resolve));
    const webSocketUrl = await new Promise((resolve, reject) => {
      let tail = '';
      const cleanup = () => {
        clearTimeout(timer); child.off('error', onError); child.off('exit', onExit);
        child.stderr.off('data', onData); signal?.removeEventListener('abort', abort);
      };
      const rejectOnce = error => { cleanup(); reject(error); };
      const onError = error => rejectOnce(new BrowserError('RENDER_BROWSER_START_FAILED', '无法启动渲染浏览器，请检查 WENSHU_BROWSER_PATH 和执行权限', { cause: error }));
      const onExit = () => rejectOnce(new BrowserError('RENDER_BROWSER_START_FAILED',
        '渲染浏览器启动失败，请检查系统依赖和沙箱配置；受限容器可显式配置 WENSHU_RENDER_NO_SANDBOX=1'));
      const abort = () => rejectOnce(aborted(signal));
      const onData = bytes => {
        tail = (tail + bytes.toString()).slice(-16384);
        const match = tail.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) {
          try { const endpoint = debuggerURL(match[1]); cleanup(); resolve(endpoint); }
          catch (error) { rejectOnce(error); }
        }
      };
      const timer = setTimeout(() => rejectOnce(new BrowserError('RENDER_TIMEOUT', '渲染浏览器启动超时')), startupTimeoutMs);
      child.once('error', onError); child.once('exit', onExit); child.stderr.on('data', onData);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
    // Drain stderr without keeping browser diagnostics or document data in memory.
    child.stderr.resume();
    return { webSocketUrl, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
