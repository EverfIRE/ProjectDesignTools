import {localDemoRoute} from './helpers/local-demo.js';
import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const live = (name, fn) => test(name, { skip: !executable, timeout: 60000 }, fn);

async function browser(t, route = '/') {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-wiki-bridge-'));
  let app, child, cdp;
  t.after(async () => {
    cdp?.close(); await child?.dispose(); await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  app = await createApp({ dataDir, host: '127.0.0.1', port: 0 });
  child = await launchChromium({ executable, noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  cdp = await connectCDP(child.webSocketUrl, { timeoutMs: 20000 });
  async function tab(route) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (name, params) => cdp.send(name, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (value, id) => { if (id === sessionId) errors.push(value.exceptionDetails); });
  await send('Runtime.enable'); await send('Page.enable');await useTestNickname(send);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const evaluate = async expression => {
    const value = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (value.exceptionDetails) throw new Error(JSON.stringify(value.exceptionDetails));
    return value.result.value;
  };
  const navigate = async (next, {shared=false}={}) => {
    await send('Page.navigate', { url: `http://127.0.0.1:${app.port}${next}` });
    // The project ID is published before ProjectManager releases its initial
    // durable-write lock. Wait for the public readiness flag before editing.
    await evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){const state=window.WenShu?.state();if(${shared?'document.querySelector("#join-form")':'state?.projectId&&!state.projectOperationBusy'})resolve(true);else if(Date.now()-start>10000)reject(new Error('Bridge did not become ready'));else setTimeout(check,30);}check();})`);
  };
  if(route==='/')route=await localDemoRoute(send,evaluate,app);
  await navigate(route,{shared:route.startsWith('/?project=')});
  const call = (action, args = {}, options = {}) => evaluate(`window.WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
  return { app, cdp, send, evaluate, navigate, call, errors };
  }
  return { ...await tab(route), tab };
}

live('wiki tabs recover independent field drafts and a save clears only its own draft', async t => {
  const first = await browser(t);
  const project = await first.call('project.get');
  const page = project.pages.find(item => !item.archived);
  const route = `/?local=${project.id}#/page/${page.id}`;
  const second = await first.tab(route);
  const change = async (tab, field, value) => tab.call('ui.drafts.set',
    { pageId:page.id, field, value }, { expectedRevision:(await tab.evaluate('WenShu.state()')).revision });
  await change(first,'title','第一标签的标题');
  await change(second,'summary','第二标签的摘要');

  const reopened = await first.tab(route);
  await reopened.evaluate("document.querySelector('[data-action=draft-recovery]').click()");
  assert.equal(await reopened.evaluate("document.querySelectorAll('[data-restore-editor-draft]').length"),2);
  const saved = await first.call('ui.drafts.apply',{}, { expectedRevision:project.revision });
  assert.equal(saved.status,'saved');
  await reopened.evaluate("document.querySelector('#wiki-modal [data-modal-close]').click(); document.querySelector('[data-action=draft-recovery]').click()");
  assert.equal(await reopened.evaluate("document.querySelectorAll('[data-restore-editor-draft]').length"),1);
  await reopened.evaluate("document.querySelector('[data-restore-editor-draft]').click()");
  const drafts = Object.values(await reopened.call('ui.drafts.get'));
  assert.deepEqual(drafts.map(draft=>[draft.field,draft.value]), [['summary','第二标签的摘要']]);
  assert.equal((await first.call('page.get',{pageId:page.id})).title,'第一标签的标题');
});

live('project Markdown import displays success only after the matching shared save', async t => {
  const browserTab=await browser(t);
  const base=`http://127.0.0.1:${browserTab.app.port}`;
  const response=await fetch(base+'/api/v1/projects',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'导入确认',password:'test-password',nickname:'创建者'}),
  });
  assert.equal(response.status,201);
  const {project}=await response.json();
  const tab=await browserTab.tab(`/?project=${project.id}`);
  await tab.evaluate(`(async()=>{
    const join=document.querySelector('#join-form');join.elements.role.value='editor';join.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
    join.elements.password.value='test-password';join.requestSubmit();
    await new Promise((resolve,reject)=>{const end=Date.now()+6000;function check(){if(WenShu.state().status==='synced')resolve();else if(Date.now()>end)reject(Error('协作连接未完成'));else setTimeout(check,20);}check();});
    const send=WebSocket.prototype.send;
    window.releaseImport=()=>{if(!window.importPending)throw Error('缺少待确认的导入');send.apply(...window.importPending);};
    WebSocket.prototype.send=function(message){if(JSON.parse(message).type==='op'){window.importPending=[this,[message]];return;}send.call(this,message);};
    const input=document.querySelector('#import-file'),transfer=new DataTransfer();
    transfer.items.add(new File([${JSON.stringify('# 等待保存的页面\n\n测试正文')}],'确认.md',{type:'text/markdown'}));
    input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise((resolve,reject)=>{const end=Date.now()+4000;function check(){const confirm=document.querySelector('#confirm-import');if(confirm){confirm.click();resolve();}else if(Date.now()>end)reject(Error('没有导入确认弹窗。'+JSON.stringify(WenShu.state())+document.querySelector('#toast-region').textContent));else setTimeout(check,20);}check();});
  })()`);
  const waiting=await tab.evaluate(`({status:WenShu.state().status, pending:!!window.importPending,
    message:document.querySelector('[data-import-save-status]')?.textContent,toast:document.querySelector('#toast-region').textContent})`);
  assert.equal(waiting.status,'saving');assert.equal(waiting.pending,true);
  assert.match(waiting.message,/等待保存确认/);assert.doesNotMatch(waiting.toast,/资料已导入/);
  await tab.evaluate(`new Promise((resolve,reject)=>{releaseImport();const end=Date.now()+6000;function check(){
    if(WenShu.state().status==='synced'&&document.querySelector('#toast-region').textContent.includes('资料已导入'))resolve();
    else if(Date.now()>end)reject(Error('未收到已保存提示'));else setTimeout(check,20);}check();})`);
  assert.ok((await tab.call('project.get')).pages.some(page=>page.title==='等待保存的页面'));
});

live('actual wiki bridge navigates, saves page and home drafts, and preserves focused edits', async t => {
  const b = await browser(t);
  const initial = await b.evaluate('window.WenShu.state()');
  assert.equal(initial.surface, 'wiki');
  assert.equal(initial.localKind, 'demo');
  assert.match(initial.projectId, /^local_[a-f0-9]{32}$/);
  const names = await b.evaluate('window.WenShu.list().map(item=>item.name)');
  assert.ok(names.includes('page.create') && names.includes('ui.drafts.apply') && names.includes('ui.home.update'));
  assert.doesNotMatch(JSON.stringify(initial), /token|password/i);
  const project = await b.call('project.get');
  assert.equal(project.id, initial.projectId);
  const page = project.pages.find(item => !item.archived);
  assert.ok(page);
  await b.call('ui.navigate', { route: 'page', pageId: page.id });
  await b.call('ui.mode.set', { mode: 'edit' });
  assert.equal((await b.evaluate('window.WenShu.state()')).pageId, page.id);
  await b.call('ui.bookmarks.set', { pageId: page.id, bookmarked: true });
  assert.ok((await b.call('ui.bookmarks.get')).includes(page.id));
  assert.ok((await b.call('ui.recent.get')).includes(page.id));
  const revision = async () => (await b.evaluate('window.WenShu.state()')).revision;
  await b.call('ui.drafts.set', { pageId: page.id, field: 'title', value: 'AI 已核对的页面标题' }, { expectedRevision: await revision() });
  assert.equal((await b.call('page.get', { pageId: page.id })).title, page.title);
  const blocked = await b.evaluate(`window.WenShu.call('ui.navigate',{route:'home'}).catch(e=>({code:e.code}))`);
  assert.equal(blocked.code, 'DRAFTS_PRESENT');
  const saved = await b.call('ui.drafts.apply', {}, { expectedRevision: await revision() });
  assert.equal(saved.status, 'saved');
  assert.equal((await b.call('page.get', { pageId: page.id })).title, 'AI 已核对的页面标题');
  assert.deepEqual(await b.call('ui.drafts.get'), {});
  const focused = await b.evaluate(`(async()=>{const field=document.querySelector('[data-page-field="title"]'),old=field.value;field.focus();field.value='焦点输入尚未提交';try{return await window.WenShu.call('ui.navigate',{route:'home'});}catch(e){return {code:e.code,value:field.value};}finally{field.value=old;field.blur();}})()`);
  assert.equal(focused.code, 'EDITOR_BUSY');
  assert.equal(focused.value, '焦点输入尚未提交');
  await b.call('ui.home.edit');
  await b.call('ui.home.update', { edit: { kind: 'title', value: '团队项目资料' } }, { expectedRevision: await revision() });
  assert.equal((await b.call('ui.home.get')).draft.value.title, '团队项目资料');
  const homeSaved = await b.call('ui.home.save', {}, { expectedRevision: await revision() });
  assert.equal(homeSaved.status, 'saved');
  assert.equal((await b.call('project.get')).home.title, '团队项目资料');
  assert.equal((await b.call('ui.home.get')).draft, null);
  await b.call('ui.dialog.open', { name: 'help' });
  assert.equal((await b.evaluate(`window.WenShu.call('ui.navigate',{route:'recent'}).catch(e=>({code:e.code}))`)).code, 'EDITOR_BUSY');
  await b.call('ui.dialog.close');
  await b.call('ui.navigate', { route: 'recent' });
  assert.equal((await b.evaluate('window.WenShu.state()')).route, 'recent');
  await b.navigate(`/?local=${encodeURIComponent(initial.projectId)}`);
  assert.equal((await b.evaluate('window.WenShu.state()')).projectId, initial.projectId);
  assert.equal((await b.call('page.get', { pageId: page.id })).title, 'AI 已核对的页面标题');
  assert.equal((await b.call('project.get')).home.title, '团队项目资料');
  assert.ok((await b.call('ui.bookmarks.get')).includes(page.id));
  assert.deepEqual(b.errors, []);
});

live('actual wiki fullscreen renders SVG, preserves focused input, exits with Escape, and permits repeated editing', async t => {
  const b = await browser(t);
  const project = await b.call('project.get');
  const page = project.pages.find(item => !item.archived && item.blocks.some(block => block.type === 'diagram' && project.documents.some(doc => doc.id === block.docId && doc.mode === 'graph')));
  assert.ok(page, 'Demo must contain a real graph diagram');
  const block = page.blocks.find(item => item.type === 'diagram' && project.documents.some(doc => doc.id === item.docId && doc.mode === 'graph'));
  const revision = async () => (await b.evaluate('window.WenShu.state()')).revision;
  const closed = () => b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(!document.querySelector('.diagram-viewer'))resolve(true);else if(Date.now()-start>2000)reject(new Error('Preview did not close'));else requestAnimationFrame(check);}check();})`);
  await b.call('ui.navigate', { route: 'page', pageId: page.id });
  await b.call('ui.mode.set', { mode: 'edit' });
  const focused = await b.evaluate(`(async()=>{const field=document.querySelector('[data-page-field="title"]'),old=field.value;field.focus();field.value='尚未提交的标题';try{await window.WenShu.call('ui.preview.open',{blockId:${JSON.stringify(block.id)}});return {unexpected:true};}catch(e){return {code:e.code,value:field.value,focused:document.activeElement===field,preview:!!document.querySelector('.diagram-viewer')};}finally{field.value=old;field.blur();}})()`);
  assert.deepEqual(focused, { code: 'EDITOR_BUSY', value: '尚未提交的标题', focused: true, preview: false });
  assert.equal(await b.evaluate(`(()=>{const button=document.querySelector('[data-expand-diagram="${block.id}"]');button?.focus();return document.activeElement===button;})()`), true);
  assert.equal((await b.call('ui.preview.open', { blockId: block.id })).open, true);
  const rendered = await b.evaluate(`(()=>{const dialog=document.querySelector('.diagram-viewer'),stage=dialog.querySelector('.diagram-viewer-stage'),svg=stage.querySelector('svg');return {open:dialog.open,width:dialog.getBoundingClientRect().width,height:dialog.getBoundingClientRect().height,viewportWidth:innerWidth,viewportHeight:innerHeight,svg:!!svg,viewBox:svg?.viewBox.baseVal.width,transform:svg?.style.transform,error:!!dialog.querySelector('.diagram-viewer-error')};})()`);
  assert.equal(rendered.open, true);
  assert.equal(rendered.error, false);
  assert.equal(rendered.svg, true);
  assert.ok(rendered.viewBox > 0 && rendered.transform.includes('scale('));
  assert.ok(rendered.width >= rendered.viewportWidth * .9 && rendered.height >= rendered.viewportHeight * .9);
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await closed();
  assert.equal(await b.evaluate(`document.activeElement?.dataset.expandDiagram`), block.id);
  await b.call('ui.mode.set', { mode: 'edit' });
  await b.call('ui.drafts.set', { pageId: page.id, field: 'title', value: '退出全屏后编辑' }, { expectedRevision: await revision() });
  assert.equal((await b.call('ui.drafts.apply', {}, { expectedRevision: await revision() })).status, 'saved');
  await b.call('ui.preview.open', { blockId: block.id });
  await b.call('ui.preview.close');
  await closed();
  await b.call('ui.mode.set', { mode: 'read' });
  await b.call('ui.mode.set', { mode: 'edit' });
  await b.call('ui.drafts.set', { pageId: page.id, field: 'title', value: '再次退出全屏后保存' }, { expectedRevision: await revision() });
  assert.equal((await b.call('ui.drafts.apply', {}, { expectedRevision: await revision() })).status, 'saved');
  assert.deepEqual(await b.call('ui.drafts.get'), {});
  await b.navigate(`/?local=${encodeURIComponent(project.id)}`);
  assert.equal((await b.call('page.get', { pageId: page.id })).title, '再次退出全屏后保存');
  assert.deepEqual(b.errors, []);
});

live('actual wiki homepage rejects base-module removal and invalid patches without changing its draft', async t => {
  const b = await browser(t);
  await b.call('ui.home.edit');
  const initial = await b.call('ui.home.get');
  const core = initial.draft.value.modules.filter(module => ['search', 'pages', 'recent', 'tags'].includes(module.type));
  assert.equal(core.length, 4);
  for (const module of core) {
    const failure = await b.evaluate(`window.WenShu.call('ui.home.update',{edit:{kind:'remove',id:${JSON.stringify(module.id)}}},{expectedRevision:window.WenShu.state().revision}).then(()=>({rejected:false}),e=>({rejected:true,message:e.message}))`);
    assert.equal(failure.rejected, true, `Base module ${module.type} must remain protected`);
    assert.ok(failure.message);
    assert.deepEqual(await b.call('ui.home.get'), initial);
  }
  const invalid = await b.evaluate(`window.WenShu.call('ui.home.update',{edit:{kind:'module',id:${JSON.stringify(core[0].id)},patch:{titlle:'Typo'}}},{expectedRevision:window.WenShu.state().revision}).catch(e=>({code:e.code}))`);
  assert.equal(invalid.code, 'INVALID_ARGUMENT');
  assert.deepEqual(await b.call('ui.home.get'), initial);
  assert.deepEqual((await b.call('project.get')).home, initial.home);
  await b.call('ui.home.cancel', { confirm: true });
  assert.equal((await b.call('ui.home.get')).draft, null);
  assert.deepEqual(b.errors, []);
});

live('actual wiki undo confirms persistence, keeps failed history, and restores content-command deletion', async t => {
  const b = await browser(t);
  const project = await b.call('project.get');
  const page = project.pages.find(item => !item.archived && item.blocks.length >= 2);
  assert.ok(page);
  const block = page.blocks[1];
  const revision = async () => (await b.evaluate('window.WenShu.state()')).revision;
  await b.call('ui.navigate', { route: 'page', pageId: page.id });
  await b.call('ui.mode.set', { mode: 'edit' });
  assert.equal((await b.call('ui.history.undo', {}, { expectedRevision: await revision() })).status, 'unchanged');
  const waitForSave = () => b.evaluate(`new Promise((resolve,reject)=>{const end=Date.now()+5000;function check(){if(WenShu.state().status==='local')resolve(true);else if(Date.now()>end)reject(Error('Save not acknowledged'));else setTimeout(check,20);}check();})`);
  const removeManually = () => b.evaluate(`(()=>{const button=document.querySelector('[data-block="${block.id}"] [data-block-action="remove"]');if(!button)return false;button.click();return true;})()`);
  assert.equal(await removeManually(), true);
  await waitForSave();
  assert.equal((await b.call('page.get', { pageId: page.id })).blocks.some(item => item.id === block.id), false);
  assert.equal((await b.evaluate('window.WenShu.state()')).canUndo, true);
  const saved = await b.call('ui.history.undo', {}, { expectedRevision: await revision() });
  assert.equal(saved.status, 'saved');
  assert.equal(saved.savedTo, 'browser');
  assert.ok(saved.requestId);
  assert.deepEqual((await b.call('page.get', { pageId: page.id })).blocks, page.blocks);
  assert.equal((await b.evaluate('window.WenShu.state()')).canUndo, false);
  assert.equal((await b.call('ui.history.undo', {}, { expectedRevision: await revision() })).status, 'unchanged');
  assert.equal(await removeManually(), true);
  await waitForSave();
  await b.evaluate(`(()=>{const put=IDBObjectStore.prototype.put;window.restoreUndoStorage=()=>{IDBObjectStore.prototype.put=put;};IDBObjectStore.prototype.put=function(...args){const result=put.apply(this,args);if(this.name==='projects')this.transaction.abort();return result;};})()`);
  const failed = await b.evaluate(`window.WenShu.call('ui.history.undo',{}, {expectedRevision:${await revision()}}).catch(e=>({code:e.code}))`);
  assert.equal(failed.code, 'SAVE_REJECTED');
  assert.equal((await b.evaluate('window.WenShu.state()')).canUndo, true);
  await b.evaluate('window.restoreUndoStorage()');
  assert.equal((await b.call('page.get', { pageId: page.id })).blocks.some(item => item.id === block.id), false);
  assert.equal((await b.call('ui.history.undo', {}, { expectedRevision: await revision() })).status, 'saved');
  await b.call('block.remove', { pageId: page.id, blockId: block.id }, { expectedRevision: await revision() });
  assert.equal((await b.evaluate('window.WenShu.state()')).canUndo, true);
  assert.equal((await b.call('ui.history.undo', {}, { expectedRevision: await revision() })).status, 'saved');
  await b.navigate(`/?local=${encodeURIComponent(project.id)}`);
  assert.ok((await b.call('page.get', { pageId: page.id })).blocks.some(item => item.id === block.id));
  assert.deepEqual(b.errors, []);
});
