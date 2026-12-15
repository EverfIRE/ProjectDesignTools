import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { localDemoRoute } from './helpers/local-demo.js';
import { useTestNickname } from './helpers/test-nickname.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const live = (name, fn) => test(name, { skip: !executable, timeout: 60000 }, fn);

async function browser(t) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-bridge-browser-'));
  let app, child, cdp;
  t.after(async () => {
    cdp?.close(); await child?.dispose(); await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  app = await createApp({ dataDir, host: '127.0.0.1', port: 0 });
  child = await launchChromium({ executable, noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  cdp = await connectCDP(child.webSocketUrl, { timeoutMs: 20000 });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (name, params) => cdp.send(name, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (value, id) => { if (id === sessionId) errors.push(value.exceptionDetails); });
  await send('Runtime.enable'); await useTestNickname(send);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const evaluate = async expression => {
    const value = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (value.exceptionDetails) throw new Error(JSON.stringify(value.exceptionDetails));
    return value.result.value;
  };
  const navigate = async next => {
    if(next)await send('Page.navigate', { url: `http://127.0.0.1:${app.port}${next}` });
    else {
      let cancel;
      const loaded=new Promise(resolve=>{cancel=cdp.on('Page.loadEventFired',(_value,id)=>{if(id===sessionId)resolve();});});
      try{await send('Page.reload');await loaded;}finally{cancel?.();}
    }
    await evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){const state=window.WenShu?.state();if(state?.projectId&&!state.projectOperationBusy)resolve(true);else if(Date.now()-start>10000)reject(new Error('Bridge did not become ready'));else setTimeout(check,30);}check();})`);
  };
  const demo = await localDemoRoute(send,evaluate,app);
  await navigate('/graph.html' + demo.slice(1));
  const call = (action, args = {}, options = {}) => evaluate(`window.WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
  return { app, cdp, send, evaluate, navigate, call, errors };
}

live('actual graph page exposes working actions, persists pinned edges, and retains source drafts', async t => {
  const b = await browser(t), state = await b.evaluate('window.WenShu.state()');
  assert.equal(state.surface, 'graph');
  assert.equal(state.localKind, 'demo');
  assert.match(state.projectId, /^local_[a-f0-9]{32}$/);
  const revision = async () => (await b.evaluate('window.WenShu.state()')).revision;
  const doc = await b.call('graph.get');
  const names = await b.evaluate('window.WenShu.list().map(item=>item.name)');
  assert.ok(names.includes('node.create') && names.includes('ui.source.apply'));
  const first = await b.call('node.create', { documentId: doc.id, id: 'n_ai_left', label: '输入资料', x: 10, y: 20 }, { expectedRevision: await revision() });
  assert.equal(first.status, 'saved');
  assert.equal(await revision(), state.revision + 1);
  // This stale request is deliberate: acknowledged local writes now advance revision.
  const stale = await b.evaluate(`window.WenShu.call('project.rename',{name:'过期请求不能覆盖工程'},{expectedRevision:${state.revision}}).catch(e=>({code:e.code}))`);
  assert.equal(stale.code, 'STALE_REVISION');
  assert.notEqual((await b.call('project.get')).name, '过期请求不能覆盖工程');
  await b.call('node.create', { documentId: doc.id, id: 'n_ai_right', label: '整理页面', x: 300, y: 20 }, { expectedRevision: await revision() });
  await b.call('edge.create', { documentId: doc.id, id: 'e_ai_pins', source: 'n_ai_left', target: 'n_ai_right', sourcePort: 'right', targetPort: 'left' }, { expectedRevision: await revision() });
  await b.call('nodes.move', { documentId: doc.id, positions: [{ id: 'n_ai_left', x: 20, y: 180 }] }, { expectedRevision: await revision() });
  await b.call('ui.selection.set', { nodeIds: ['n_ai_left'] });
  assert.deepEqual((await b.evaluate('window.WenShu.state()')).selection, ['n_ai_left']);
  const edge = (await b.call('graph.get')).graph.edges.find(item => item.id === 'e_ai_pins');
  assert.equal(edge.sourcePort, 'right'); assert.equal(edge.targetPort, 'left');
  assert.match(await b.call('export.svg'), /输入资料/);
  const focused = await b.evaluate(`(async()=>{const field=document.querySelector('#node-label'),old=field.value;field.focus();field.value='尚未提交的属性输入';try{return await window.WenShu.call('project.rename',{name:'不应打断属性输入'},{expectedRevision:window.WenShu.state().revision});}catch(e){return {code:e.code,value:field.value};}finally{field.value=old;field.blur();}})()`);
  assert.equal(focused.code, 'EDITOR_BUSY');
  assert.equal(focused.value, '尚未提交的属性输入');
  await b.call('ui.source.set', { text: 'flowchart LR\n A[草稿] --> B[保留]' }, { expectedRevision: await revision() });
  const blocked = await b.evaluate(`window.WenShu.call('project.rename',{name:'不得覆盖草稿'},{expectedRevision:window.WenShu.state().revision}).catch(e=>({code:e.code}))`);
  assert.equal(blocked.code, 'DRAFTS_PRESENT');
  await b.navigate();
  assert.equal((await b.evaluate('window.WenShu.state()')).projectId, state.projectId);
  assert.match((await b.call('ui.source.get')).draft.text, /草稿/);
  const afterReload = (await b.call('graph.get')).graph.edges.find(item => item.id === 'e_ai_pins');
  assert.equal(afterReload.sourcePort, 'right'); assert.equal(afterReload.targetPort, 'left');
  await b.call('ui.source.discard', { confirm: true });
  assert.deepEqual(b.errors, []);
});

live('applying identical source acknowledges immediately and clears the local draft', async t => {
  const b = await browser(t);
  const outcome = await b.evaluate(`(async()=>{
    for(let i=0;i<2;i++){
      const source=await window.WenShu.call('ui.source.get');
      const revision=window.WenShu.state().revision;
      await window.WenShu.call('ui.source.set',{text:source.source},{expectedRevision:revision});
      const result=await Promise.race([window.WenShu.call('ui.source.apply',{}, {expectedRevision:window.WenShu.state().revision}),new Promise(resolve=>setTimeout(()=>resolve({status:'timeout'}),1500))]);
      if(!['saved','unchanged'].includes(result.status))return result;
    }
    return {status:'saved',draft:(await window.WenShu.call('ui.source.get')).draft};
  })()`);
  assert.equal(outcome.status, 'saved');
  assert.equal(outcome.draft, null);
  assert.deepEqual(b.errors, []);
});

live('cross-surface page writes reset graph history and graph undo/redo await the real save', async t => {
  const b = await browser(t), doc = await b.call('graph.get');
  const nodeId = doc.graph.nodes[0].id, revision = async () => (await b.evaluate('window.WenShu.state()')).revision;
  await b.call('node.update', { documentId: doc.id, nodeId, patch: { label: '撤销前的文字' } }, { expectedRevision: await revision() });
  assert.equal((await b.evaluate('window.WenShu.state()')).undoCount, 1);
  await b.call('page.create', { id: 'p_bridge_history', title: '从图表页创建的资料' }, { expectedRevision: await revision() });
  assert.equal((await b.evaluate('window.WenShu.state()')).undoCount, 0);
  assert.equal((await b.call('ui.history.undo', {}, { expectedRevision: await revision() })).status, 'unchanged');
  assert.ok((await b.call('project.get')).pages.some(page => page.id === 'p_bridge_history'));
  await b.call('node.update', { documentId: doc.id, nodeId, patch: { label: '新的节点文字' } }, { expectedRevision: await revision() });
  const undo = await b.call('ui.history.undo', {}, { expectedRevision: await revision() });
  assert.equal(undo.status, 'saved');
  assert.equal((await b.call('graph.get')).graph.nodes.find(node => node.id === nodeId).label, '撤销前的文字');
  const redo = await b.call('ui.history.redo', {}, { expectedRevision: await revision() });
  assert.equal(redo.status, 'saved');
  assert.equal((await b.call('graph.get')).graph.nodes.find(node => node.id === nodeId).label, '新的节点文字');
  assert.deepEqual(b.errors, []);
});
