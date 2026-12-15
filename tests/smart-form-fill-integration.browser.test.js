import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { createResource } from '../public/core/resources.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { chooseButtonAction } from './helpers/smart-document-fixture.js';
import { writeLargeMp4Fixture } from './helpers/large-mp4-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function attachTab(cdp, targetId) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async (expression, userGesture = false) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, true);
  return { send, evaluate, click, waitFor: (expression, timeout) => waitUntil(() => evaluate(`Boolean(${expression})`), expression, timeout) };
}

async function openTab(cdp, url, browserContextId) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const tab = await attachTab(cdp, targetId);
  await tab.send('Page.navigate', { url });
  return tab;
}

async function waitUntil(check, message, timeout = 6000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
  assert.fail(`Timed out waiting for ${message}`);
}

test('an anonymous Chrome form handles the 6 GB attachment boundary and retries the same submission', {
  skip: !executable || !process.env.WENSHU_TEST_LARGE_ATTACHMENTS, timeout:330000,
}, async t => {
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), 'wenshu-6gb-form-'));
  const file = path.join(directory, 'inspection.mp4');
  let app, browser, cdp;
  t.after(async () => {
    cdp?.close();
    try { await browser?.dispose(); }
    finally {
      try { await app?.close(); }
      finally { await rm(directory, { recursive:true, force:true }); }
    }
  });
  await writeLargeMp4Fixture(file, 6_000_000_000);
  app = await createApp({ dataDir:path.join(directory, 'data'), wpsOAuthClient:null, automationTickMs:0 });
  const origin = `http://127.0.0.1:${app.port}`;
  const target = { resourceId:'intake', tableId:'table_1', viewId:'form' };
  const resource = createResource('smartTable', { id:target.resourceId, name:'视频登记' });
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:add', tableId:target.tableId, field:{ id:'video', title:'视频附件', type:'attachment' } },
    { type:'view:add', tableId:target.tableId, view:{ id:target.viewId, title:'登记视频', type:'form' } },
  ]);
  const post = (route, body, token) => fetch(origin + route, { method:'POST',
    headers:{ 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}) },
    body:JSON.stringify(body),
  });
  const created = await post('/api/projects', { name:'大附件表单', password:'large-form-editor', resources:[resource] });
  assert.equal(created.status, 201, await created.clone().text());
  const { project, token } = await created.json();
  const base = '/api/projects/' + project.id;
  const published = await post(base + '/smart-form-publication', {
    ...target, action:'publish', audience:'anyone', questionIds:['video'], requiredIds:['video'],
  }, token);
  assert.equal(published.status, 200, await published.clone().text());
  const { shareId } = await published.json();
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl, { timeoutMs:150000 });
  const form = await openTab(cdp, origin + '/smart-form.html#' + project.id + '/' + shareId);
  const field = '[data-form-attachment=video]';
  await form.waitFor(`document.querySelector('${field} input[type=file]')`);
  await form.evaluate("document.body.insertAdjacentHTML('beforeend','<input id=\"large-file\" type=\"file\">')");
  const { root } = await form.send('DOM.getDocument');
  const { nodeId } = await form.send('DOM.querySelector', { nodeId:root.nodeId, selector:'#large-file' });
  await form.send('DOM.setFileInputFiles', { nodeId, files:[file] });
  await form.evaluate(`(() => {
    window.pickVideo = file => {
      const input = document.querySelector('${field} input[type=file]');
      const selection = new DataTransfer();
      selection.items.add(file);
      input.files = selection.files;
      input.dispatchEvent(new Event('change'));
    };
    const source = document.querySelector('#large-file').files[0];
    pickVideo(new File([source, 'x'], source.name, { type:source.type }));
  })()`);
  assert.match(await form.evaluate(`document.querySelector('${field} [role=status]').textContent`), /6 GB/u);
  assert.equal(await form.evaluate(`document.querySelector('${field} ul').hidden`), true);
  await form.evaluate(`(() => {
    const send = window.fetch;
    window.fetch = async (url, options) => {
      const response = await send(url, options);
      if (String(url).endsWith('/submissions') && response.ok && !window.droppedLargeResponse) {
        window.droppedLargeResponse = true;
        throw new TypeError('Simulated response loss');
      }
      return response;
    };
    pickVideo(document.querySelector('#large-file').files[0]);
    document.querySelector('form').requestSubmit();
  })()`);
  await form.waitFor('window.droppedLargeResponse && !document.querySelector("form button[type=submit]")?.disabled', 130000);
  await form.evaluate("document.querySelector('form').requestSubmit()");
  await form.waitFor('document.querySelector("[data-form-status]").textContent.includes("你的回答已提交")', 130000);
  const ownerHeaders = { Authorization:'Bearer ' + token };
  const saved = await fetch(origin + base, { headers:ownerHeaders });
  const { project: durable } = await saved.json();
  const records = durable.resources[0].smartTable.tables[0].records.filter(record => record.values.video);
  assert.equal(records.length, 1);
  const [attachment] = records[0].values.video;
  assert.deepEqual([attachment.name, attachment.mime, attachment.size], ['inspection.mp4', 'video/mp4', 6_000_000_000]);
  const library = await fetch(origin + base + '/assets', { headers:ownerHeaders });
  assert.equal((await library.json()).assets.length, 1);
  assert.equal((await fetch(origin + attachment.url, { method:'HEAD' })).status, 401);
  const stored = await fetch(origin + attachment.url, { method:'HEAD', headers:ownerHeaders });
  assert.equal(stored.status, 200);
  assert.equal(stored.headers.get('content-length'), '6000000000');
  t.diagnostic('The anonymous form rejected 6 GB + 1 byte and a lost-response retry produced one 6 GB asset and one record.');
});

test('the editor publishes, opens, and revokes a standalone form that writes one durable record', {
  skip: !executable, timeout: 60000,
}, async t => {
  const dataDir = await mkdtemp(path.join(await realpath(tmpdir()), 'wenshu-browser-form-'));
  let app, browser, cdp;
  t.after(async () => {
    cdp?.close();
    try { await browser?.dispose(); }
    finally {
      try { await app?.close(); }
      finally { await rm(dataDir, { recursive:true, force:true }); }
    }
  });
  app = await createApp({ dataDir, wpsOAuthClient:null, automationTickMs:0 });
  const base = `http://127.0.0.1:${app.port}`;
  const target = { resourceId:'intake', tableId:'table_1', viewId:'intake_form' };
  const catalogFileId = 'parts_file';
  const resource = createResource('smartTable', { id:target.resourceId, name:'事项表' });
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:update', tableId:target.tableId, fieldId:'field_1', patch:{ title:'事项', required:true } },
    { type:'field:add', tableId:target.tableId, field:{ id:'private_note', type:'text', title:'内部备注' } },
    { type:'field:add', tableId:target.tableId, field:{ id:'photos', type:'attachment', title:'现场附件', required:true } },
    { type:'field:add', tableId:target.tableId, field:{ id:'camera', type:'attachment', title:'现场拍照',
      attachmentSettings:{ display:'thumbnail', cameraOnly:true } } },
    { type:'field:add', tableId:target.tableId, field:{ id:'signoff', type:'signature', title:'签名确认' } },
    { type:'field:add', tableId:target.tableId, field:{ id:'rating', type:'rating', title:'评分', ratingMaximum:3 } },
    { type:'table:add', table:{ id:'catalog', title:'物料目录', fields:[
      { id:'label', type:'text', title:'名称' }, { id:'amount', type:'number', title:'数量' },
      { id:'state', type:'select', title:'状态', options:['已备料', '待发料'] },
      { id:'date', type:'date', title:'交付日期', dateFormat:{ pattern:'YYYY/MM/DD', showTime:false, showWeekday:false } },
      { id:'private_cost', type:'text', title:'内部成本' },
    ], records:[
      { id:'part_a', values:{ label:'物料甲', amount:2, state:'待发料', date:'2026-11-30T10:30:00', private_cost:'成本甲样本' } },
      { id:'part_b', values:{ label:'物料乙', amount:5, state:'已备料', date:'2026-12-01', private_cost:'成本乙样本' } },
    ], views:[{ id:'catalog_grid', type:'grid', title:'目录' }] } },
    ...['manual_single', 'manual_multi'].map(id => ({ type:'field:add', tableId:target.tableId, field:{
      id, type:'recordLink', title:id === 'manual_single' ? '首选物料' : '备选物料',
      recordLinkSettings:{ tableId:'catalog', multiple:id === 'manual_multi', displayFieldIds:['label', 'amount', 'state', 'date'],
        ...(id === 'manual_multi' ? { sourceResourceId:catalogFileId } : {}) },
    } })),
    { type:'field:add', tableId:target.tableId, field:{ id:'fill_button', type:'button', title:'填写' } },
    { type:'view:add', tableId:target.tableId, view:{ id:target.viewId, type:'form', title:'登记事项' } },
    { type:'record:add', tableId:target.tableId, record:{ id:'existing', values:{ field_1:'内部原记录', private_note:'合成保密备注' } } },
  ]);
  resource.smartTable.activeTableId = target.tableId;
  const catalog = resource.smartTable.tables.find(table => table.id === 'catalog');
  const catalogFile = createResource('smartTable', { id:catalogFileId, name:'跨文件物料',
    smartTable:{ version:1, activeTableId:catalog.id, tables:[catalog] } });
  const stamp = '2026-11-24T09:00:00.000Z';
  const password = 'test-editor-password';
  const created = await fetch(`${base}/api/projects`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({
    name:'真实服务表单验证', password, nickname:'验证编辑者', resources:[resource, catalogFile], pages:[{
      id:'intake_page', kind:'smartTable', title:'事项表', resourceId:target.resourceId, createdAt:stamp, updatedAt:stamp, blocks:[],
    }],
  }) });
  const { project } = await created.json();
  assert.equal(created.status, 201);

  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const editor = await openTab(cdp, `${base}/?project=${project.id}#/page/intake_page`);
  await editor.waitFor('document.querySelector("#join-form")');
  await editor.evaluate(`(() => {
    const join = document.querySelector('#join-form');
    join.elements.role.value = 'editor';
    join.elements.role.dispatchEvent(new Event('change', { bubbles:true }));
    join.elements.password.value = ${JSON.stringify(password)};
    join.elements.nickname.value = '验证编辑者';
    join.requestSubmit();
  })()`);
  await editor.waitFor('window.WenShu?.state().writable && document.querySelector(".sd-editor [data-smart-grid]")');
  const openShare = async () => {
    await editor.click('[data-action=view-menu][data-view-id=intake_form]');
    await editor.waitFor('document.querySelector("[data-action=form-share]")');
    await editor.click('[data-action=form-share]');
    await editor.waitFor('document.querySelector("[data-share-state]")');
  };
  await openShare();
  assert.equal(await editor.evaluate(`document.querySelector('[data-share-state]').textContent`), '尚未开启分享');
  assert.equal(await editor.evaluate(`Boolean(document.querySelector('[name=formShareQuestion][value=photos]'))`), true);
  assert.equal(await editor.evaluate(`Boolean(document.querySelector('[name=formShareQuestion][value=signoff]'))`), true);
  assert.equal(await editor.evaluate(`Boolean(document.querySelector('[name=formShareQuestion][value=rating]'))`), true);
  assert.match(await editor.evaluate(`document.querySelector('[name=formShareQuestion][value=manual_multi]')
    .closest('.sd-share-question').querySelector('[data-share-link-source]').textContent`), /跨文件物料 \/ 物料目录/);
  await editor.evaluate(`(() => {
    const share = document.querySelector('[data-smart-form-share]').closest('form');
    share.elements.formShareAudience.value = 'anyone';
    for (const control of share.querySelectorAll('input[name=formShareQuestion]')) {
      if (control.checked !== ['field_1', 'photos', 'camera', 'signoff', 'rating', 'manual_single', 'manual_multi'].includes(control.value)) control.click();
    }
    share.querySelector('[name=formShareRequired][value=manual_single]').click();
    share.requestSubmit(share.querySelector('footer button.sd-primary'));
  })()`);
  await editor.waitFor('document.querySelector("[data-panel-error]").textContent.includes("请确认")');
  assert.equal(await editor.evaluate('Boolean(document.querySelector("[name=formShareUrl]"))'), false);
  await editor.click('[name=formShareApproveLinks]');
  await editor.evaluate('document.querySelector("[data-panel-form]").requestSubmit()');
  await editor.waitFor(`document.querySelector('[name=formShareUrl]')?.value`);
  const publicLink = await editor.evaluate(`document.querySelector('[name=formShareUrl]').value`);
  const shared = new URL(publicLink);
  assert.deepEqual([shared.origin, shared.pathname], [base, '/smart-form.html']);
  assert.match(shared.hash, new RegExp(`^#${project.id}/sf_[a-f0-9]{48}$`, 'u'));
  await editor.click('[data-panel-form] [data-action=panel-cancel]');
  await editor.waitFor('!document.querySelector("[data-smart-form-share]")');

  await editor.click('thead [data-action=field-edit][data-field-id=fill_button]');
  await editor.waitFor('document.querySelector("[data-button-flow-choice]")');
  await editor.evaluate(`(() => {
    const settings = document.querySelector('[data-button-flow-choice]').closest('form');
    (${chooseButtonAction})('openForm');
    for (const [name, value] of [['buttonFormView', 'intake_form'], ['buttonFormDestination', 'published']]) {
      const control = settings.elements.namedItem(name);
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles:true }));
    }
    settings.requestSubmit();
  })()`);
  await editor.waitFor('!document.querySelector("[data-button-flow-choice]")');
  await editor.click('.sd-editor [data-action=save]');
  await editor.waitFor(`document.querySelector('.sd-editor [data-smart-status]')?.textContent.includes('已保存')`);
  await editor.click('[data-smart-button][data-record-id=existing][data-button-field-id=fill_button]');
  const popup = await waitUntil(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    return targetInfos.find(item => item.type === 'page' && item.url.startsWith(`${publicLink}/sft_`));
  }, 'a ticket-bound form opened by the record button');
  const desktopFill = await attachTab(cdp, popup.targetId);
  await desktopFill.waitFor('document.querySelector("[name=field_1]")');
  assert.ok(await desktopFill.evaluate(`document.querySelector('[data-form-attachment=camera]').textContent.includes('移动端拍摄')`));
  assert.equal(await desktopFill.evaluate(`!!document.querySelector('[data-form-attachment=camera] [data-form-attachment-camera]')`), false);
  assert.match(await desktopFill.evaluate(`document.querySelector('[data-form-signature=signoff]').textContent`), /移动端.*签名/);
  assert.equal(await desktopFill.evaluate(`!!document.querySelector('[data-form-signature=signoff] [data-signature-open]')`), false);
  const { targetId:mobileTarget } = await cdp.send('Target.createTarget', { url:'about:blank' });
  const fill = await attachTab(cdp, mobileTarget);
  await fill.send('Page.enable');
  await fill.send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:true });
  await fill.send('Emulation.setTouchEmulationEnabled', { enabled:true });
  await fill.send('Page.addScriptToEvaluateOnNewDocument', { source:`
    Object.defineProperty(navigator, 'userAgentData', { value: { mobile:true } });
    navigator.mediaDevices.getUserMedia = async () => {
      const frame = Object.assign(document.createElement('canvas'), { width:64, height:48 });
      const canvas = frame.getContext('2d');
      const paint = () => { canvas.fillStyle = 'seagreen'; canvas.fillRect(0, 0, 64, 48); };
      paint();
      const stream = frame.captureStream(10);
      window.formCameraTrack = stream.getVideoTracks()[0];
      requestAnimationFrame(paint);
      return stream;
    };
  ` });
  await fill.send('Page.navigate', { url:popup.url });
  await fill.waitFor(`document.querySelector('[data-form-attachment=camera] [data-form-attachment-camera]')`);
  assert.deepEqual(await fill.evaluate(`[
    document.querySelector('h1').textContent,
    [...document.querySelector('form').elements].map(node => node.name).filter(Boolean),
    ['合成保密备注', '内部原记录', '内部备注'].some(text => document.body.innerHTML.includes(text)),
  ]`), ['登记事项', ['field_1'], false]);
  const answer = '通过独立表单新增的合成记录';
  await fill.evaluate(`document.querySelector('[name=field_1]').value = ${JSON.stringify(answer)}; document.querySelector('form').requestSubmit()`);
  await fill.waitFor(`document.querySelector('[data-form-status]').textContent.includes('现场附件')`);
  const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhioAAAAASUVORK5CYII=', 'base64');
  const file = path.join(dataDir, 'inspection.png');
  await writeFile(file, original);
  const { root } = await fill.send('DOM.getDocument');
  const { nodeId } = await fill.send('DOM.querySelector', { nodeId:root.nodeId, selector:'[data-form-attachment=photos] input[type=file]' });
  await fill.send('DOM.setFileInputFiles', { nodeId, files:[file] });
  await fill.waitFor(`document.querySelector('[data-form-attachment=photos] ul').textContent.includes('inspection.png')`);
  await fill.evaluate(`document.querySelector('form').requestSubmit()`);
  await fill.waitFor('document.querySelector("[data-form-status]").textContent.includes("首选物料")');
  const single = '[aria-label="选择首选物料的关联记录"]';
  const multi = '[aria-label="选择备选物料的关联记录"]';
  const confirmLink = 'dialog[open] [data-form-link-confirm]';
  const visibleCandidates = `Array.from(document.querySelectorAll('dialog[open] [data-record-link-row]:not([hidden])'), row => row.dataset.recordLinkRow)`;
  await fill.click(single);
  await fill.waitFor('document.querySelector("[data-record-link-option=part_a]")');
  assert.deepEqual(await fill.evaluate(visibleCandidates), ['part_a','part_b']);
  assert.equal(await fill.evaluate(`document.querySelector('dialog[open]').textContent.includes('内部成本')`), false);
  await fill.evaluate(`(() => {
    const search = document.querySelector('[data-record-link-search]');
    search.value = '物料乙';
    search.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.deepEqual(await fill.evaluate(visibleCandidates), ['part_b']);
  await fill.click('[data-record-link-option=part_b]');
  await fill.click(confirmLink);
  await fill.click(single);
  await fill.waitFor('document.querySelector("[data-record-link-option=part_b]")?.checked');
  await fill.click('[data-record-link-option=part_a]');
  assert.equal(await fill.evaluate('document.querySelector("[data-record-link-option=part_b]").checked'), false);
  await fill.click('dialog[open] footer button:first-child');
  assert.equal(await fill.evaluate('document.querySelector(".sf-record-link-chip > span").textContent'), '物料乙');
  await fill.click(multi);
  await fill.waitFor('document.querySelector("[data-record-link-option=part_a]")');
  await fill.click('[data-record-link-list-toggle=sorts]');
  await fill.click('[data-record-link-list-add=sorts]');
  await fill.evaluate(`(() => {
    const control = document.querySelector('[data-record-link-list-field]');
    control.value = 'state';
    control.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  assert.deepEqual(await fill.evaluate(visibleCandidates), ['part_b','part_a']);
  await fill.evaluate(`(() => {
    for (const [selector, value] of [['[data-record-link-list-field]', 'amount'], ['[data-record-link-list-direction]', 'desc']]) {
      const control = document.querySelector(selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles:true }));
    }
  })()`);
  assert.deepEqual(await fill.evaluate(visibleCandidates), ['part_b','part_a']);
  assert.equal(await fill.evaluate('document.querySelector(".sf-record-link-dialog[open]").getBoundingClientRect().width < innerWidth'), true);
  await fill.click('[data-record-link-list-toggle=filters]');
  await fill.click('[data-record-link-list-add=filters]');
  await fill.evaluate(`(() => {
    const rule = document.querySelector('[data-record-link-list-filter]');
    for (const [selector, value] of [
      ['[data-record-link-list-field]', 'date'], ['[data-record-link-list-operator]', 'eq'], ['[data-record-link-list-value]', '2026-11-30'],
    ]) {
      const control = rule.querySelector(selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles:true }));
    }
  })()`);
  assert.deepEqual(await fill.evaluate(visibleCandidates), ['part_a']);
  await fill.click('[data-record-link-list-filter] [data-record-link-list-remove]');
  assert.deepEqual(await fill.evaluate(visibleCandidates), ['part_b','part_a']);
  await fill.click('[data-record-link-option=part_b]');
  await fill.click('[data-record-link-option=part_a]');
  await fill.click(confirmLink);
  assert.deepEqual(await fill.evaluate(`Array.from(document.querySelectorAll('.sf-record-link-chip > span'), chip => chip.textContent)`),
    ['物料乙','物料乙','物料甲']);
  await fill.click('[data-form-attachment=camera] [data-form-attachment-camera]');
  await fill.waitFor(`document.querySelector('[data-form-attachment=camera] video').videoWidth === 64`);
  await fill.click('[data-form-attachment=camera] [data-form-attachment-take]');
  await fill.waitFor(`document.querySelector('[data-form-attachment=camera] ul').textContent.includes('.jpg') && window.formCameraTrack.readyState === 'ended'`);
  const signoff = '[data-form-signature=signoff]';
  await fill.click(`${signoff} [data-signature-open]`);
  await fill.click('[data-signature-start]');
  const canvas = await fill.evaluate(`(() => {
    const rect = document.querySelector('[data-signature-canvas]').getBoundingClientRect();
    return { x:rect.left+24, y:rect.top+24, width:rect.width };
  })()`);
  assert.ok(canvas.width > 150 && canvas.width < 390);
  const touch = (type, dx, dy) => fill.send('Input.dispatchTouchEvent', {
    type, touchPoints:type === 'touchEnd' ? [] : [{ x:canvas.x+dx, y:canvas.y+dy }],
  });
  await touch('touchStart', 0, 0);
  await touch('touchMove', 45, 10);
  await touch('touchMove', 75, 40);
  await touch('touchEnd');
  await fill.click('[data-signature-save-template]');
  await fill.waitFor(`document.querySelector('[data-signature-select="0"]')`);
  assert.equal(await fill.evaluate(`document.querySelector('${signoff} [data-signature-value]').value`), '');
  await fill.click('[data-signature-select="0"]');
  const signature = await fill.evaluate(`JSON.parse(document.querySelector('${signoff} [data-signature-value]').value)`);
  assert.equal(signature.format, 'wenshu-signature');
  assert.ok(signature.strokes[0].length > 1);
  await fill.waitFor(`document.querySelector('${signoff} [data-signature-preview] svg path')`);
  assert.equal(await fill.evaluate(`document.querySelectorAll('[data-form-rating=rating] [data-rating-star]').length`), 3);
  await fill.click('[data-form-rating=rating] [data-rating-star="2"]');
  await fill.evaluate(`(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      const response = await send(url, options);
      if (String(url).endsWith('/submissions') && response.ok && !window.droppedSubmission) {
        window.droppedSubmission = true;
        throw new TypeError('Simulated lost acknowledgement');
      }
      return response;
    };
    document.querySelector('form').requestSubmit();
  })()`);
  await fill.waitFor(`document.querySelector('[data-form-submit]').textContent === '重试提交'`);
  await fill.click('[data-form-submit]');
  await fill.waitFor(`document.querySelector('h1').textContent === '提交成功'`);

  const rowValues = `Array.from(document.querySelectorAll('.sd-editor [data-cell-field=field_1]'), node => node.value)`;
  await editor.waitFor(`${rowValues}.includes(${JSON.stringify(answer)})`);
  assert.deepEqual(await editor.evaluate(rowValues), ['内部原记录', answer]);

  const stillOpen = await openTab(cdp, publicLink);
  await stillOpen.waitFor('document.querySelector("[name=field_1]")');
  await stillOpen.click(single);
  await stillOpen.waitFor('document.querySelector("[data-record-link-option=part_a]")');
  await stillOpen.click('[data-record-link-option=part_a]');
  await stillOpen.click(confirmLink);
  await stillOpen.evaluate(`(() => {
    document.querySelector('[name=field_1]').value = '撤销后填写的合成数据';
    const input = document.querySelector('[data-form-attachment=photos] input[type=file]');
    const files = new DataTransfer();
    files.items.add(new File(['合成透传'], 'test.txt', { type:'text/plain' }));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  await openShare();
  await editor.click('[name=disableFormShare]');
  await editor.waitFor(`document.querySelector('[data-share-state]')?.textContent === '尚未开启分享' && !document.querySelector('[name=formShareUrl]')`);
  await stillOpen.evaluate(`document.querySelector('form').requestSubmit()`);
  await stillOpen.waitFor(`document.querySelector('h1').textContent === '表单不可用'`);
  assert.equal(await stillOpen.evaluate(`document.querySelector('[data-form-submit]').disabled`), true);
  const revoked = await openTab(cdp, publicLink);
  await revoked.waitFor(`document.querySelector('h1').textContent === '表单不可用'`);
  assert.equal(await revoked.evaluate(`Boolean(document.querySelector('[name=field_1]'))`), false);

  const saved = JSON.parse(await readFile(path.join(dataDir, `${project.id}.json`), 'utf8'));
  assert.deepEqual(saved.project.resources.find(entry => entry.id === target.resourceId).smartTable.tables[0].records
    .map(row => row.values.field_1), ['内部原记录', answer]);
  const submitted = saved.project.resources.find(entry => entry.id === target.resourceId).smartTable.tables[0].records.at(-1).values;
  assert.equal(submitted.photos[0].name, 'inspection.png');
  assert.equal(submitted.photos[0].size, original.length);
  assert.equal(submitted.camera[0].mime, 'image/jpeg');
  assert.deepEqual(submitted.signoff, signature);
  assert.equal(submitted.rating, 2);
  assert.deepEqual(submitted.manual_single, ['part_b']);
  assert.deepEqual(submitted.manual_multi, ['part_b', 'part_a']);
  assert.equal(saved.project.revision, project.revision + 2, 'only the button configuration and form submission write project revisions');
  assert.deepEqual(saved.project.resources.find(entry => entry.id === target.resourceId).smartTable.tables[0].fields
    .find(field => field.id === 'fill_button').buttonSettings.action, { type:'openForm', viewId:'intake_form', published:true });
});

test('a published form updates only selected cross-table results and submits answers without changing source records', {
  skip: !executable, timeout: 60000,
}, async t => {
  const temp = await realpath(tmpdir());
  const dataDir = await mkdtemp(path.join(temp, 'wenshu-browser-form-results-'));
  let app, browser, cdp;
  t.after(async () => {
    cdp?.close();
    try { await browser?.dispose(); }
    finally {
      try { await app?.close(); }
      finally {
        const checked = await realpath(dataDir);
        assert.equal(path.dirname(checked), temp);
        assert.ok(path.basename(checked).startsWith('wenshu-browser-form-results-'));
        await rm(checked, { recursive:true, force:true });
      }
    }
  });
  app = await createApp({ dataDir, wpsOAuthClient:null, automationTickMs:0 });
  const base = `http://127.0.0.1:${app.port}`;
  const link = { id:'match_stock', type:'recordLink', title:'匹配物料', recordLinkSettings:{
    tableId:'stock', multiple:true, mode:'automatic', rules:[{ targetFieldId:'catalog_code', currentFieldId:'code' }],
  } };
  const fromStock = (id, title, targetFieldId, aggregation, type = 'lookup') => ({
    id, title, type, lookupSettings:{ source:'relation', linkFieldId:link.id, targetFieldId, aggregation },
  });
  const catalog = {
    id:'stock', title:'库存来源台账', views:[{ id:'stock_grid', type:'grid', title:'库存' }],
    fields:[
      { id:'catalog_title', type:'text', title:'物料名称' },
      { id:'catalog_code', type:'barcode', title:'库存编码' },
      { id:'catalog_spec', type:'text', title:'库存规格' },
      { id:'catalog_quantity', type:'number', title:'数量' },
      { id:'catalog_private', type:'text', title:'来源保密字段' },
    ],
    records:[
      { id:'source_secret_a', values:{ catalog_title:'电饭煲', catalog_code:'3001', catalog_spec:'CFXB-4L', catalog_quantity:210, catalog_private:'采购成本甲' } },
      { id:'source_secret_b', values:{ catalog_title:'热水壶', catalog_code:'3002', catalog_spec:'M-2L', catalog_quantity:87, catalog_private:'采购成本乙' } },
      { id:'source_secret_c', values:{ catalog_title:'无关库存丙', catalog_code:'3003', catalog_spec:'仅存在于源记录', catalog_quantity:999, catalog_private:'采购成本丙' } },
      { id:'source_secret_d', values:{ catalog_code:'3004', catalog_spec:'无名称规格', catalog_quantity:2, catalog_private:'采购成本丁' } },
    ],
  };
  const resource = createResource('smartTable', { id:'intake', name:'出库登记' });
  resource.smartTable = normalizeSmartDocument({ version:1, activeTableId:'outbound', tables:[{
    id:'outbound', title:'出库登记', views:[{ id:'outbound_grid', type:'grid', title:'明细' }, { id:'outbound_form', type:'form', title:'出库表单' }],
    fields:[
      { id:'code', type:'barcode', title:'物料编码', required:true },
      { id:'quantity', type:'number', title:'出库数量', required:true },
      { id:'internal_note', type:'text', title:'内部备注' },
      link, fromStock('spec', '型号规格', 'catalog_spec', 'ToString'),
      fromStock('balance', '当前库存', 'catalog_quantity', 'Sum', 'statistic'),
      fromStock('private_lookup', '未勾选的引用', 'catalog_private', 'ToString'),
    ],
    records:[{ id:'prior', values:{ code:'3002', quantity:1, internal_note:'明细旧记录保密值' } }],
  }, catalog] });
  const password = 'test-live-form-editor';
  const stamp = '2026-11-25T03:00:00.000Z';
  const created = await fetch(`${base}/api/projects`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({
    name:'发布表单回显隔离验证', password, nickname:'表单发布者', resources:[resource], pages:[{
      id:'outbound_page', kind:'smartTable', title:'出库登记', resourceId:resource.id, createdAt:stamp, updatedAt:stamp, blocks:[],
    }],
  }) });
  assert.equal(created.status, 201);
  const { project } = await created.json();
  const storedProject = async () => JSON.parse(await readFile(path.join(dataDir, `${project.id}.json`), 'utf8')).project;
  const persistedTables = saved => saved.resources.find(entry => entry.id === resource.id).smartTable.tables;
  const originalTables = persistedTables(await storedProject());
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const editor = await openTab(cdp, `${base}/?project=${project.id}#/page/outbound_page`);
  await editor.waitFor('document.querySelector("#join-form")');
  await editor.evaluate(`(() => {
    const join = document.querySelector('#join-form');
    join.elements.role.value = 'editor';
    join.elements.role.dispatchEvent(new Event('change', { bubbles:true }));
    join.elements.password.value = ${JSON.stringify(password)};
    join.elements.nickname.value = '表单发布者';
    join.requestSubmit();
  })()`);
  await editor.waitFor('window.WenShu?.state().writable && document.querySelector(".sd-editor [data-smart-grid]")');
  await editor.click('[data-action=view-menu][data-view-id=outbound_form]');
  await editor.waitFor('document.querySelector("[data-action=form-share]")');
  await editor.click('[data-action=form-share]');
  await editor.waitFor('document.querySelector("[data-share-state]")');
  const outputIds = ['match_stock', 'spec', 'balance'];
  assert.deepEqual(await editor.evaluate(`[...document.querySelectorAll('[name=formShareOutput]')].map(control => [control.value, control.checked])`),
    [...outputIds, 'private_lookup'].map(id => [id, false]));
  await editor.click('[name=formShareQuestion][value=code]');
  assert.deepEqual(await editor.evaluate(`[...document.querySelectorAll('[name=formShareOutput]:disabled')].map(node => node.value)`),
    [...outputIds, 'private_lookup']);
  await editor.click('[name=formShareQuestion][value=code]');
  await editor.evaluate(`(() => {
    const form = document.querySelector('[data-smart-form-share]').closest('form');
    form.elements.formShareAudience.value = 'anyone';
    for (const input of form.querySelectorAll('[name=formShareQuestion]')) {
      if (input.checked !== ['code', 'quantity'].includes(input.value)) input.click();
    }
    for (const id of ${JSON.stringify(outputIds)}) form.querySelector('[name=formShareOutput][value=' + id + ']').click();
    form.requestSubmit(form.querySelector('footer button.sd-primary'));
  })()`);
  await editor.waitFor('document.querySelector("[name=formShareUrl]")?.value');
  const publicLink = await editor.evaluate('document.querySelector("[name=formShareUrl]").value');
  assert.deepEqual(await editor.evaluate(`[...document.querySelectorAll('[name=formShareOutput]:checked')].map(node => node.value)`), outputIds);

  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const fill = await openTab(cdp, 'about:blank', browserContextId);
  await fill.send('Page.enable');
  await fill.send('Runtime.enable');
  await fill.send('Emulation.setDeviceMetricsOverride', { width:375, height:680, deviceScaleFactor:1, mobile:false });
  await fill.send('Page.addScriptToEvaluateOnNewDocument', { source:`
    window.formTraffic = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (resource, init) => {
      const response = await originalFetch(resource, init);
      const url = typeof resource === 'string' ? resource : resource.url;
      if (url.includes('/api/smart-forms/')) window.formTraffic.push({
        url, method:init?.method ?? 'GET', sent:init?.body ? JSON.parse(init.body) : null,
        received:await response.clone().json(),
      });
      return response;
    };
  ` });
  await fill.send('Page.navigate', { url:publicLink });
  await fill.waitFor('document.querySelector("[name=code]")');
  const traffic = () => fill.evaluate('window.formTraffic');
  const texts = () => fill.evaluate(`[...document.querySelectorAll('output[data-form-output]')].map(control => control.textContent.trim())`);
  const change = (field, value) => fill.evaluate(`(() => {
    const input = document.querySelector('[name=' + ${JSON.stringify(field)} + ']');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.deepEqual(await fill.evaluate(`[
    [...document.querySelector('form').elements].map(node => node.name).filter(Boolean),
    [...document.querySelectorAll('output[data-form-output]')].map(node => [node.dataset.formOutput, node.isContentEditable]),
  ]`), [['code', 'quantity'], outputIds.map(id => [id, false])]);
  const initialOutputs = await texts();
  assert.deepEqual((await traffic())[0].received.outputs.map(item => [item.id, item.inputIds]), outputIds.map(id => [id, ['code']]));
  await change('quantity', '7');
  await change('code', '3001');
  await fill.waitFor('document.querySelector("[data-form-output=spec]")?.textContent.includes("CFXB-4L")');
  assert.deepEqual(await texts(), ['电饭煲', 'CFXB-4L', '210']);
  await change('code', '3002');
  await fill.waitFor('document.querySelector("[data-form-output=spec]")?.textContent.includes("M-2L")');
  assert.deepEqual(await texts(), ['热水壶', 'M-2L', '87']);
  await change('code', '3004');
  await fill.waitFor('document.querySelector("[data-form-output=spec]")?.textContent.includes("无名称规格")');
  assert.deepEqual((await texts()).slice(1), ['无名称规格', '2']);
  await change('code', '');
  await waitUntil(async () => JSON.stringify(await texts()) === JSON.stringify(initialOutputs), 'cleared read-only results');
  assert.deepEqual(persistedTables(await storedProject()), originalTables, 'before submit, previews leave the record and source tables unchanged');
  await change('code', '3001');
  await fill.waitFor('document.querySelector("[data-form-output=spec]")?.textContent.includes("CFXB-4L")');
  const live = (await traffic()).filter(entry => entry.url.endsWith('/preview'));
  assert.deepEqual(live.map(entry => entry.sent.values), [{ code:'3001' }, { code:'3002' }, { code:'3004' }, { code:'3001' }]);
  for (const entry of live) assert.deepEqual(Object.keys(entry.received.outputs).sort(), [...outputIds].sort());
  assert.equal(/source_secret_[a-d]|采购成本[甲乙丙丁]|private_lookup|明细旧记录保密值|无关库存丙|仅存在于源记录|库存来源台账/u.test(JSON.stringify(await traffic())), false);
  assert.equal(await fill.evaluate(`/采购成本|未勾选的引用|明细旧记录保密值|无关库存丙/u.test(document.body.textContent)`), false);

  await fill.evaluate('document.querySelector("form").requestSubmit()');
  await fill.waitFor('document.querySelector("h1").textContent === "提交成功"');
  const formPost = (await traffic()).find(entry => entry.url.endsWith('/submissions'));
  assert.deepEqual(formPost.sent.values, { code:'3001', quantity:7 });
  const saved = await storedProject();
  const [outbound, stock] = persistedTables(saved);
  assert.deepEqual(stock, originalTables[1]);
  assert.deepEqual(outbound.records[0], originalTables[0].records[0]);
  assert.equal(outbound.records.length, originalTables[0].records.length + 1);
  const submitted = outbound.records.at(-1).values;
  assert.deepEqual([submitted.code, submitted.quantity], ['3001', 7]);
  assert.ok([...outputIds, 'private_lookup'].every(id => submitted[id] == null));
  assert.equal(saved.revision, project.revision + 1);
});
