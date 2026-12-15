import {localDemoRoute} from './helpers/local-demo.js';
import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium, connectCDP} from '../server/render-cdp.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function launch(t,{local=false}={}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'luojian-board-page-'));
  const app = await createApp({dataDir, host: '127.0.0.1', port: 0});
  const browser = await launchChromium({executable});
  const cdp = await connectCDP(browser.webSocketUrl);
  t.after(async () => { cdp.close(); try { await browser.dispose(); } finally { await app.close(); await rm(dataDir, {recursive: true, force: true}); } });
  const {targetId} = await cdp.send('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await cdp.send('Target.attachToTarget', {targetId, flatten: true});
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) assert.fail(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = async expression => {
    for (let attempt = 0; attempt < 240; attempt++) {
      if (await evaluate(`(()=>{try{return Boolean(${expression})}catch{return false}})()`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`${expression}\n${await evaluate('document.body?.innerText.slice(-1500)')}`);
  };
  await send('Page.enable');await useTestNickname(send); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {width: 1480, height: 1050, deviceScaleFactor: 1, mobile: false});
  const route=local?await localDemoRoute(send,evaluate,app):'/';
  await send('Page.navigate', {url: `http://127.0.0.1:${app.port}${route}`});
  await wait('window.WenShu?.state().projectId && !window.WenShu.state().projectOperationBusy');
  const poll = async expression => {
    for (let attempt = 0; attempt < 240; attempt++) {
      if (await evaluate(`(async()=>{try{return Boolean(await (${expression}))}catch{return false}})()`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`poll: ${expression}\n${await evaluate('document.body?.innerText.slice(-1500)')}`);
  };
  async function reload() {
    // Page.reload can resolve before the old canvas disappears.
    const loaded = Promise.withResolvers();
    const unsubscribe = cdp.on('Page.loadEventFired', (_, id) => {
      if (id === sessionId) loaded.resolve();
    });
    const timer = setTimeout(() => loaded.reject(new Error('reload timed out')), 20000);
    try { await Promise.all([send('Page.reload'), loaded.promise]); }
    finally { unsubscribe(); clearTimeout(timer); }
  }
  return {send, evaluate, wait, poll, reload};
}

// 在画布中心派发一次完整指针手势（按下→抬起），可带位移形成拖拽。
const canvasGesture = (b, dx = 0, dy = 0) => b.evaluate(`((dx,dy)=>{
  const canvas=document.querySelector('.board-canvas'),rect=canvas.getBoundingClientRect();
  const x=rect.x+rect.width/2,y=rect.y+rect.height/2,base={bubbles:true,cancelable:true,pointerId:7,pointerType:'mouse',isPrimary:true};
  canvas.dispatchEvent(new PointerEvent('pointerdown',{...base,clientX:x,clientY:y,button:0,buttons:1}));
  if(dx||dy)canvas.dispatchEvent(new PointerEvent('pointermove',{...base,clientX:x+dx,clientY:y+dy,button:0,buttons:1}));
  canvas.dispatchEvent(new PointerEvent('pointerup',{...base,clientX:x+dx,clientY:y+dy,button:0,buttons:0}));
  return {x,y};
})(${dx},${dy})`);

async function createBoardPage(b) {
  const {page, operations} = createTypedPageOperations('board', '评审白板', {icon: '⬡'}, {});
  await b.evaluate(`WenShu.call('operations.apply',{ops:${JSON.stringify(operations)}},{expectedRevision:WenShu.state().revision})`);
  await b.evaluate(`WenShu.call('ui.navigate',{route:'page',pageId:${JSON.stringify(page.id)}})`);
  await b.wait(`document.querySelector('.board-canvas')`);
  return page.id;
}

test('board page renders tools, adds notes, moves them and persists through resource:update', {skip: !executable, timeout: 65000}, async t => {
  const b = await launch(t);
  const pageId = await createBoardPage(b);

  // 工具条与新建入口
  await b.wait(`document.querySelector('.board-tools .board-tool[data-tool="select"]')`);
  assert.equal(await b.evaluate(`document.querySelectorAll('.board-tools .board-tool').length >= 7`), true, '六种工具 + 删除按钮');
  assert.equal(await b.evaluate(`!!document.querySelector('#sidebar .page-create-types [data-action="new-board-page"]')`), true, '侧栏新建入口包含视觉白板');
  assert.equal(await b.evaluate(`[...document.querySelectorAll('#sidebar .tree-emoji')].some(el=>el.textContent==='⬡')`), true, '页面树图标为 ⬡');

  // 选中便签工具，在画布中心点击放置默认便签
  await b.evaluate(`document.querySelector('.board-tool[data-tool="note"]').click()`);
  await canvasGesture(b);
  const readElements = `async()=>{
    const project=await WenShu.call('project.get');
    const page=project.pages.find(p=>p.id===${JSON.stringify(pageId)});
    const resource=project.resources?.find(r=>r.id===page.resourceId);
    return resource?resource.board.elements:null;
  }`;
  await b.poll(`(async()=>{const els=await (${readElements})();return els&&els.length===1&&els[0].kind==='note'&&els[0].text==='便签';})()`);
  const elements = await b.evaluate(`(${readElements})()`);
  assert.equal(elements.length, 1);
  assert.equal(elements[0].kind, 'note');
  assert.equal(elements[0].text, '便签');
  assert.ok(elements[0].w >= 40 && elements[0].h >= 40);

  // 选择工具下拖拽移动便签，坐标变化并保存
  const before = elements[0];
  await b.evaluate(`document.querySelector('.board-tool[data-tool="select"]').click()`);
  await canvasGesture(b, 120, 60);
  await b.poll(`(async()=>{const els=await (${readElements})();const note=els.find(e=>e.id===${JSON.stringify(before.id)});return note&&(note.x!==${JSON.stringify(before.x)}||note.y!==${JSON.stringify(before.y)});})()`);
  const moved = await b.evaluate(`(${readElements})()`);
  const movedNote = moved.find(item => item.id === before.id);
  assert.ok(movedNote.x !== before.x || movedNote.y !== before.y, '便签移动后坐标应变化');
  assert.equal(movedNote.text, '便签');

  // 删除所选（工具条按钮）后元素归零并保存
  await b.evaluate(`document.querySelector('.board-tool.board-tool-danger').click()`);
  await b.poll(`(async()=>{const els=await (${readElements})();return els&&els.length===0;})()`);
  assert.equal((await b.evaluate(`(${readElements})()`)).length, 0);
});

test('board page edits note text through the double-click overlay and saves', {skip: !executable, timeout: 65000}, async t => {
  const b = await launch(t);
  const pageId = await createBoardPage(b);

  await b.evaluate(`document.querySelector('.board-tool[data-tool="note"]').click()`);
  await canvasGesture(b);
  const readBoard = `async()=>{
    const project=await WenShu.call('project.get');
    const page=project.pages.find(p=>p.id===${JSON.stringify(pageId)});
    const resource=project.resources?.find(r=>r.id===page.resourceId);
    return resource?resource.board:null;
  }`;
  await b.poll(`(async()=>{const board=await (${readBoard})();return board&&board.elements.length===1;})()`);

  // 双击便签进入编辑浮层，输入文本后失焦烘焙保存
  await b.evaluate(`(()=>{
    const canvas=document.querySelector('.board-canvas'),rect=canvas.getBoundingClientRect();
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    canvas.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0,detail:2}));
    return true;
  })()`);
  await b.wait(`document.querySelector('.board-edit-input')`);
  await b.evaluate(`(()=>{const input=document.querySelector('.board-edit-input');input.value='会议要点';return true;})()`);
  await b.evaluate(`(()=>{const input=document.querySelector('.board-edit-input');input.blur();return true;})()`);
  await b.wait(`!document.querySelector('.board-edit-input')`);
  await b.poll(`(async()=>{const board=await (${readBoard})();return board&&board.elements.length===1&&board.elements[0].text==='会议要点';})()`);
  const board = await b.evaluate(`(${readBoard})()`);
  assert.equal(board.elements[0].text, '会议要点');
});

// Real Chrome input exercises focus, pointer capture, hit testing and toolbar stacking.
function boardDriver(b, pageId) {
  const getElements = `(async()=>{const p=await WenShu.call('project.get');return p.resources.find(r=>r.id===p.pages.find(q=>q.id==='${pageId}').resourceId).board.elements})()`;
  const frame = () => b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  const rect = selector => b.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  const pointer = (type, {x, y}, clickCount = 1) => b.send('Input.dispatchMouseEvent',
    {type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount});
  async function drag(from, to = from, count = 1) {
    await pointer('mousePressed', from, count);
    if (from !== to) await pointer('mouseMoved', to, count);
    await pointer('mouseReleased', to, count);
    await frame();
  }
  const click = async selector => {
    await frame();
    const {x, y, width, height} = await rect(selector);
    assert.ok(width > 0 && height > 0, 'visible ' + selector);
    await drag({x: x + width / 2, y: y + height / 2});
  };
  const tool = id => click(`[data-board="${id}"]`);
  const key = async (key, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await b.send('Input.dispatchKeyEvent', {type, key, modifiers});
    await frame();
  };
  const persisted = async test => {
    await b.poll(`(async()=>{const els=await ${getElements};return ${test}})()`);
    await b.wait("!document.querySelector('.save-label').textContent.includes('正在')");
    return b.evaluate(getElements);
  };
  return {frame, rect, pointer, drag, click, tool, key, persisted};
}

test('board ink persists visibly, can be selected and erased, and participates in undo/redo', {skip: !executable, timeout: 60000}, async t => {
  const b = await launch(t), page = await createBoardPage(b);
  const {tool, click, drag, key, rect, persisted} = boardDriver(b, page);
  const view = await rect('.board-canvas');
  assert.ok(view.height > 900, 'canvas fills the page');
  const x = Math.round(view.x + view.width / 2), y = Math.round(view.y + view.height / 2);
  const pixel = () => b.evaluate(`[...document.querySelector('.board-canvas').getContext('2d').getImageData(${x - view.x},${y - view.y},1,1).data]`);
  await tool('stroke'); await click('[data-color="#3375d0"]'); await click('[data-width="8"]');
  await drag({x: x - 120, y}, {x: x + 120, y});
  const elements = await persisted('els.length===1 && els[0].kind==="stroke"');
  assert.equal(elements[0].width, 8);
  assert.equal(elements[0].color, '#3375d0');
  assert.deepEqual(await pixel(), [51, 117, 208, 255]);
  await key('v'); await drag({x, y}, {x, y: y + 50});
  await key('z', 2);
  assert.equal((await pixel())[3], 255);
  await tool('eraser'); await drag({x, y: y - 41}, {x, y: y + 99});
  assert.equal((await pixel())[3], 0);
  await tool('undo'); assert.equal((await pixel())[3], 255);
  await key('z', 10); assert.equal((await pixel())[3], 0);
  await key('z', 2); assert.equal((await pixel())[3], 255);
  await key('s', 2);
  await persisted('els.length===1');
  await b.reload();
  await b.wait("document.querySelector('.board-canvas')?.height>900");
  assert.deepEqual(await pixel(), [51, 117, 208, 255]);
});

test('board mouse and keyboard edit colors, text, size, connectors and marquee copies without committing cancelled input', {skip: !executable, timeout: 60000}, async t => {
  const b = await launch(t), page = await createBoardPage(b);
  const {tool, click, rect, pointer, drag, key, persisted} = boardDriver(b, page);
  const view = await rect('.board-canvas');
  const x = Math.round(view.x + view.width / 2), y = Math.round(view.y + view.height / 2);
  const a = {x: x - 220, y}, c = {x: x + 220, y};
  await tool('note'); await drag(a);
  await click('[data-color="#cde9ff"]');
  await drag(a); await drag(a, a, 2);
  const edit = await rect('.board-edit-input');
  assert.ok(Math.abs(edit.x - (a.x - 110)) <= 1 && Math.abs(edit.y - (a.y - 79)) <= 1);
  await b.send('Input.insertText', {text: '临时文字'}); await key('Escape');
  assert.equal(await b.evaluate("!!document.querySelector('.board-edit-input')"), false);
  await key('Enter');
  assert.equal(await b.evaluate("document.querySelector('.board-edit-input').value"), '便签');
  await b.send('Input.insertText', {text: '讨论事项'}); await key('Enter', 2);
  await drag({x: a.x + 110, y: y + 79}, {x: a.x + 160, y: y + 109});
  await key('n'); await drag(c);
  await key('l'); await drag(a, c);
  const initial = await persisted('els.length===3&&els[2].kind==="edge"');
  assert.deepEqual([initial[0].text,initial[0].w,initial[0].h,initial[0].color], ['讨论事项',270,188,'#cde9ff']);
  assert.equal(initial[2].to, initial[1].id);
  await pointer('mousePressed', a); await pointer('mouseMoved', {x, y: y + 220});
  await key('Escape'); await pointer('mouseReleased', {x, y: y + 220});
  await drag({x: a.x - 145, y: y - 115}, {x: c.x + 130, y: y + 140});
  await key('d', 2);
  const copied = await persisted('els.length===6');
  assert.deepEqual(copied.slice(0, 3), initial);
  assert.equal(copied[5].from, copied[3].id); assert.equal(copied[5].to, copied[4].id);
  await key('Delete');
  assert.deepEqual(await persisted('els.length===3'), initial);
});

test('board templates, mobile layout, focus mode and both exports work without modifying the view-only state', {skip: !executable, timeout: 60000}, async t => {
  const b = await launch(t), page = await createBoardPage(b);
  const {tool, key, frame, rect, persisted} = boardDriver(b, page);
  await tool('ideas');
  const elements = await persisted('els.length===9');
  const revision = await b.evaluate('WenShu.state().revision');
  await b.send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
  await frame(); await tool('fit');
  const view = await rect('.board-canvas');
  assert.equal(view.width, 390);
  assert.ok(view.height > 690 && view.bottom <= 844);
  for (const bar of ['.board-tools','.board-history','.board-file','.board-scale','.board-options']) {
    const r = await rect(bar);
    assert.ok(r.left >= 0 && r.right <= 390 && r.bottom <= view.bottom, bar);
  }
  await tool('focus'); await frame();
  assert.equal((await rect('.board-canvas')).height, 844);
  await tool('in'); await tool('reset'); await tool('grid');
  assert.equal(await b.evaluate("document.querySelector('.board-zoom').textContent"), '100%');
  await key('Escape'); await frame();
  assert.equal((await rect('.board-canvas')).height, view.height);
  await b.evaluate(`window.files={}; const blobs=new Map(), createURL=URL.createObjectURL.bind(URL);
  URL.createObjectURL=blob=>{const url=createURL(blob);blobs.set(url,blob);return url;};
  HTMLAnchorElement.prototype.click=async function(){
    const blob=blobs.get(this.href);
    if(blob.type==='image/png'){const img=await createImageBitmap(blob);files.png=[img.width,img.height];img.close();}
    else files.json=JSON.parse(await blob.text());
  }; true`);
  await tool('export'); await tool('png'); await b.wait('window.files.png');
  await tool('export'); await tool('json'); await b.wait('window.files.json');
  const files = await b.evaluate('window.files');
  assert.ok(files.png[0] > 760 && files.png[1] > 380, 'PNG includes the entire board');
  assert.equal(files.json.format, 'wenshu-resource');
  assert.deepEqual(files.json.resource.board.elements, elements);
  assert.equal(await b.evaluate('WenShu.state().revision'), revision);
});

test('library board, linked page and independent copy retain the same content and correct resource identities', {skip: !executable, timeout: 60000}, async t => {
  const b = await launch(t);
  const activate = async selector => {
    await b.wait(`document.querySelector('${selector}')`);
    await b.evaluate(`document.querySelector('${selector}').click()`);
  };
  await activate('#resource-library-button');
  await activate('[data-resource-create="visualBoard"]');
  await b.wait("document.querySelector('#new-resource-form')");
  await b.evaluate(`(()=>{const f=document.querySelector('#new-resource-form');f.elements.name.value='评审计划';f.requestSubmit()})()`);
  await b.wait("location.hash.includes('/resource/') && document.querySelector('.board-canvas')");
  await activate('[data-board="tasks"]');
  const resources = `(async()=>(await WenShu.call('project.get')).resources.filter(item=>item.type==='visualBoard'))()`;
  await b.poll(`(async()=>{const r=await ${resources};return r.length===1&&r[0].board.elements.length===6})()`);
  const [original] = await b.evaluate(resources);
  await b.wait("document.querySelector('.save-label').textContent.includes('已保存')");
  await b.evaluate("WenShu.call('ui.dialog.open',{name:'new-board-page'})");
  await b.wait("document.querySelector('#new-page-form [name=existing]')");
  await b.evaluate(`(()=>{const f=document.querySelector('#new-page-form');f.elements.title.value='引用评审';f.elements.existing.checked=true;f.requestSubmit()})()`);
  await activate('[aria-label="选择视觉白板资料"] [data-resource-open]');
  await b.wait("location.hash.includes('/page/') && document.querySelector('.board-canvas') && document.title.includes('引用评审')");
  const page = await b.evaluate("(async()=>(await WenShu.call('project.get')).pages.find(p=>p.title==='引用评审'))()");
  assert.equal(page.resourceId, original.id);
  await activate('#topbar [data-page-menu]');
  await activate('[data-page-command="duplicate"]');
  await b.wait("document.title.includes('副本') && document.querySelector('.board-canvas')");
  const both = await b.evaluate(resources);
  assert.equal(both.length, 2);
  assert.deepEqual(both.find(r => r.id !== original.id).board, original.board);
});

test('read-only board permits inspection and zoom, never drawing, typing or deletion', {skip: !executable, timeout: 60000}, async t => {
  const b = await launch(t);
  await b.evaluate(`(async()=>{
    const {mountBoardPage}=await import('/board/board-page.js');
    const container=document.createElement('div');
    container.style='position:fixed;inset:0;z-index:100000;background:white';document.body.append(container);
    const resource={id:'vb',type:'visualBoard',name:'只读',board:{version:1,elements:[
      {id:'note',kind:'note',x:0,y:0,w:220,h:120,text:'只读文字'}]}};
    const session={project:{id:'test',resources:[resource]},writable:false,role:'reader'};
    window.writes=0;
    window.reader=mountBoardPage(container,{session,resourceId:'vb',persist:async()=>{window.writes++;return {status:'saved'}}});
  })()`);
  const {tool, key, drag, frame} = boardDriver(b);
  await frame();
  const center = {x:740, y:525};
  await key('n'); await drag({x:220, y:330});
  await drag(center); await drag(center, center, 2);
  await b.wait("document.querySelector('.board-edit-input')?.readOnly");
  await b.send('Input.insertText',{text:'尝试修改'});
  assert.equal(await b.evaluate("document.querySelector('.board-edit-input').value"), '只读文字');
  await key('Escape'); await key('a', 2); await key('Delete');
  await tool('out');
  assert.equal(await b.evaluate("document.querySelector('.board-zoom').textContent"), '80%');
  assert.equal(await b.evaluate("getComputedStyle(document.querySelector('.board-tools')).display"), 'none');
  assert.deepEqual(await b.evaluate("(async()=>{await reader.save();return [reader.isDirty(),writes]})()"), [false, 0]);
});

test('dropping a WebM and animated GIF, pasting a PNG, viewing originals and reloading retain media and aspect ratios', {skip: !executable, timeout: 60000}, async t => {
  const b = await launch(t), page = await createBoardPage(b);
  const {frame, tool, key, rect, drag, persisted} = boardDriver(b, page);
  // Produce two real GIF frames and a short WebM locally without external codecs or network access.
  const drop = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 90;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1949fc'; ctx.fillRect(0, 0, 160, 90);
    window.pasteImage = new File([await new Promise(resolve => canvas.toBlob(resolve))], '蓝色.png', {type:'image/png'});
    document.body.append(canvas);
    const stream = canvas.captureStream(0), [track]=stream.getVideoTracks(), recorder = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8'});
    const chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    await new Promise(resolve=>{recorder.onstart=resolve;recorder.start();track.requestFrame();ctx.fillRect(0,0,160,90);});
    for (let i = 0; i < 12; i++) {
      track.requestFrame();ctx.fillStyle = i % 2 ? '#ff9922' : '#1b7562';
      ctx.fillRect(0, 0, 160, 90);
      await new Promise(resolve => setTimeout(resolve, 95));
    }
    recorder.stop(); await stopped; stream.getTracks().forEach(track => track.stop());canvas.remove();
    const bytes = '47494638396101000100800000ff00000000ff21ff0b4e45545343415045322e300301000000' +
      '21f904000f0000002c000000000100010000020244010021f904000f0000002c00000000010001000002024c01003b';
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(bytes.match(/../g), pair => parseInt(pair,16))], '双色.gif', {type:'image/gif'}));
    dt.items.add(new File(chunks, '画面.webm', {type:'video/webm'}));
    document.querySelector('.board-canvas').dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:dt, clientX:700, clientY:440}));
  };
  await b.evaluate('(' + drop.toString() + ')()');
  const both = await persisted('els.length===2');
  assert.deepEqual(both.map(el => el.mime), ['image/gif','video/webm']);
  assert.equal(both[0].previewId, both[1].previewId);
  assert.ok(Math.abs(both[1].w / both[1].h - 16 / 9) < .001);
  const viewport = await rect('.board-canvas');
  const center = item => ({x: item.x + item.w / 2, y: item.y + item.h / 2});
  const overall = {x: Math.max(...both.map(el => el.x + el.w)) + both[0].x, y: Math.max(...both.map(el => el.y + el.h)) + both[0].y};
  const screen = item => ({x:viewport.x + viewport.width/2 + center(item).x - overall.x/2,
    y:viewport.y + viewport.height/2 + center(item).y - overall.y/2});
  await drag(screen(both[0]));
  await b.wait("document.querySelector('img.board-playing')?.naturalWidth===1");
  const gif = await rect('img.board-playing');
  const clip = {x: Math.floor(gif.x + gif.width/2), y: Math.floor(gif.y + gif.height/2), width: 4, height: 4, scale: 1};
  const colors = new Set();
  for (let i = 0; i < 12 && colors.size < 2; i++) {
    colors.add((await b.send('Page.captureScreenshot', {format: 'png', clip})).data);
    await new Promise(resolve => setTimeout(resolve, 55 + i * 7));
  }
  assert.equal(colors.size, 2, 'board should animate the two GIF frames');
  await tool('stop');
  await drag(screen(both[1])); await tool('play');
  await b.wait("document.querySelector('video.board-playing')?.currentTime>0");
  await tool('stop');
  await key('Enter'); await b.wait("document.querySelector('dialog.board-viewer[open] video')?.videoWidth===160");
  await key('ArrowLeft');
  await b.wait("document.querySelector('dialog.board-viewer[open] img')?.naturalHeight===1");
  await b.evaluate("document.querySelector('.board-viewer [aria-label=关闭]').click()");
  await frame();
  assert.equal(await b.evaluate("document.querySelectorAll('.board-view :is(video,img)').length"), 0);
  await b.evaluate(`(()=>{const dt=new DataTransfer();dt.items.add(window.pasteImage);document.querySelector('.board-canvas').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}))})()`);
  const all = await persisted('els.length===3&&els[2].mime==="image/png"');
  await b.reload();
  await b.wait("document.querySelector('.board-canvas')?.height>900");
  assert.deepEqual(await persisted('els.length===3'), all);
  await b.wait(`(()=>{const ctx=document.querySelector('.board-canvas').getContext('2d');const data=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height).data;let blue=0;for(let i=0;i<data.length;i+=4)if(data[i]<40&&data[i+1]<100&&data[i+2]>235&&data[i+3]===255)blue++;return blue>2000})()`);
});

// Opt in explicitly. Exercise storage, the real editor, saving and reload, with
// no timing assertions tied to a particular GPU, browser or refresh rate.
const benchmarkCount = Number(process.env.WENSHU_BOARD_BENCH);
test('board benchmark imports, pans, zooms and reopens a large local collection',
  {skip: !executable || !benchmarkCount, timeout:600000}, async t => {
    assert.ok(Number.isInteger(benchmarkCount) && benchmarkCount > 0 && benchmarkCount <= 20000);
    const b = await launch(t,{local:true}), pageId = await createBoardPage(b);
    await b.send('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
    const generate = (start, count) => {
      const canvas = document.createElement('canvas');
      const files = window.boardFixtures ??= [];
      for (let i = start; i < start + count; i++) {
        canvas.width = 48 + (i % 9) * 4;
        canvas.height = 48 + i % 15;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'hsl(' + (i * 29 % 360) + ' 50% 64%)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#fff8d4';
        ctx.beginPath(); ctx.arc(20, 24, 16, 0, 7); ctx.fill();
        ctx.fillStyle = '#214338';
        ctx.fillText(String(i), 6, 24);
        const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), ch => ch.charCodeAt(0));
        files.push(new File([bytes], '素材' + i + '.png', {type:'image/png'}));
      }
    };
    for (let i = 0; i < benchmarkCount; i += 300)
      await b.evaluate('(' + generate + ')(' + i + ',' + Math.min(300, benchmarkCount - i) + ')');
    await b.evaluate(`(()=>{
      const input=document.querySelector('.board-files');
      Object.defineProperty(input, 'files', {value:window.boardFixtures});
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    const started = Date.now();
    await b.wait("!document.querySelector('.board-import').hidden");
    while (!await b.evaluate("document.querySelector('.board-import').hidden")) {
      assert.ok(Date.now() - started < 480000, 'import timeout');
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    t.diagnostic('import duration in ms (excluding fixture generation and autosave) ' + (Date.now() - started));
    for (let i = 0; i < 120; i++) {
      if (await b.evaluate("document.querySelector('.save-label').innerText.includes('已保存至本机')")) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    await b.wait("document.querySelector('.save-label').innerText.includes('已保存至本机')");
    const read = `(async()=>{
      const p=await WenShu.call('project.get'), id=p.pages.find(q=>q.id==='${pageId}').resourceId;
      const els=p.resources.find(r=>r.id===id).board.elements;
      return [els.length, new Set(els.map(e=>e.assetId)).size, new Set(els.map(e=>e.previewId)).size];
    })()`;
    const expected = [benchmarkCount, benchmarkCount, Math.ceil(benchmarkCount / 64)];
    assert.deepEqual(await b.evaluate(read), expected);
    await b.reload();
    await b.wait("document.querySelector('.board-canvas')?.height>500");
    assert.deepEqual(await b.evaluate(read), expected);
    const pan = async () => {
      const canvas = document.querySelector('.board-canvas'), bounds = canvas.getBoundingClientRect();
      const dispatch = (type, i) => canvas.dispatchEvent(new PointerEvent(type, {pointerId:1, button:1,
        buttons:type === 'pointerup' ? 0 : 4, clientX:bounds.x+250+i*3, clientY:bounds.y+260+i, bubbles:true}));
      dispatch('pointerdown', 0);
      const times = [];
      let previous = performance.now();
      for (let i = 0; i <= 90; i++) {
        dispatch('pointermove', i <= 45 ? i : 90-i);
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        if (i) times.push(now - previous);
        previous = now;
      }
      dispatch('pointerup', 0);
      times.sort((a,b) => a-b);
      return {median:times[45], p95:times[85], max:times[89]};
    };
    for (const action of ['fit','reset']) {
      await b.evaluate(`document.querySelector('[data-board="${action}"]').click()`);
      await new Promise(resolve => setTimeout(resolve, 1500));
      t.diagnostic(action + ' pan frame intervals (ms) ' + JSON.stringify(await b.evaluate('(' + pan + ')()')));
      assert.equal(await b.evaluate("document.querySelectorAll('.board-view img,.board-view video').length"), 0);
    }
  });
