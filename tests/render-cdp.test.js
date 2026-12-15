import test from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { mkdtemp, writeFile, chmod, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { connectCDP, launchChromium, stopWindowsTree } from '../server/render-cdp.js';

async function protocolServer(t, onMessage) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  server.on('connection', socket => socket.on('message', bytes => onMessage(socket, JSON.parse(bytes.toString()))));
  t.after(async () => { for (const socket of server.clients) socket.terminate(); await new Promise(resolve => server.close(resolve)); });
  return `ws://127.0.0.1:${server.address().port}/devtools/browser/test`;
}

test('Windows tree termination accepts a raced taskkill failure only after the owned process actually closes',async()=>{
 let release,killCalls=0,settled=false;
 const closed=new Promise(resolve=>{release=resolve;});
 const child={pid:4242,exitCode:null,signalCode:null,kill(){killCalls++;release();}};
 const killer=new EventEmitter();killer.kill=()=>{};
 const result=stopWindowsTree(child,closed,{spawnProcess(command,args,options){
  assert.equal(command,'taskkill');assert.deepEqual(args,['/pid','4242','/t','/f']);assert.equal(options.windowsHide,true);
  setImmediate(()=>killer.emit('close',255));return killer;
 }}).then(()=>{settled=true;},error=>{settled=true;throw error;});
 const rejected=result.catch(error=>error);
 await new Promise(resolve=>setImmediate(()=>setImmediate(resolve)));
 assert.equal(settled,false,'taskkill exit code alone must not settle cleanup');
 assert.equal(killCalls,0,'a naturally closing owned process does not need an extra root-only kill');
 child.exitCode=1;release();
 const error=await rejected;assert.equal(error,undefined);
});

test('CDP replies can arrive out of order and events retain their isolated target session', async t => {
  const messages = [];
  const url = await protocolServer(t, (socket, message) => {
    messages.push(message);
    if (messages.length === 2) {
      socket.send(JSON.stringify({ id: messages[1].id, result: { value: 2 }, sessionId: 'target' }));
      socket.send(JSON.stringify({ method: 'Page.lifecycleEvent', params: { name: 'load' }, sessionId: 'target' }));
      socket.send(JSON.stringify({ id: messages[0].id, result: { value: 1 } }));
    }
  });
  const cdp = await connectCDP(url); t.after(() => cdp.close());
  const events = []; cdp.on('Page.lifecycleEvent', (event, sessionId) => events.push({ ...event, sessionId }));
  const replies = await Promise.all([cdp.send('First', { text: '</script> ${notEvaluated}' }, 'target'), cdp.send('Second')]);
  assert.deepEqual(replies, [{ value: 1 }, { value: 2 }]);
  assert.equal(messages[0].params.text, '</script> ${notEvaluated}'); assert.equal(messages[0].sessionId, 'target');
  assert.deepEqual(events, [{ name: 'load', sessionId: 'target' }]);
});

test('CDP protocol failures, malformed messages and disconnects reject waiting calls', async t => {
  for (const behavior of ['error', 'malformed', 'disconnect']) {
    const url = await protocolServer(t, (socket, message) => {
      if (behavior === 'error') socket.send(JSON.stringify({ id: message.id, error: { code: -32601, message: 'Method missing' } }));
      if (behavior === 'malformed') socket.send('null');
      if (behavior === 'disconnect') socket.close();
    });
    const cdp = await connectCDP(url);
    await assert.rejects(cdp.send('Missing'), error => error.code.startsWith('RENDER_'));
    cdp.close();
  }
});

test('CDP deadlines and cancellation release waiting operations', async t => {
  const url = await protocolServer(t, () => {});
  const timed = await connectCDP(url, { timeoutMs: 20 });
  await assert.rejects(timed.send('NoReply'), error => error.code === 'RENDER_TIMEOUT'); timed.close();
  const controller = new AbortController(), cancelled = await connectCDP(url, { signal: controller.signal });
  const pending = cancelled.send('NoReply'), reason = new Error('request disconnected');
  const rejected = assert.rejects(pending, error => error === reason);
  controller.abort(reason); await rejected; cancelled.close();
  for (const endpoint of ['ws://example.com/devtools/browser/test', 'ws://127.0.0.1:1/other', 'wss://127.0.0.1:1/devtools/browser/test']) {
    await assert.rejects(connectCDP(endpoint), error => error.code === 'RENDER_DEBUGGER_INVALID');
  }
});

test('failed and cancelled browser launches remove their isolated profiles', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'wenshu-launch-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(launchChromium({ executable: path.join(root, 'missing'), tempRoot: root }), error => error.code === 'RENDER_BROWSER_START_FAILED');
  assert.deepEqual(await readdir(root), []);
  const executable = path.join(root, 'fake-browser');
  await writeFile(executable, '#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n'); await chmod(executable, 0o755);
  const controller = new AbortController(), pending = launchChromium({ executable, tempRoot: root, signal: controller.signal });
  const rejected = assert.rejects(pending, /test abort/);
  setTimeout(() => controller.abort(new Error('test abort')), 50);
  await rejected;
  assert.deepEqual(await readdir(root), ['fake-browser']);
  await assert.rejects(launchChromium({ executable, tempRoot: root, startupTimeoutMs: 30 }), error => error.code === 'RENDER_TIMEOUT');
  assert.deepEqual(await readdir(root), ['fake-browser']);
});

test('concurrent real Chromium startup cancellation joins processes before removing profiles', {skip:!process.env.WENSHU_TEST_BROWSER_PATH,timeout:45000},async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-launch-race-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 for(let round=0;round<3;round++){
  await Promise.all([0,1].map(async()=>{
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(new Error('owned-browser startup cancellation')),100);
   try{
    const browser=await launchChromium({executable:process.env.WENSHU_TEST_BROWSER_PATH,tempRoot:root,signal:controller.signal,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
    await Promise.all([browser.dispose(),browser.dispose()]);
   }catch(error){assert.match(error.message,/owned-browser startup cancellation/);}
   finally{clearTimeout(timer);}
  }));
  assert.deepEqual(await readdir(root),[],`round ${round}: cancellation must await profile disposal`);
 }
});
