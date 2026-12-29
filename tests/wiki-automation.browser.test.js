import { makeAttachmentPdf } from './helpers/pdf-fixture.js';
import {localDemoRoute} from './helpers/local-demo.js';
import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const live = (name, fn) => test(name, { skip: !executable, timeout: 60000 }, fn);

async function browser(t, route = '/', options = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-wiki-bridge-'));
  let app, child, cdp;
  t.after(async () => {
    cdp?.close(); await child?.dispose(); await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  app = await createApp({ ...options, dataDir, host: '127.0.0.1', port: 0 });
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
  return { app, cdp, send, evaluate, navigate, call, errors, dataDir };
  }
  return { ...await tab(route), tab };
}

live('fixed-height plots keep the canvas visible with eight long formulas and twelve parameters', async t => {
  const { call, evaluate, send } = await browser(t);
  const { revision } = await call('project.get');
  const { defaultPlot } = await import('../public/core/plot.js');
  const plot = { ...defaultPlot(), title: '植被风场 LOD 淡出与远景风交接权重', xMin: 0, xMax: 220 };
  plot.parameters = Array.from({ length: 12 }, (_, i) => ({ name: 'p'+i, min: 1, max: 220, step: 1, value: 20 + i*16 }));
  const colors = ['#389766','#317fbb','#d7852f','#8550be','#138681','#bc5563','#86723f','#60708c'];
  plot.expressions = colors.map((color,i) => {
    const u = 'min(1, max(0, (x - p'+i+') / max(0.5, p'+(i+1)+' - p'+i+')))';
    return { id: 'weight_'+i, label: '淡出权重 '+(i+1)+'（'+(20+i*16)+'–'+(36+i*16)+' m）',
      expression: '1 - 3 * '+u+'^2 + 2 * '+u+'^3', color, visible: true };
  });
  const pageId = 'plot_page';
  await call('page.create', { id: pageId, title: '风场曲线',
    blocks: [{ id: 'weights', type: 'plot', span: 12, height: 380, plot }] }, { expectedRevision: revision });
  await call('ui.navigate', { route: 'page', pageId });
  const measure = () => evaluate(`(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const root=document.querySelector('[data-block="weights"] .formula-plot');
    const canvas=root.querySelector('[data-plot-canvas]'), svg=canvas.querySelector('svg');
    const panel=root.querySelector('[data-plot-legend]:not([hidden]),[data-plot-controls]:not([hidden]),[data-plot-debug]:not([hidden]) .formula-plot__form');
    const rect=root.querySelector('.formula-plot__divider').getBoundingClientRect();
    return {height:canvas.clientHeight,width:canvas.clientWidth,chart:svg.viewBox.baseVal.width,
      scroll:panel.scrollHeight>panel.clientHeight,overflow:root.scrollWidth>root.clientWidth,
      curves:new Set([...root.querySelectorAll('.formula-plot__curve')].map(line=>line.getAttribute('stroke'))).size,x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  })()`);
  const click = name => evaluate(`document.querySelector('[data-block="weights"] [data-plot-action="${name}"]').click()`);
  const start = await measure();
  assert.ok(start.height >= 270 && start.width > 300 && start.scroll && !start.overflow, JSON.stringify(start));
  assert.equal(start.curves, 8);
  if (process.env.WENSHU_PLOT_SCREENSHOT_DIR) {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(process.env.WENSHU_PLOT_SCREENSHOT_DIR, { recursive: true });
    const clip = await evaluate(`(()=>{const {x,y,width,height}=document.querySelector('[data-block="weights"] .formula-plot').getBoundingClientRect();return {x,y,width,height,scale:1}})()`);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip });
    await writeFile(path.join(process.env.WENSHU_PLOT_SCREENSHOT_DIR, 'plot-many.png'), Buffer.from(shot.data,'base64'));
  }
  await click('parameters');
  const params = await measure();
  assert.equal(params.height, start.height);
  assert.ok(params.scroll);
  await click('debug');
  const debug = await measure();
  assert.ok(debug.scroll && debug.height === start.height);
  await click('formulas');
  assert.equal(await evaluate(`(()=>{
    document.querySelectorAll('[data-plot-action=locate]')[7].click();
    const input=document.activeElement,panel=input.closest('.formula-plot__form')?.getBoundingClientRect(),rect=input.getBoundingClientRect();
    return input.closest('[data-id]')?.dataset.id==='weight_7'&&rect.top>=panel.top&&rect.bottom<=panel.bottom;
  })()`),true);
  await click('formulas');
  await evaluate(`document.querySelector('[data-plot-legend] summary').click()`);
  const { x, y, height } = await measure();
  assert.equal(height,start.height);
  assert.equal(await evaluate(`document.querySelector('[data-plot-legend] details').open`), true);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x, y });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button:'left', buttons: 1, x: x+45, y });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: x+45, y });
  const resized = await measure();

  assert.ok(resized.width < start.width && Math.abs(resized.chart-resized.width) < 2, JSON.stringify(resized));
  await click('panel');
  const full = await measure();
  assert.ok(full.width > start.width && Math.abs(full.chart-full.width) < 2);
  await click('panel');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  const phone = await measure();
  assert.ok(phone.height >= 240 && !phone.overflow && phone.width >= 260, JSON.stringify(phone));
  assert.equal((await call('project.get')).revision, revision+1);
});

live('Markdown math renders locally, scrolls wide equations and leaves source editable', async t => {
  const { call, evaluate, errors } = await browser(t);
  const { revision } = await call('project.get');
  const content = ['长度 $\\sqrt{x^2+y^2}$', '$$', 'a+'.repeat(80) + 'b', '$$',
    '~~~asciimath', '1/(1+x)', '~~~'].join('\n');
  const pageId = 'math_page';
  await call('page.create', { id: pageId, title: '数学公式',
    blocks: [{ id: 'equations', type: 'markdown', content }] }, { expectedRevision: revision });
  await call('ui.navigate', { route: 'page', pageId });
  const result = await evaluate('(' + (async () => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const math = document.querySelector('.markdown-body .wiki-math');
    await document.fonts.ready;
    return {
      count: document.querySelectorAll('.markdown-body .katex').length,
      fraction: !!document.querySelector('.markdown-body mfrac'),
      loaded: [...document.fonts].some(font => font.family === 'KaTeX_Main' && font.status === 'loaded'),
      scroll: math.scrollWidth > math.clientWidth && getComputedStyle(math).overflowX === 'auto',
      fits: document.documentElement.scrollWidth <= window.innerWidth,
    };
  }).toString() + ')()');
  assert.deepEqual(result, { count: 3, fraction: true, loaded: true, scroll: true, fits: true });
  assert.equal((await call('page.get', { pageId })).blocks[0].content, content);
  assert.deepEqual(errors, []);
});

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

function controls(evaluate) {
  const wait = expression => evaluate(`new Promise((resolve,reject)=>{
    const start=Date.now();
    function check(){
      if(${expression}) return resolve(true);
      if(Date.now()-start>8000) return reject(new Error(${JSON.stringify(expression)}+' '+document.body.innerText.slice(-300)));
      setTimeout(check,40);
    }
    check();
  })`);
  const click = async selector => {
    await wait(`document.querySelector('${selector}')`);
    await evaluate(`document.querySelector('${selector}').click()`);
  };
  const ready = "document.querySelector('[data-pdf-url] [data-attachment-pdf-position]')?.textContent==='1 / 2'";
  const upload = selector => evaluate(`{
    const files=new DataTransfer(),input=document.querySelector('${selector}');
    files.items.add(new File([${JSON.stringify(makeAttachmentPdf(0,true))}],'设计文档.pdf',{type:'application/pdf'}));
    input.files=files.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }`);
  return {wait,click,ready,upload};
}

live('page PDF uploads, follows a nested outline and keeps the page when enlarged or closed', async t => {
  const { evaluate, call, navigate, send, errors, cdp, dataDir } = await browser(t);
  const {wait,click,ready,upload}=controls(evaluate);
  const project = await call('project.get');
  await call('page.create',{title:'设计资料',id:'pdf_test'},{expectedRevision:project.revision});
  await evaluate("location.hash='#/page/pdf_test'");
  await click('[data-action=edit-page]');
  await click('[data-component-type=pdf]');
  await wait("document.querySelector('.media-placeholder [data-media-block]')");
  if (!await evaluate("!!document.querySelector('#wiki-modal[open] #choose-media-file')")) await click('.media-placeholder [data-media-block]');
  await wait("document.querySelector('#wiki-modal[open] #choose-media-file')");
  await upload('#media-file');
  await wait("document.querySelector('[data-pdf-url]')");
  await evaluate("document.querySelector('[data-pdf-url]').scrollIntoView({block:'center'})");
  await wait(ready);
  const saved=(await call('page.get',{pageId:'pdf_test'})).blocks.find(block=>block.type==='pdf');
  assert.equal(saved.url,'local-asset:'+saved.assetId);
  assert.equal(saved.alt,'设计文档.pdf');
  assert.equal(await evaluate("document.querySelector('.pdf-block .pdf-download').download"),saved.alt);
  const next = "document.querySelector('[data-attachment-pdf-position]')?.textContent==='2 / 2'";
  await wait("document.querySelectorAll('[data-attachment-pdf-bookmarks] li').length===4");
  await click('[data-attachment-pdf-bookmarks] li li:first-child > button');
  await wait(next);
  await click('[data-pdf-enlarge]');
  await wait("document.querySelector('dialog[open] [data-attachment-pdf-canvas]')");
  assert.equal(await evaluate(next),true);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await wait("document.querySelector('.pdf-block > .sd-attachment-pdf-viewer')");
  assert.equal(await evaluate(next),true);
  await navigate('/?local='+project.id+'&reopen=1#/page/pdf_test');
  await wait(ready);
  await wait("document.querySelector('[data-attachment-pdf-bookmarks] li li')");
  assert.equal(await evaluate("document.querySelector('.pdf-download').protocol"),'blob:');
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dataDir,eventsEnabled:true});
  const download=new Promise(resolve=>{
    const stop=cdp.on('Browser.downloadProgress',({state})=>{
      if(state==='completed'||state==='canceled'){stop();resolve(state);}
    });
  });
  await click('.pdf-download');
  assert.equal(await download,'completed');
  assert.equal(await readFile(path.join(dataDir,saved.alt),'utf8'),makeAttachmentPdf(0,true));
  await evaluate(`location.hash='#/resource/'+encodeURIComponent('media:page:pdf_test:${saved.id}:0')`);
  await wait("document.querySelector('[data-resource-kind=pdf] [data-pdf-url]')");
  await wait(ready);
  assert.deepEqual(errors,[]);
});

live('shared home PDF saves and opens the built-in outline without the native browser plug-in',async t=>{
  const first=await browser(t);
  const response=await fetch('http://127.0.0.1:'+first.app.port+'/api/v1/projects',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'项目资料预览',password:'test-password',nickname:'创建者'}),
  });
  assert.equal(response.status,201);
  const {project}=await response.json();
  const {evaluate,call,errors}=await first.tab('/?project='+project.id);
  const {wait,click,ready,upload}=controls(evaluate);
  await evaluate(`{
    const join=document.querySelector('#join-form');
    join.elements.role.value='editor';
    join.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
    join.elements.password.value='test-password';
    join.requestSubmit();
  }`);
  await wait("WenShu.state().status==='synced'&&!WenShu.state().projectOperationBusy&&!document.querySelector('#wiki-modal[open]')");
  await click('[data-home-command=edit]');
  await click('[data-component-type=pdf]');
  await wait("document.querySelector('[data-home-upload]')");
  await upload('[data-home-upload]');
  await wait("document.querySelector('[data-pdf-url]')&&document.querySelector('[data-home-command=save]:enabled')");
  await click('[data-home-command=save]');
  await wait("document.querySelector('[data-home-command=edit]')");
  const saved=(await call('project.get')).home.modules.at(-1).block;
  assert.equal(saved.type,'pdf');
  assert.equal(saved.url,'/api/projects/'+project.id+'/assets/'+saved.assetId);
  await evaluate("document.querySelector('[data-pdf-url]').scrollIntoView({block:'center'})");
  await wait(ready);
  await wait("document.querySelector('[data-attachment-pdf-bookmarks] li li')");
  assert.equal(await evaluate("document.querySelectorAll('[data-pdf-url] iframe').length"),0);
  assert.deepEqual(errors,[]);
});

for(const shared of [false,true]) live((shared?'server':'local')+' workspace AI rules save, block automation and report violations',async t=>{
  let clock=Date.now();
  const first=await browser(t,'/',{automationTickMs:80,automationNow:()=>clock});
  const base='http://127.0.0.1:'+first.app.port;
  let tab=first,owner;
  if(shared){
    const res=await fetch(base+'/api/v1/projects',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:'规则演示',nickname:'验收',password:'test-password'})});
    assert.equal(res.status,201);
    owner=await res.json();
    tab=await first.tab('/?project='+owner.project.id);
    await tab.evaluate(`{
      const join=document.querySelector('#join-form');
      join.elements.role.value='editor';join.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
      join.elements.password.value='test-password';join.requestSubmit();
    }`);
  }
  const {evaluate,call,send,errors}=tab,{click,wait}=controls(evaluate);
  if(shared)await wait("WenShu.state().status==='synced'&&!WenShu.state().projectOperationBusy&&!document.querySelector('#wiki-modal[open]')");
  const enter=async()=>{
    await click('#sidebar [data-action=workspace]');
    await click('.workspace-tools summary');
    await click('[data-manager-ai-rules]');
    await wait("document.querySelector('[data-ai-form]')");
  };
  const initial=await call('project.get');
  await enter();
  const initialHeight=await evaluate("document.querySelector('[name=instructions]').clientHeight");
  await evaluate(`{
    const box=document.querySelector('[name=instructions]');
    box.value='写入说明与目录要求。\\n'.repeat(360);
    box.dispatchEvent(new Event('input',{bubbles:true}));
    box.scrollTop=440;
  }`);
  assert.equal(await evaluate("document.querySelector('[name=instructions]').clientHeight"),initialHeight);
  const paneState=()=>evaluate(`(()=>{
    const box=document.querySelector('[name=instructions]'),dialog=box.closest('dialog');
    const visible=node=>node.getBoundingClientRect().bottom<=dialog.getBoundingClientRect().bottom && node.clientHeight>0;
    return [box.clientHeight>140,box.scrollTop>0,dialog.scrollTop,visible(document.querySelector('[data-ai-form] [type=submit]')),dialog.scrollHeight<=dialog.clientHeight+1];
  })()`);
  assert.deepEqual(await paneState(),[true,true,0,true,true]);
  await click('[data-ai-expand]');
  assert.equal(await evaluate("document.querySelector('[data-ai-expand]').getAttribute('aria-pressed')"),'true');
  await click('[data-ai-section=paths]');
  await click('[data-ai-edit]');
  assert.deepEqual(await paneState(),[true,true,0,true,true]);
  await click('[data-ai-limits]');
  assert.equal(await evaluate("document.querySelector('[name=maxTags]').value"),'');
  assert.equal(await evaluate("document.querySelector('[name=tagMode]').value"),'open');
  await evaluate(`{
    const f=document.querySelector('[data-ai-form]').elements;
    f.maxTags.value='3';f.tagMode.value='list';f.tagMode.dispatchEvent(new Event('change'));
  }`);
  await click('[data-ai-form] [type=submit]');
  await wait("document.querySelector('[data-ai-message]').textContent.includes('至少填写')");
  await evaluate(`{
    const f=document.querySelector('[data-ai-form]').elements;
    f.allowedTags.value='设计\\n验收';f.requiredHeadings.value='结论';f.blockedTerms.value='暂未完成';
    f.allowedTags.dispatchEvent(new Event('input',{bubbles:true}));
  }`);
  const snap=async name=>{
    if(!process.env.LUOJIAN_TAG_SHOTS||shared)return;
    const {writeFile}=await import('node:fs/promises');
    const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile(path.join(tmpdir(),'luojian-tags-'+name+'.png'),Buffer.from(shot.data,'base64'));
  };
  await snap('rules');
  await click('[data-ai-edit]');
  await snap('standard');
  await click('[data-ai-section=naming]');
  assert.deepEqual(await evaluate(`(()=>{
    const list=document.querySelector('[data-ai-rows]'),dialog=list.closest('dialog');
    for(let i=0; i<22; i++)document.querySelector('[data-ai-add]').click();
    const active=document.activeElement,area=list.parentElement;
    const result=[area.scrollTop>0,dialog.scrollTop,active.getBoundingClientRect().bottom<=area.getBoundingClientRect().bottom+1];
    while(list.children.length>1)list.lastElementChild.querySelector('button').click();
    return [...result,document.querySelector('[data-ai-count]').textContent];
  })()`),[true,0,true,'1']);
  await evaluate("document.querySelector('[data-ai-filter]').value='pdf';document.querySelector('[data-ai-filter]').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("document.querySelector('.ai-rule-row:not(.ai-rule-columns)').hidden"),true);
  await evaluate("document.querySelector('[data-ai-filter]').value='';document.querySelector('[data-ai-filter]').dispatchEvent(new Event('change'))");
  await evaluate(`{
    const f=document.querySelector('[data-ai-form]').elements;
    f.instructions.value='按里程碑整理，先写结论。';
    f.rootTitles.value='开发\\n设计';
    f.requiredPaths.value='开发/交付';
    f.uniqueTitles.checked=true;
    f.intervalMinutes.value='15';
    document.querySelector('[aria-label="归入目录"]').value='开发';
    document.querySelector('[aria-label="名称前缀"]').value='任务-';
  }`);
  await click('[data-ai-form] [type=submit]');
  await wait("document.querySelector('[data-ai-message]')?.textContent.includes('规则已保存')");
  const project=await call('project.get');
  assert.equal(project.aiRules.placements[0].prefix,'任务-');
  assert.deepEqual(project.aiRules.writeLimits,{maxTags:3,tagMode:'list',allowedTags:['设计','验收'],requiredHeadings:['结论'],blockedTerms:['暂未完成'],requirePaths:false});
  assert.deepEqual(project.pages,initial.pages);
  await click('[data-ai-results]');
  await wait("document.querySelector('[data-ai-run]:enabled')");
  await click('[data-ai-run]');
  await wait("document.querySelector('[data-ai-list]')?.textContent.includes('缺少必备目录')");
  assert.match(await evaluate("document.querySelector('[data-ai-list]').textContent"),/开发\/交付/);
  await click('#wiki-modal [data-modal-close]');
  const invalid=await evaluate(`WenShu.call('page.create',{id:'unfiled',title:'未归档'},{expectedRevision:WenShu.state().revision}).then(()=>null,e=>e.code)`);
  assert.equal(invalid,'AI_RULE_VIOLATION');
  for(const dryRun of [true,false]){
    const result=await evaluate(`WenShu.call('page.create',{id:'development',title:'开发',tags:['新建']},{expectedRevision:WenShu.state().revision,dryRun:${dryRun}}).then(()=>null,e=>e.code+' '+e.message)`);
    assert.match(result,/AI_RULE_VIOLATION.*指定清单/);
  }
  assert.equal((await call('project.get')).revision,project.revision);
  const direct=title=>evaluate(`WenShu.call('page.create',{id:'development',title:${JSON.stringify(title)}},{expectedRevision:WenShu.state().revision}).then(()=>null,e=>e.code)`);
  assert.equal(await direct('开发'),'AI_PREVIEW_REQUIRED');
  const preview=await call('page.create',{id:'development',title:'开发'},{expectedRevision:project.revision,dryRun:true});
  assert.equal(preview.editingGuide.review.items[0].path,'开发');
  assert.equal(await direct('设计'),'AI_PREVIEW_REQUIRED');
  const accepts=await call('page.create',{id:'development',title:'开发'},{expectedRevision:project.revision});
  assert.equal(accepts.status,'saved');
  const rejectedDraft=await evaluate(`WenShu.call('ui.drafts.set',{pageId:'development',field:'title',value:'不允许的顶层页面'},{expectedRevision:WenShu.state().revision}).then(()=>null,e=>e.code)`);
  assert.equal(rejectedDraft,'AI_RULE_VIOLATION');
  assert.deepEqual(await call('ui.drafts.get'),{});
  if(shared){
    const url=base+'/api/projects/'+project.id;
    const reader=await fetch(url+'/join',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({nickname:'阅读者',role:'reader',password:'test-password'})});
    assert.equal(reader.status,200);
    const {token}=await reader.json();
    for(const method of ['GET','POST']){
      const denied=await fetch(url+'/ai-check',{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:method==='POST'?'{}':undefined});
      assert.equal(denied.status,403);
      assert.equal((await denied.json()).report,undefined);
    }
    const check=async()=> (await (await fetch(url+'/ai-check',{headers:{Authorization:'Bearer '+owner.token}})).json()).report;
    assert.equal((await check()).checkedAt,clock);
    clock+=15*60000;
    let report;
    for(let n=0;n<100;n++){report=await check();if(report?.checkedAt===clock)break;await new Promise(r=>setTimeout(r,50));}
    assert.equal(report.checkedAt,clock);
    assert.equal(report.revision,accepts.revision);
    assert.equal(report.total,1);
    assert.equal((await call('project.get')).revision,accepts.revision);
  }
  await enter();
  assert.equal(await evaluate("document.querySelector('[data-ai-form]').elements.instructions.value"),project.aiRules.instructions);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert.equal(await evaluate("document.querySelector('.ai-rules').scrollWidth<=document.querySelector('.ai-rules').clientWidth+1"),true);
  await click('[data-ai-section=limits]');
  await snap('rules-mobile');
  assert.equal(await evaluate(`(()=>{
    const pane=document.querySelector('[data-ai-pane=limits]'),save=document.querySelector('[data-ai-form] [type=submit]');
    const [a,b]=pane.querySelectorAll('.ai-rule-pair textarea');
    pane.scrollTop=1000;
    return a.getBoundingClientRect().bottom<=b.closest('label').getBoundingClientRect().top&&
      b.getBoundingClientRect().bottom<=pane.lastElementChild.getBoundingClientRect().top&&
      pane.scrollWidth<=pane.clientWidth+1&&pane.closest('dialog').scrollTop===0&&save.getBoundingClientRect().bottom<=innerHeight;
  })()`),true);
  await snap('rules-mobile-end');
  await tab.cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:tab.dataDir,eventsEnabled:true});
  const downloaded=new Promise(resolve=>{
    const stop=tab.cdp.on('Browser.downloadProgress',({state})=>{
      if(state==='completed'||state==='canceled'){stop();resolve(state);}
    });
  });
  await click('[data-ai-export]');
  assert.equal(await downloaded,'completed');
  const exported=JSON.parse(await readFile(path.join(tab.dataDir,'AI_RULES.json'),'utf8'));
  assert.deepEqual(exported,project.aiRules);
  exported.instructions='导入后请按任务记录验收结果。';
  await evaluate(`{
    const input=document.querySelector('[data-ai-input]'),files=new DataTransfer();
    files.items.add(new File([${JSON.stringify(JSON.stringify(exported))}],'AI_RULES.json',{type:'application/json'}));
    input.files=files.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }`);
  await wait("document.querySelector('[data-ai-message]').textContent.includes('规则已载入')");
  assert.deepEqual((await call('project.get')).aiRules,project.aiRules);
  await click('[data-ai-form] [type=submit]');
  await wait("document.querySelector('[data-ai-message]').textContent.includes('规则已保存')");
  assert.deepEqual((await call('project.get')).aiRules,exported);
  await evaluate('window.confirm=()=>true');
  await click('[data-ai-disable]');
  await wait("document.querySelector('[data-ai-message]').textContent.includes('已停用规则')");
  const disabled=await call('project.get');
  assert.equal(disabled.aiRules,undefined);
  assert.ok(disabled.pages.some(page=>page.id==='development'));
  await click('#wiki-modal [data-modal-close]');
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:960,deviceScaleFactor:1,mobile:false});
  const entry=(id,title)=>({id,title,tags:['验收','美术'],blocks:[{type:'markdown',id:'text_'+id,
    content:'逐一检查肩膀和手指旋转范围，确认蒙皮变形正常后提交截图给美术负责人。'}]});
  const firstCopy=await call('page.create',entry('first_copy','角色绑定验收'),{expectedRevision:disabled.revision});
  const secondCopy=await call('page.create',entry('another_copy','Rigging 验收'),{expectedRevision:firstCopy.revision});
  await enter();
  assert.equal(await evaluate("document.querySelector('[name=duplicateCheck]').value"),'block');
  await click('[data-ai-section=checks]');
  await click('[data-ai-terms] summary');
  await evaluate(`document.querySelector('[name=duplicateTerms]').value='角色绑定，骨骼绑定，rigging'`);
  await click('[data-ai-form] [type=submit]');
  await wait("document.querySelector('[data-ai-message]').textContent.includes('规则已保存')");
  const checked=await call('project.get');
  assert.equal(checked.revision,secondCopy.revision+1);
  assert.deepEqual(checked.aiRules.duplicateTerms,[['角色绑定','骨骼绑定','rigging']]);
  await click('[data-ai-results]');
  await wait("document.querySelector('[data-ai-run]:enabled')");
  await click('[data-ai-run]');
  await wait("document.querySelector('[data-duplicate] .ai-issue-links button')");
  const duplicate=await evaluate("document.querySelector('[data-duplicate]').textContent");
  assert.match(duplicate,/高度重复.*标题语义 100%.*标签 100%.*正文 100%/);
  assert.deepEqual((await call('project.get')).pages,checked.pages);
  await evaluate(`window.opened=[];window.open=url=>opened.push(url);document.querySelectorAll('[data-duplicate] button').forEach(btn=>btn.click())`);
  assert.deepEqual(await evaluate("opened.map(s=>new URL(s).hash).sort()"),['#/page/another_copy','#/page/first_copy']);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert.equal(await evaluate("document.querySelector('.ai-rules').scrollWidth<=document.querySelector('.ai-rules').clientWidth+1"),true);
  await click('#wiki-modal [data-modal-close]');
  for(const dryRun of [true,false]){
    const duplicateError=await evaluate(`WenShu.call('page.create',${JSON.stringify(entry('third_copy','骨骼绑定验收'))},{expectedRevision:${checked.revision},dryRun:${dryRun}}).then(()=>null,e=>e.code)`);
    assert.equal(duplicateError,'AI_RULE_VIOLATION');
  }
  assert.equal((await call('project.get')).revision,checked.revision);
  assert.deepEqual(errors,[]);
});

live('Markdown library opens a standard page, inserts a page reference, and reuses dropped files', async t=>{
 const b=await browser(t);
 const wait=expression=>b.evaluate(`new Promise((resolve,reject)=>{const until=Date.now()+5000;function check(){if(${expression})resolve(true);else if(Date.now()>until)reject(Error('未就绪 '+location.hash+' '+document.querySelector('#toast-region').textContent+' '+document.querySelector('#modal-content').textContent.slice(0,180)));else setTimeout(check,50);}check()})`);
 const click=selector=>b.evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
 const host=(await b.call('project.get')).pages.find(p=>!p.archived&&!p.kind);
 const openHost=async()=>{
  await b.evaluate("location.hash='/page/"+host.id+"'");
  await wait("document.querySelector('#main-content .wiki-block')&&WenShu.state().pageId==='"+host.id+"'");
 };
 await openHost();
 const file=`const t=new DataTransfer();t.items.add(new File(['# 验收说明\\n\\n标准页面正文'],'验证.md',{type:'text/markdown'}));`;
 await b.evaluate("(()=>{"+file+"document.querySelector('#main-content').dispatchEvent(new DragEvent('drop',{dataTransfer:t,bubbles:true,cancelable:true}))})()");
 await wait("document.querySelector('#wiki-modal[open] #confirm-import')");
 await click('#confirm-import');
 await wait("!document.querySelector('#wiki-modal[open]')");
 const first=await b.call('project.get');
 const page=first.pages.find(p=>p.markdownFile?.name==='验证.md');
 assert.equal(page.title,'验收说明');
 assert.equal(first.pages.find(p=>p.id===host.id).blocks.filter(x=>x.pageId===page.id).length,1);
 assert.equal(await b.evaluate(`!!document.querySelector('[data-tree-page="${page.id}"]')`),false);
 await click('#resource-library-button');
 await wait("document.querySelector('#resource-library-dialog[open] [data-resource-category=markdown]')");
 await click('[data-resource-category=markdown]');
 if(process.env.LUOJIAN_MD_SCREENSHOT){
  const {writeFile}=await import('node:fs/promises');
  const capture=await b.send('Page.captureScreenshot',{format:'png'});
  await writeFile(process.env.LUOJIAN_MD_SCREENSHOT,Buffer.from(capture.data,'base64'));
 }
 await click('[data-kind=markdown] [data-resource-open]');
 await wait("document.querySelector('[data-action=show-library]')&&document.querySelector('#main-content').innerText.includes('标准页面正文')");
 assert.equal(await b.evaluate('location.hash'),'#/page/'+page.id);
 assert.equal(await b.evaluate("document.querySelector('.md-source-filename').textContent"),'验证.md');
 await click('[data-action=show-library]');
 await wait("document.querySelector('#resource-library-dialog[open]')");
 await b.evaluate("document.querySelector('#resource-library-dialog').close()");
 await openHost();
 await click('#resource-library-button');
 await wait("document.querySelector('[data-kind=markdown] [data-resource-insert]')");
 await click('[data-kind=markdown] [data-resource-insert]');
 await wait("!document.querySelector('#resource-library-dialog[open]')");
 const project=await b.call('project.get');
 assert.equal(project.pages.filter(p=>p.markdownFile).length,1);
 assert.equal(project.pages.find(p=>p.id===host.id).blocks.filter(x=>x.type==='pageLink'&&x.pageId===page.id).length,2);
 assert.deepEqual(b.errors,[]);
});

live('Markdown page import switches to shared references without renaming, confirms collisions, and reuses edited originals',async t=>{
 const b=await browser(t);
 const wait=expression=>b.evaluate(`new Promise((resolve,reject)=>{const until=Date.now()+6000;function check(){if(${expression})resolve(true);else if(Date.now()>until)reject(Error('未就绪 '+location.hash+' '+document.querySelector('#toast-region').textContent+' '+document.querySelector('#modal-content').innerText.slice(0,250)));else setTimeout(check,40);}check()})`);
 const click=selector=>b.evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
 const host=(await b.call('project.get')).pages.find(p=>!p.archived&&!p.kind);
 await b.evaluate("location.hash='/page/"+host.id+"'");
 await wait('document.querySelector(".article-main [data-action=edit-page]")');
 await click('.article-main [data-action=edit-page]');
 const original='# 美术交付说明\n\n提交前核对贴图与模型。';
 const choose=async text=>{
  await wait("document.querySelector('[data-page-import]')");
  await click('[data-page-import]');
  await b.evaluate(`(()=>{const input=document.querySelector('[data-page-import-form] input[type=file]'),t=new DataTransfer();
    t.items.add(new File([${JSON.stringify(text)}],'灯光说明.md')); input.files=t.files; input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await wait("document.querySelector('[data-page-import-form] [type=submit]')?.disabled===false");
  assert.equal(await b.evaluate('document.querySelector("[name=markdownMode]:checked").value'),'append');
  await click('[name=replaceTitle]');
  await click('[name=markdownMode][value=reference]');
  await wait("document.querySelector('[data-reference-preview] .md-import-row')&&document.querySelector('[data-page-import-form] [type=submit]')?.disabled===false");
  assert.equal(await b.evaluate('document.querySelector("[name=replaceTitle]").checked'),false);
 };
 const apply=async()=>{
  await click('[data-page-import-form] [type=submit]');
  await wait("!document.querySelector('#wiki-modal[open]')");
 };
 await choose(original);await apply();
 const project=await b.call('project.get');
 const doc=project.pages.find(p=>p.markdownFile?.name==='灯光说明.md');
 const page=project.pages.find(p=>p.id===host.id);
 assert.equal(page.title,host.title);assert.equal(page.summary,host.summary);
 assert.deepEqual(page.blocks.slice(0,-1),host.blocks);
 assert.equal(page.blocks.at(-1).pageId,doc.id);
 await b.call('operations.apply',{ops:[{kind:'page:update',pageId:doc.id,patch:{title:'已修订的交付说明'}}]},{expectedRevision:project.revision});
 await choose(original);
 assert.match(await b.evaluate("document.querySelector('[data-reference-preview]').textContent"),/已修订的交付说明.*复用/);
 await apply();
 await choose('# 场景布光规范\n\n新的规范内容');
 assert.match(await b.evaluate("document.querySelector('.md-import-warning').innerText"),/已有文档「已修订的交付说明」/);
 assert.equal(await b.evaluate("document.querySelector('[data-page-import-form] [type=submit]').innerText"),'另建并引用');
 if(process.env.LUOJIAN_IMPORT_SCREENSHOT){
  const {writeFile}=await import('node:fs/promises');
  const capture=await b.send('Page.captureScreenshot',{format:'png'});
  await writeFile(process.env.LUOJIAN_IMPORT_SCREENSHOT,Buffer.from(capture.data,'base64'));
 }
 await b.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 assert.equal(await b.evaluate("document.querySelector('#wiki-modal').scrollWidth<=document.querySelector('#wiki-modal').clientWidth+1"),true);
 await click('[data-page-import-form] [data-modal-close]');
 const final=await b.call('project.get');
 assert.equal(final.pages.filter(p=>p.markdownFile).length,1);
 assert.deepEqual(final.pages.find(p=>p.id===host.id).blocks.slice(-2).map(b=>b.pageId),[doc.id,doc.id]);
 await b.send('Emulation.clearDeviceMetricsOverride');
 await choose('# 场景布光规范\n\n新的规范内容');
 await apply();
 const confirmed=await b.call('project.get');
 const prior=final.pages.find(p=>p.id===doc.id);
 assert.deepEqual(confirmed.pages.find(p=>p.id===doc.id),prior);
 const additional=confirmed.pages.find(p=>p.markdownFile&&p.id!==doc.id);
 assert.equal(additional.title,'场景布光规范');
 assert.deepEqual(confirmed.pages.find(p=>p.id===host.id).blocks.slice(-3).map(b=>b.pageId),[doc.id,doc.id,additional.id]);
 assert.deepEqual(b.errors,[]);
});

function previewTools(b){
 const wait=expression=>b.evaluate(`new Promise((resolve,reject)=>{const end=Date.now()+6500;function poll(){if(${expression})resolve(true);else if(Date.now()>end)reject(Error('未就绪 '+location.href+' '+document.body.innerText.slice(-430)));else setTimeout(poll,40);}poll()})`);
 const click=selector=>b.evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
 const capture=async key=>{
  if(!process.env[key])return;
  const {writeFile}=await import('node:fs/promises');
  await b.evaluate('document.fonts.ready.then(()=>true)');
  const shot=await b.send('Page.captureScreenshot',{format:'png'});
  await writeFile(process.env[key],Buffer.from(shot.data,'base64'));
 };
 const choose=(selector,text,name)=>b.evaluate(`(()=>{const field=document.querySelector(${JSON.stringify(selector)}),t=new DataTransfer();
   t.items.add(new File([${JSON.stringify(text)}],${JSON.stringify(name)},{type:'text/markdown'}));field.files=t.files;field.dispatchEvent(new Event('change',{bubbles:true}))})()`);
 return {wait,click,capture,choose};
}

live('image preview zooms at the pointer, pans, and returns to the filtered library without changing route',async t=>{
 const b=await browser(t),{click,wait,capture}=previewTools(b);
 await b.evaluate("location.hash='/page/guide'");
 await wait("document.querySelector('[data-lightbox=guide_image]')");
 await b.evaluate("document.querySelector('[data-lightbox=guide_image]').scrollIntoView({block:'center'})");
 const host=await b.evaluate('location.href'),initialScroll=await b.evaluate("document.querySelector('#main-content').scrollTop");
 const ready="document.querySelector('dialog.image-preview[open] img')?.naturalWidth===1200&&document.querySelector('.image-preview output').textContent!=='—'";
 const ratio=()=>b.evaluate("document.querySelector('.image-preview output').textContent");
 await click('[data-lightbox=guide_image]');await wait(ready);
 assert.equal(await ratio(),'100%');
 await capture('LUOJIAN_IMAGE_SCREENSHOT');
 const atPointer=()=>b.evaluate(`(()=>{const r=document.querySelector('.image-preview img').getBoundingClientRect();return [(815-r.left)/r.width,(490-r.top)/r.height,r.width]})()`);
 const start=await atPointer();
 await b.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:815,y:490,deltaX:0,deltaY:-450});
 await wait("document.querySelector('.image-preview img').width>2000");
 const enlarged=await atPointer();
 assert.ok(Math.abs(enlarged[0]-start[0])<.002&&Math.abs(enlarged[1]-start[1])<.002);
 const pan=()=>b.evaluate("document.querySelector('.image-preview__viewport').scrollLeft");
 const before=await pan();
 for(const [type,x] of [['mousePressed',815],['mouseMoved',725],['mouseReleased',725]]){
  await b.send('Input.dispatchMouseEvent',{type,x,y:490,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
 }
 assert.ok(Math.abs(await pan()-before-90)<2);
 await click('[data-image-fit]');assert.equal(await ratio(),'100%');
 await b.evaluate("document.querySelector('.image-preview img').dispatchEvent(new MouseEvent('dblclick',{clientX:700,clientY:500,bubbles:true,cancelable:true}))");
 assert.equal(await ratio(),'200%');
 await click('[data-image-actual]');assert.equal(await ratio(),'100%');
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await wait("!document.querySelector('.image-preview')");
 assert.equal(await b.evaluate("document.querySelector('#main-content').scrollTop"),initialScroll);
 await click('#resource-library-button');await wait("document.querySelector('[data-resource-category=image]')");
 await click('[data-resource-category=image]');
 const card='[data-kind=image] [data-resource-open]:has(img[src*="knowledge-overview"])';
 await b.evaluate(`document.querySelector(${JSON.stringify(card)}).focus()`);
 await click(card);await wait(ready);
 assert.equal(await b.evaluate('location.href'),host);
 assert.equal(await b.evaluate("document.querySelector('#resource-library-dialog').open"),true);
 await b.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await wait("document.querySelector('.image-preview img').width<=391");
 assert.equal(await b.evaluate("document.querySelector('.image-preview').scrollWidth<=390"),true);
 await click('[data-image-actual]');assert.equal(await ratio(),'100%');
 await click('[data-image-fit]');
 await b.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
 const pinch=(type,span)=>b.send('Input.dispatchTouchEvent',{type,touchPoints:span?[{x:195-span,y:410,id:1},{x:195+span,y:410,id:2}]:[]});
 await pinch('touchStart',45);await pinch('touchMove',90);await pinch('touchEnd');
 await wait("document.querySelector('.image-preview img').width>700");
 await capture('LUOJIAN_IMAGE_MOBILE_SCREENSHOT');
 await click('[data-image-close]');await wait("!document.querySelector('.image-preview')");
 assert.equal(await b.evaluate("document.querySelector('[data-resource-category=image]').getAttribute('aria-pressed')"),'true');
 assert.equal(await b.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(card)})`),true);
 await click(card);await wait(ready);await click('[data-image-details]');
 await wait("document.querySelector('[data-resource-page] [data-lightbox]')");
 await click('[data-resource-page] [data-lightbox]');await wait(ready);
 await click('[data-image-close]');
 assert.deepEqual(b.errors,[]);
});

live('Markdown from graph import opens a reusable document unless a diagram tag is present',async t=>{
 const b=await browser(t),{click,wait,capture,choose}=previewTools(b);
 const initial=await b.call('project.get');
 const graph='/graph.html?local='+initial.id;
 const source='# 版本验收说明\n\n## 核对范围\n\n- 页面引用\n- 图片细节';
 await b.navigate(graph);
 await choose('#import-file',source,'版本验收说明.md');
 await wait("document.querySelector('#confirm-markdown-document')");
 assert.equal(await b.evaluate("!!document.querySelector('#confirm-mindmap-import')"),false);
 await capture('LUOJIAN_GRAPH_MD_SCREENSHOT');
 await click('[data-import-as-graph]');
 await wait("document.querySelector('#confirm-mindmap-import')");
 await click('#modal-body [data-action=close-modal]');
 await choose('#import-file',source,'版本验收说明.md');
 await wait("document.querySelector('#confirm-markdown-document')");
 await click('#confirm-markdown-document');
 await new Promise(resolve=>setTimeout(resolve,200));
 await wait("window.WenShu?.state()?.surface==='wiki'&&document.querySelector('.md-source-filename')");
 const project=await b.call('project.get'),doc=project.pages.find(p=>p.markdownFile);
 assert.equal(project.documents.length,initial.documents.length);
 assert.equal(doc.title,'版本验收说明');
 assert.equal(await b.evaluate('location.hash'),'#/page/'+doc.id);
 await click('.article-main [data-action=edit-page]');
 await wait("document.querySelector('[data-page-import]')");
 await b.navigate(graph);
 await choose('#import-file',source,'版本验收说明.md');
 await wait("document.querySelector('#confirm-markdown-document')?.textContent==='打开已有文档'");
 await click('#modal-body [data-action=close-modal]');
 await choose('#import-file','# 任务\n\n正文先保留\n\n```mermaid\nflowchart LR\n A-->B\n```','图文混排.md');
 await wait("document.querySelector('#confirm-markdown-document')");
 assert.equal(await b.evaluate("document.querySelector('#confirm-markdown-document').textContent"),'导入并打开图表');
 await capture('LUOJIAN_GRAPH_MIXED_SCREENSHOT');
 await click('#confirm-markdown-document');
 await wait("!document.querySelector('#modal').open&&WenShu.state().surface==='graph'");
 const merged=(await b.call('project.get')).pages.find(p=>p.markdownFile?.name==='图文混排.md');
 assert.ok(merged.blocks.some(block=>block.content?.includes('正文先保留')));
 assert.ok(merged.blocks.some(block=>block.type==='diagram'));
 assert.equal(await b.evaluate('WenShu.state().documentId'),merged.blocks.find(block=>block.type==='diagram').docId);
 assert.deepEqual(b.errors,[]);
});

live('Markdown in workspace and library routes plain files to pages and pure Mermaid to a canvas',async t=>{
 const b=await browser(t),{click,wait,choose}=previewTools(b);
 const initial=await b.call('project.get'),source='# 灯光说明\n\n- 核对朝向\n- 查看光照';
 await choose('#markdown-file',source,'说明.md');
 await wait("document.querySelector('#confirm-import')");
 assert.equal(await b.evaluate("!!document.querySelector('[data-as-ordinary-page]')"),true);
 await click('#confirm-import');
 await wait("document.querySelector('.md-source-filename')?.textContent==='说明.md'");
 const doc=(await b.call('project.get')).pages.find(p=>p.markdownFile);
 assert.equal(doc.title,'灯光说明');
 await choose('#import-file',source,'说明.md');
 await wait("document.querySelector('#confirm-import')?.textContent==='打开已有文档'");
 await click('#confirm-import');
 await wait("!document.querySelector('#wiki-modal[open]')");
 const file='# 提审流程\n\n~~~mmd\nflowchart LR\nA-->B\n~~~';
 await choose('#import-file',file,'提审流程.md');
 await wait("document.querySelector('#confirm-import')?.textContent==='导入并打开图表'");
 await click('#confirm-import');
 await new Promise(resolve=>setTimeout(resolve,300));
 await wait("window.WenShu?.state().surface==='graph'&&document.querySelector('#doc-title')?.textContent==='提审流程'");
 const result=await b.call('project.get');
 assert.equal(result.documents.length,initial.documents.length+1);
 assert.equal(result.pages.length,initial.pages.length+1);
 const chart=result.documents.find(d=>d.markdownFile);
 assert.equal(chart.graph.edges.length,1);
 assert.equal(chart.markdownFile.name,'提审流程.md');
 await choose('#import-file',file,'提审流程.md');
 await wait("document.querySelector('#confirm-markdown-document')?.textContent==='打开已有图表'");
 await click('#confirm-markdown-document');
 assert.equal((await b.call('project.get')).revision,result.revision);
 assert.deepEqual(b.errors,[]);
});

live('image preview also works from the home page and graph library and closes when its source disappears',async t=>{
 const b=await browser(t),{click,wait}=previewTools(b);
 const project=await b.call('project.get');
 await b.call('home.module.add',{id:'photo',type:'content',block:{type:'image',id:'picture',url:'/assets/knowledge-overview.png',caption:'首页图片'}},{expectedRevision:project.revision});
 await wait("document.querySelector('[data-home-lightbox=picture]')");
 await b.evaluate("document.querySelector('[data-home-lightbox=picture]').focus()");
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
 await wait("document.querySelector('.image-preview[open] img')?.naturalWidth>0");
 await b.call('home.module.remove',{moduleId:'photo'},{expectedRevision:(await b.call('project.get')).revision});
 await wait("!document.querySelector('dialog.image-preview')");
 await b.navigate('/graph.html?local='+project.id);
 await click('#resource-library-button');
 await wait("document.querySelector('[data-resource-category=image]')");
 await click('[data-resource-category=image]');
 await click('[data-kind=image] [data-resource-open]');
 await wait("document.querySelector('.image-preview[open] img')?.naturalWidth>0");
 await click('[data-image-in]');
 await click('[data-image-close]');
 assert.equal(await b.evaluate('WenShu.state().surface'),'graph');
 assert.equal(await b.evaluate("document.querySelector('#resource-library-dialog').open"),true);
 assert.deepEqual(b.errors,[]);
});
