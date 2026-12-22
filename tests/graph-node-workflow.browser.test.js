import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;

async function launch(t){
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-graph-nodes-'));
  const app=await createApp({dataDir});
  const browser=await launchChromium({executable});
  const cdp=await connectCDP(browser.webSocketUrl);
  t.after(async()=>{cdp.close();try{await browser.dispose();}finally{await app.close();await rm(dataDir,{recursive:true,force:true});}});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)assert.fail(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  };
  const wait=async expression=>{
    for(let attempt=0;attempt<240;attempt++){
      if(await evaluate(`(()=>{try{return Boolean(${expression})}catch{return false}})()`))return;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail(`${expression}\n${await evaluate('document.body?.innerText.slice(-1500)')}`);
  };
  const center=selector=>evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  const mouse=(type,point,button='left',modifiers=0)=>send('Input.dispatchMouseEvent',{type,...point,button,modifiers,buttons:type==='mouseReleased'?0:1,clickCount:1});
  const click=async(selector,modifiers=0)=>{const spot=await center(selector);await mouse('mouseMoved',spot,'none',modifiers);await mouse('mousePressed',spot,'left',modifiers);await mouse('mouseReleased',spot,'left',modifiers);};
  const drag=async(start,end)=>{await mouse('mouseMoved',start,'none');await mouse('mousePressed',start);await mouse('mouseMoved',end);await mouse('mouseReleased',end);};
  const change=(selector,value)=>evaluate(`(()=>{const field=document.querySelector(${JSON.stringify(selector)});field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const graph=()=>evaluate('(async()=> (await WenShu.call("graph.get")).graph)()');
  await send('Page.enable');await useTestNickname(send);await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1480,height:1050,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url:`http://127.0.0.1:${app.port}/graph.html`});
  await wait('window.WenShu?.state().documentId&&WenShu.state().writable');
  await evaluate(`WenShu.call('graph.template',{documentId:WenShu.state().documentId,template:'blank'},{expectedRevision:WenShu.state().revision})`);
  return {send,evaluate,wait,center,mouse,click,drag,change,graph};
}

test('graph editor supports plain paste, free-side add, auto sizing, batch appearance and attached notes',
  {skip:!executable,timeout:65000},async t=>{
    const b=await launch(t);
    await b.evaluate(`(()=>{const clipboardData=new DataTransfer();clipboardData.setData('text/plain',${JSON.stringify('独立文字\n第二行')});document.querySelector('.graph-svg').dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));})()`);
    const [first]=(await b.graph()).nodes;
    assert.equal(first.label,'独立文字\n第二行');assert.equal(first.autoSize,true);
    const q=id=>`.node[data-node="${id}"]`;
    const plus=q(first.id)+' [data-node-add-side="right"]';
    assert.equal(await b.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(plus)})).display`),'inline');
    await b.click(plus);
    let current=await b.graph();
    const second=current.nodes.find(node=>node.id!==first.id);
    assert.equal(current.edges[0].sourcePort,'right');assert.equal(current.edges[0].target,second.id);
    assert.equal(await b.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(plus)})).display`),'none');
    const resize=await b.center(q(second.id)+' [data-node-resize]');
    await b.drag(resize,{x:resize.x+67,y:resize.y+31});
    current=await b.graph();let changed=current.nodes.find(node=>node.id===second.id);
    assert.equal(changed.autoSize,false);assert.ok(changed.width>second.width&&changed.height>second.height);
    await b.change('#node-label','更长的文字用来验证尺寸保持不变。');
    assert.equal((await b.graph()).nodes.find(node=>node.id===second.id).width,changed.width);
    await b.evaluate('document.querySelector("#node-auto-size").click()');
    changed=(await b.graph()).nodes.find(node=>node.id===second.id);
    assert.equal(changed.autoSize,true);
    await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'d',code:'KeyD',modifiers:2});
    await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'d',code:'KeyD',modifiers:2});
    current=await b.graph();const copy=current.nodes.find(node=>node.id!==first.id&&node.id!==second.id);
    assert.ok(current.edges.some(edge=>edge.source===second.id&&edge.target===copy.id));
    await b.evaluate(`WenShu.call('ui.selection.set',{nodeIds:[${JSON.stringify(first.id)},${JSON.stringify(second.id)}]})`);
    await b.evaluate('document.querySelector("[data-shape=hexagon]").click()');
    await b.evaluate('document.querySelector("[data-color=blue]").click()');
    await b.change('[data-node-paint=fill]','#603cc6');
    await b.change('[data-node-paint=marker]','#e35b32');
    await b.change('[data-node-style=fontFamily]','mono');
    await b.change('[data-node-style=fontSize]','24');
    await b.change('[data-node-style=fontStyle]','italic');
    await b.change('[data-node-style=markerSide]','bottom');
    await b.change('[data-node-style=markerShape]','flag');
    current=await b.graph();
    for(const node of current.nodes.filter(item=>[first.id,second.id].includes(item.id))){
      assert.equal(node.shape,'hexagon');assert.equal(node.color,'blue');assert.equal(node.appearance.fill,'#603cc6');
      assert.equal(node.appearance.text,'#ffffff');
      assert.equal(node.appearance.fontStyle,'italic');assert.equal(node.appearance.fontSize,24);assert.equal(node.appearance.markerSide,'bottom');assert.equal(node.appearance.markerShape,'flag');
      assert.match(await b.evaluate(`document.querySelector(${JSON.stringify(q(node.id)+' .node-label')}).getAttribute('font-family')`),/Consolas/);
    }
    assert.equal(await b.evaluate('document.querySelectorAll("[data-custom-node-color]").length'),2);
    await b.evaluate('WenShu.call("ui.selection.set",{nodeIds:[]})');
    await b.evaluate('document.querySelector("[data-action=add-note]").click()');
    current=await b.graph();const note=current.nodes.find(node=>node.note);
    const noteStart=await b.center(q(note.id)+' .node-body');
    await b.drag(noteStart,{x:noteStart.x,y:noteStart.y+140});
    assert.ok((await b.graph()).nodes.find(node=>node.id===note.id).y>note.y);
    await b.change('#note-style','bubble');
    await b.change('#note-anchor','node:'+first.id);
    assert.ok(await b.evaluate(`!document.querySelector(${JSON.stringify(q(note.id)+' [data-port]')})`));
    const before=(await b.graph()).nodes.find(node=>node.id===first.id);
    const topic=await b.center(q(first.id)+' .node-body');
    const beforeNote=(await b.graph()).nodes.find(node=>node.id===note.id);
    await b.drag(topic,{x:topic.x-45,y:topic.y-60});
    current=await b.graph();
    const moved=current.nodes.find(node=>node.id===first.id),follower=current.nodes.find(node=>node.id===note.id);
    assert.ok(moved.x<before.x&&moved.y<before.y);
    assert.equal(follower.x-beforeNote.x,moved.x-before.x);
    assert.equal(follower.y-beforeNote.y,moved.y-before.y);
    assert.deepEqual(follower.note,{style:'bubble',anchor:{kind:'node',id:first.id}});
    await b.wait('WenShu.state().pending===0');
    await b.evaluate(`WenShu.call('group.create',{documentId:WenShu.state().documentId,id:'note_group',label:'备注关联分组',nodeIds:[${JSON.stringify(first.id)}]},{expectedRevision:WenShu.state().revision})`);
    await b.evaluate(`WenShu.call('ui.selection.set',{nodeIds:[${JSON.stringify(note.id)}]})`);
    await b.change('#note-anchor','group:note_group');
    const groupBefore=await b.graph();
    const title=await b.center('[data-group="note_group"] [data-group-grab="title"]');
    await b.drag(title,{x:title.x-30,y:title.y-45});
    const groupAfter=await b.graph(),delta=(id,axis)=>groupAfter.nodes.find(node=>node.id===id)[axis]-groupBefore.nodes.find(node=>node.id===id)[axis];
    assert.ok(delta(first.id,'x')<0);
    assert.equal(delta(first.id,'x'),delta(note.id,'x'));
    assert.equal(delta(first.id,'y'),delta(note.id,'y'));
    assert.deepEqual(groupAfter.nodes.find(node=>node.id===note.id).note.anchor,{kind:'group',id:'note_group'});
    const screenshot=process.env.WENSHU_GRAPH_NODE_SCREENSHOT;
    if(screenshot){
      const captured=await b.send('Page.captureScreenshot',{format:'png'});
      await writeFile(screenshot,Buffer.from(captured.data,'base64'));
    }
  });

test('copy and repeat canvas pastes create connected nodes', {skip:!executable,timeout:30000},async t=>{
  const b=await launch(t);
  await b.evaluate('document.querySelector("[data-action=add-node]").click()');
  const [original]=(await b.graph()).nodes;
  await b.click(`.node[data-node="${original.id}"] .node-body`);
  // macOS resolves editing commands in the native application menu. CDP
  // key events bypass that menu, so supply the corresponding browser command.
  const mac=await b.evaluate('/Mac/.test(navigator.platform)');
  await b.evaluate(`{window.clipboardEvents=[];
    for(const type of ['copy','paste'])window.addEventListener(type,e=>{
      if(e.isTrusted&&e.defaultPrevented)clipboardEvents.push(type);
    });
  }`);
  for(const key of ['c','v']){
    for(const type of ['keyDown','keyUp']){
      const commands=mac&&type==='keyDown'?[key==='c'?'Copy':'Paste']:undefined;
      await b.send('Input.dispatchKeyEvent',{type,key,code:'Key'+key.toUpperCase(),windowsVirtualKeyCode:key.toUpperCase().charCodeAt(0),modifiers:mac?4:2,commands});
    }
  }
  assert.deepEqual(await b.evaluate('clipboardEvents'),['copy','paste']);
  let current=await b.graph();
  assert.equal(current.nodes.length,2);
  let source=current.nodes.find(node=>node.id!==original.id);
  assert.deepEqual(current.edges.map(({source,target})=>[source,target]),[[original.id,source.id]]);
  for(let count=3;count<=4;count++){
    const point=await b.evaluate(`(()=>{
      const bounds=document.querySelector('.graph-svg').getBoundingClientRect();
      for(let y=bounds.top+80;y<bounds.bottom-80;y+=50)for(let x=bounds.left+80;x<bounds.right-90;x+=70){
        const target=document.elementFromPoint(x,y);
        if(target?.closest('.graph-svg')&&!target.closest('[data-node],[data-edge],[data-group]'))return {x,y};
      }
      throw Error('No empty canvas point');
    })()`);
    for(const type of ['mousePressed','mouseReleased']){
      await b.send('Input.dispatchMouseEvent',{type,...point,button:'right',clickCount:1});
    }
    await b.wait('document.querySelector("[data-context-action=node-paste]")');
    assert.equal(await b.evaluate('document.querySelectorAll("[data-context-action=refresh-page]").length'),1);
    await b.click('[data-context-action=node-paste]');
    const before=new Set(current.nodes.map(node=>node.id));
    current=await b.graph();
    assert.equal(current.nodes.length,count);
    const added=current.nodes.find(node=>!before.has(node.id));
    assert.ok(current.edges.some(edge=>edge.source===source.id&&edge.target===added.id));
    source=added;
  }
});

test('graph canvas follows live theme switches without rewriting node colors',{skip:!executable,timeout:60000},async t=>{
  const b=await launch(t);
  await b.evaluate(`(()=>{const clipboardData=new DataTransfer();clipboardData.setData('text/plain','默认节点');document.querySelector('.graph-svg').dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));})()`);
  await b.wait('document.querySelector(".graph-svg .node-body")');
  const before=await b.graph();
  const colors=id=>b.evaluate(`(async()=>{const {applyTheme}=await import('/theme-runtime.js'),{THEME_PRESETS}=await import('/core/theme.js');
    applyTheme(THEME_PRESETS.find(p=>p.id==='${id}').theme,document);
    const body=document.querySelector('.graph-svg .node-body'), label=document.querySelector('.graph-svg .node-label');
    return [getComputedStyle(body).fill,getComputedStyle(label).fill,getComputedStyle(document.querySelector('.canvas-stage')).backgroundColor,body.getAttribute('fill')];})()`);
  const light=await colors('wenshu-green'), dark=await colors('slate-dark');
  assert.notEqual(dark[0],light[0]);
  assert.deepEqual(dark.slice(1),['rgb(228, 237, 246)','rgb(23, 34, 45)',light[3]]);
  assert.deepEqual(await colors('wenshu-green'),light);
  assert.deepEqual(await b.graph(),before);
});

test('graph author list locates nodes, groups, edges and source lines without changing the document',
  {skip:!executable,timeout:65000},async t=>{
    const b=await launch(t);
    const call=(action,params)=>b.evaluate(`WenShu.call('${action}',{documentId:WenShu.state().documentId,...${JSON.stringify(params)}},{expectedRevision:WenShu.state().revision})`);
    const find=text=>`[...document.querySelectorAll('.author-panel button.author-row')].find(btn=>btn.textContent.includes(${JSON.stringify(text)}))`;
    const locate=async text=>{
      await b.wait(`${find(text)}?.textContent.includes('测试')`);
      await b.evaluate(`${find(text)}.click()`);
    };
    await call('node.create',{id:'First',label:'审核文本\n次行',x:3000,y:2800});
    await call('node.create',{id:'Last',label:'通过',x:3400,y:2800});
    await call('group.create',{id:'Review',label:'评审环节',nodeIds:['First']});
    await call('edge.create',{id:'Next',source:'First',target:'Last',label:'流转'});
    const revision=await b.evaluate('WenShu.state().revision');
    assert.equal(await b.evaluate("!!document.querySelector('.author-panel:not([hidden])')"),false);
    await b.click('#graph-authors .author-toggle');
    await locate('次行');
    const center=await b.center('.node.selected[data-node="First"]');
    assert.ok(center.x>0 && center.x<1480 && center.y>0 && center.y<1050);
    await locate('流转');
    await b.wait("document.querySelector('.edge.selected[data-edge=Next]')");
    await locate('评审环节');
    await b.wait("document.querySelector('.node.selected[data-node=First]')");
    assert.equal(await b.evaluate('WenShu.state().revision'),revision);
    await call('graph.source.apply',{source:'sequenceDiagram\r\n    Alice->>Bob: 消息内容'});
    await locate('消息内容');
    assert.equal(await b.evaluate("(()=>{const e=document.querySelector('#code-editor');return e.value.slice(e.selectionStart,e.selectionEnd).trim()})()"),'Alice->>Bob: 消息内容');
    await b.evaluate("(()=>{const e=document.querySelector('#code-editor');e.value+='\\n未提交草稿';e.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await b.click('#graph-authors .author-toggle');
    await locate('消息内容');
    assert.equal(await b.evaluate("document.querySelector('#code-editor').value.endsWith('未提交草稿')"),true);
  });
