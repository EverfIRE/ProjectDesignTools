import {useTestNickname} from './helpers/test-nickname.js';
import {createResource} from '../public/core/resources.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {emptyGraph,createNode} from '../public/core/graph.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const options={skip:!executable,timeout:70000};
async function browser(t,url,nickname){
 const child=await launchChromium({executable}),cdp=await connectCDP(child.webSocketUrl,{timeoutMs:25000});
 const errors=[];
 t.after(async()=>{cdp.close();await child.dispose();assert.deepEqual(errors,[]);});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 cdp.on('Runtime.exceptionThrown',(e,id)=>{if(id===sessionId)errors.push(e.exceptionDetails.exception?.description?.slice(0,320));});
 await send('Runtime.enable');await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1350,height:850,deviceScaleFactor:1,mobile:false});
 const run=async expression=>{
  const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
  return r.result.value;
 };
 const wait=(expr,timeout=7000)=>run(`new Promise((ok,fail)=>{const start=Date.now();async function poll(){
  try{if(${expr})return ok(true);}catch{}
  if(Date.now()-start>${timeout})return fail(Error(${JSON.stringify(nickname+' timeout '+expr)}+' '+document.body.innerText.slice(-360)+' '+document.activeElement?.value));
  setTimeout(poll,25);
 }poll()})`);
 const click=selector=>run(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const shot=async name=>{if(process.env.LUOJIAN_COLLAB_IMAGES)await writeFile(path.join(process.env.LUOJIAN_COLLAB_IMAGES,name+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));};
 await useTestNickname(send,nickname);
 await send('Page.navigate',{url});
 await wait("window.WenShu?.state().ready&&WenShu.state().status==='synced'");
 return {run,wait,click,send,shot};
}
async function pair(t,seed,hash,names=['小林','小周']){
 const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-collab-'));
 const app=await createApp({dataDir,host:'127.0.0.1',port:0,automationTickMs:0});
 t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true,maxRetries:3});});
 const base='http://127.0.0.1:'+app.port;
 const created=await (await fetch(base+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({name:'共同编辑',nickname:'创建者',accessMode:'open',...seed})})).json();
 assert.ok(created.project,JSON.stringify(created).slice(0,180));
 const url=hash==='graph'?base+'/graph.html?project='+created.project.id+'&doc=dg':base+'/?project='+created.project.id+'#'+hash;
 const users=await Promise.all(names.map(n=>browser(t,url,n)));
 return users;
}
// Deliberately hold a real edit on the wire, so that the other user's edit
// reaches the server first. Release the stale request after its rebase.
async function delayWrite(u){
 await u.run(`(()=>{
  const send=WebSocket.prototype.send;
  window.rejections=[];
  WebSocket.prototype.send=function(data){
   if(typeof data==='string'&&JSON.parse(data).type==='op'){
    WebSocket.prototype.send=send;
    window.releaseWrite=()=>send.call(this,data);
    window.heldSocket=this;
    this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='error')rejections.push(m.code);});
    return;
   }
   return send.call(this,data);
  }
 })()`);
}
const openText=async (b,id)=>{
 const selector='[data-block="'+id+'"] [data-block-action=edit-text]';
 await b.wait(`document.querySelector('${selector}')`);
 await b.click(selector);
 await b.wait(`document.activeElement?.dataset.blockId==='${id}'`);
 await b.run("window.input=document.activeElement");
};
const insert=(b,index,text)=>b.run(`{input.setSelectionRange(${index},${index});input.setRangeText('${text}',input.selectionStart,input.selectionEnd,'end');input.dispatchEvent(new InputEvent('input',{bubbles:true,data:'${text}'}));}`);
test('resource library follows the active editor, shows a plot field and keeps conflicting drafts',options,async t=>{
 const resources=[createResource('plot',{id:'plot',name:'函数'}),createResource('plot',{id:'another',name:'另一资料'})];
 const [a,b]=await pair(t,{resources},'/resource/resource%3Aplot');
 const selector='.formula-plot-dialog [data-curve-field=expression]';
 const active=`document.querySelector('${selector}')`;
 const edit=(user,value)=>user.run(`{const el=${active};el.focus();el.value='${value}';el.dispatchEvent(new InputEvent('input',{bubbles:true}));el.setSelectionRange(0,3)}`);
 const save='.formula-plot-dialog [data-plot-action=save]';
 await a.click('[data-open-resource-editor]');
 await a.wait(active);
 await edit(a,'sin(x)');
 await b.wait("document.querySelector('.peer-summary')?.textContent.includes('小林 · 正在编辑 公式')");
 await b.click('.peer-summary');
 await b.wait("document.querySelector('.peer-roster:popover-open')?.textContent.includes('正在编辑 公式 · 函数')");
 await b.click('.peer-summary');
 await b.click('#resource-library-button');
 await b.wait(`document.querySelector('[data-resource-item="resource:plot"] .resource-peer')?.textContent==='小林 正在编辑 公式'`);
 assert.equal(await b.run(`!!document.querySelector('[data-resource-item="resource:another"] .resource-peer')`),false);
 await b.shot('library-peers');
 await b.run("document.querySelector('#resource-library-dialog').dispatchEvent(new Event('cancel',{cancelable:true}))");
 await b.click('[data-open-resource-editor]');
 await b.wait(active);
 await b.run(active+".scrollIntoView({block:'center'})");
 await b.wait("document.querySelector('.formula-plot-dialog .detail-members')?.textContent");
 await b.wait("document.querySelector('.formula-plot-dialog .peer-highlight')");
 await edit(b,'cos(x)');
 await a.wait("document.querySelector('.detail-members')?.textContent.includes('同一字段')");
 await a.shot('plot-peers');
 await a.click(save);
 await b.wait("document.querySelector('.detail-update')?.textContent.includes('采用最新版本')");
 assert.equal(await b.run(active+'.value'),'cos(x)');
 await b.shot('plot-conflict');
 await b.click(save);
 await b.wait("document.querySelector('.formula-plot-dialog [data-plot-message]')?.textContent.includes('保存失败')");
 assert.equal(await b.run("WenShu.call('project.get').then(p=>p.resources.find(r=>r.id==='plot').plot.expressions[0].expression)"),'sin(x)');
 await b.run("window.confirm=()=>true; document.querySelector('.detail-update button:last-child').click()");
 await b.wait(active+".value==='sin(x)'");
 await edit(a,'x*x');await a.click(save);
 await b.wait(active+".value==='x*x'");
 await a.click('[data-plot-dialog-close]');
 await b.wait("!document.querySelector('.formula-plot-dialog .peer-label')&&!document.querySelector('.detail-members').textContent");
});

test('rendering source presence stays in the active dialog and restores after nested library closes',options,async t=>{
 const [a,b]=await pair(t,{resources:[createResource('webgl',{id:'render',name:'渲染配置',content:'// hello'})]},'/resource/resource%3Arender');
 for(const u of [a,b]){
  await u.click('[data-open-resource-editor]');
  await u.wait("document.querySelector('.webgl-editor [data-webgl-source]')");
 }
 await a.run("const code=document.querySelector('[data-webgl-source]');code.focus();code.setSelectionRange(3,7)");
 await b.wait("document.querySelector('.webgl-editor .peer-highlight')&&document.querySelector('.detail-members')?.textContent.includes('正在编辑 源码')");
 await b.shot('rendering-peers');
 await a.click('#resource-library-button');
 await b.wait("!document.querySelector('.webgl-editor .peer-highlight')&&!document.querySelector('.detail-members').textContent");
 await a.run("document.querySelector('#resource-library-dialog').dispatchEvent(new Event('cancel',{cancelable:true}))");
 await b.wait("document.querySelector('.webgl-editor .peer-highlight')");
 await a.run("code.value='// latest';code.dispatchEvent(new InputEvent('input',{bubbles:true}))");
 await a.click('[data-webgl-save]');
 await b.wait("document.querySelector('[data-webgl-source]').value==='// latest'");
 await b.click('[data-webgl-close]');
 await b.wait("!document.querySelector('.webgl-editor')");
 await b.click('[data-rename-resource]');
 await b.run("document.querySelector('#rename-resource-form input').focus()");
 await a.wait("document.querySelector('.detail-members')?.textContent.includes('正在编辑 资料名称')");
 assert.equal(await b.run("!document.querySelector('#wiki-modal[open]')&&!!document.querySelector('.resource-page__header #rename-resource-form')"),true);
 await b.run("document.querySelector('#rename-resource-form input').select()");
 await b.send('Input.insertText',{text:'渲染原件'});
 await b.click('.resource-page__header [data-action=export-markdown]');
 await b.wait("document.querySelector('#wiki-modal[open] .hint-note')?.textContent.includes('未提交')");
 assert.equal(await b.run("document.querySelector('#wiki-modal textarea.copy-area').value.includes('渲染原件')"),false);
 await b.click('#wiki-modal [data-modal-close]');
 assert.equal(await b.run("document.querySelector('#rename-resource-form input').value"),'渲染原件');
 await b.click('#rename-resource-form [type=submit]');
 await b.wait("document.querySelector('.resource-page__header h1')?.textContent==='渲染原件'&&!document.querySelector('#rename-resource-form')");
 await a.wait("!document.querySelector('.detail-members').textContent");
 await b.run("document.querySelector('.resource-page__header h1').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
 await b.wait("document.activeElement.matches('#rename-resource-form input')");
 await b.click('#rename-resource-form [type=button]');
 await b.wait("!document.querySelector('#rename-resource-form')");
});

test('page title, resize previews and home selections are visible across read and edit modes',options,async t=>{
 const p=createPage('标题协作',{id:'article',blocks:[createBlock('markdown',{id:'first',content:'页面内容'}),createBlock('markdown',{id:'after',content:'后一段'})]});
 const [a,b]=await pair(t,{pages:[p]},'/page/article');
 await a.click('.article-layout [data-action=edit-page]');
 await a.run(`{const title=document.querySelector('[data-editor-panel] [data-page-field=title]');title.focus();title.setSelectionRange(0,2)}`);
 await b.wait("document.querySelector('.peer-summary')?.textContent.includes('正在编辑 标题')&&document.querySelector('.peer-highlight')");
 await a.run("document.activeElement.blur()");
 await a.run("WenShu.call('ui.block.select',{blockId:'first'})");
 const [x,y]=await a.run(`(()=>{const r=document.querySelector('[data-block=first] [data-resize-handle=e]').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
 await mouse(a,'mousePressed',x,y);
 await mouse(a,'mouseMoved',x-125,y);
 const width="document.querySelector('.peer-motion')?.getBoundingClientRect().width";
 await b.wait(width+'>0');
 const before=await b.run(width);
 await mouse(a,'mouseMoved',x-320,y);
 await b.wait(width+'<'+(before-100));
 assert.equal(await b.run("document.querySelector('[data-block=first]').dataset.span"),'12');
 await b.shot('resize-peer');
 await mouse(a,'mouseReleased',x-320,y);
 await b.wait("!document.querySelector('.peer-motion')&&Number(document.querySelector('[data-block=first]').dataset.span)<12");
 for(const u of [a,b]){
  await u.run("location.hash='/home'");
  await u.wait("document.querySelector('[data-home-command=edit]')");
 }
 await a.click('[data-home-command=edit]');
 await a.click('.home-module-grid [data-home-module]');
 await b.wait("document.querySelector('.peer-selection')&&document.querySelector('.peer-label')?.textContent==='小林'");
 await a.click('[data-home-command=cancel]');
 await b.wait("!document.querySelector('.peer-selection')");
});

test('two article editors merge simultaneous text, keep carets and see selection and other blocks',options,async t=>{
 const p=createPage('协同文档',{id:'page1',blocks:[createBlock('markdown',{id:'left',content:'共有文字'}),createBlock('markdown',{id:'right',content:'下一段'})]});
 const [a,b]=await pair(t,{pages:[p]},'/page/page1');
 for(const u of [a,b]){
  await u.wait("document.querySelector('.article-layout [data-action=edit-page]')");
  await u.click('.article-layout [data-action=edit-page]');
  await openText(u,'left');
 }
 await delayWrite(b);await insert(b,4,'乙');await b.wait("window.releaseWrite");
 await insert(a,0,'甲');await b.wait("input.value==='甲共有文字乙'");
 await b.run("releaseWrite()");
 for(const u of [a,b])await u.wait("input===document.activeElement&&input.value==='甲共有文字乙'&&WenShu.state().status==='synced'");
 // Both operations address the same valid text base. The server rebases
 // the delayed edit without a rejection and a client retry.
 assert.deepEqual(await b.run('rejections'),[]);
 assert.equal(await a.run("input.selectionStart"),1);
 assert.equal(await b.run("input.selectionStart"),6);
 await a.run("input.setSelectionRange(1,3);document.dispatchEvent(new Event('selectionchange'))");
 await b.wait("document.querySelector('.peer-highlight')&&document.querySelector('.peer-label')?.textContent.includes('小林')");
 await b.shot('article-peers');
 await openText(b,'right');
 await insert(b,3,'更新');
 await a.wait("document.querySelector('[data-block=right] .block-content').textContent.includes('下一段更新')");
 await insert(a,6,'完');
 await b.wait("document.querySelector('[data-block=left] .block-content').textContent.includes('甲共有文字乙完')");
 for(const u of [a,b]){
  await u.wait("WenShu.state().status==='synced'&&!(Object.keys(await WenShu.call('ui.drafts.get')).length)");
  assert.equal(await u.run('input===document.activeElement'),true);
  assert.deepEqual(await u.run("WenShu.call('project.get').then(p=>p.pages[0].blocks.map(b=>b.content))"),['甲共有文字乙完','下一段更新']);
 }
 await b.run("input.blur()");
 await b.run("WenShu.call('ui.history.undo',{}, {expectedRevision:WenShu.state().revision})");
 await a.wait("(await WenShu.call('project.get')).pages[0].blocks[1].content==='下一段'&&input.value==='甲共有文字乙完'");
 await b.run("WenShu.call('ui.history.redo',{}, {expectedRevision:WenShu.state().revision})");
 await a.wait("(await WenShu.call('project.get')).pages[0].blocks[1].content==='下一段更新'");
});

test('deleting an edited paragraph preserves the rejected draft without resurrecting the block',options,async t=>{
 const p=createPage('删除冲突',{id:'page1',blocks:[createBlock('markdown',{id:'left',content:'正文'}),createBlock('markdown',{id:'right',content:'保留'})]});
 const [a,b]=await pair(t,{pages:[p]},'/page/page1');
 await b.wait("document.querySelector('.article-layout [data-action=edit-page]')");
 await b.click('.article-layout [data-action=edit-page]');await openText(b,'left');
 await delayWrite(b);await insert(b,2,'未提交内容');await b.wait('window.releaseWrite');
 await a.run("WenShu.call('block.remove',{pageId:'page1',blockId:'left'},{expectedRevision:WenShu.state().revision})");
 const conflict="Object.values(await WenShu.call('ui.drafts.get')).some(d=>d.blockId==='left'&&d.value==='正文未提交内容'&&d.conflict&&!d.pending)";
 await b.wait(conflict);
 await b.run('releaseWrite()');
 await b.wait('rejections.length===1');
 assert.equal(await b.run(`(async()=>${conflict})()`),true);
 for(const user of [a,b]){
  assert.deepEqual(await user.run("WenShu.call('project.get').then(p=>p.pages[0].blocks.map(b=>b.content))"),['保留']);
 }
});

async function mouse(user,type,x,y,clickCount=1){
 const held=type!=='mouseReleased';
 await user.send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:held?1:0,clickCount});
}
const pt=(u,x,y)=>u.run(`(()=>{const r=document.querySelector('.board-canvas').getBoundingClientRect();return [r.x+r.width/2+(${x}),r.y+r.height/2+(${y})]})()`);
const dbl=async (u,pos)=>{
 for(const count of [1,2]){
  await mouse(u,'mousePressed',...pos,count);await mouse(u,'mouseReleased',...pos,count);
 }
 await u.wait("document.activeElement.matches('.board-edit-input')");
 await u.run('window.input=document.activeElement');
};
test('whiteboard: see live drag, concurrent moves, edit same sticky note, undo without overwriting a peer',options,async t=>{
 const elements=['one','two'].map((id,i)=>({kind:'note',id,x:i*320,y:0,w:200,h:140,text:i?'另一张':'便签'}));
 const {operations,page}=createTypedPageOperations('board','白板',{id:'bp',board:{version:1,elements}},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/bp');
 for(const u of [a,b])await u.wait("document.querySelector('.board-canvas')?.width>500");
 const [ax,ay]=await pt(a,-160,0),[bx,by]=await pt(b,160,0);
 await mouse(a,'mousePressed',ax,ay);await mouse(a,'mouseMoved',ax-31,ay+30);
 await b.wait("document.querySelector('.board-stage .peer-selection')&&document.querySelector('.board-stage .peer-label')?.textContent==='小林'");
 await b.shot('board-peers');
 await mouse(b,'mousePressed',bx,by);await mouse(b,'mouseMoved',bx+41,by-40);
 await delayWrite(b);await mouse(b,'mouseReleased',bx+41,by-40);await b.wait('window.releaseWrite');
 await mouse(a,'mouseReleased',ax-31,ay+30);
 await a.wait("(await WenShu.call('project.get')).resources[0].board.elements[0].x===-31&&WenShu.state().status==='synced'");
 await b.run('releaseWrite()');
 const board="(await WenShu.call('project.get')).resources[0].board.elements";
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&JSON.stringify(${board}.map(e=>e.x))==='[-31,361]'`);
 await Promise.all([dbl(a,[ax-31,ay+30]),dbl(b,await pt(b,-191,30))]);
 await Promise.all([insert(a,0,'甲'),insert(b,2,'乙')]);
 for(const u of [a,b])await u.wait("input.value==='甲便签乙'&&input===document.activeElement&&WenShu.state().status==='synced'");
 await b.run('input.setSelectionRange(1,3)');
 await a.wait("document.querySelector('.board-stage .peer-highlight')");
 await a.shot('note-peers');
 await a.run('input.blur()');
 await a.click('[data-board=undo]');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${board}[0].text==='便签乙'&&${board}[1].x===361`);
 assert.equal(await b.run('input.value'),'便签乙');
});

test('graph: concurrent node labels, peer selections and move previews stay live without refreshing',options,async t=>{
 const nodes=[createNode('项目',0,0,{id:'first'}),createNode('任务',400,0,{id:'second'})];
 const [a,b]=await pair(t,{documents:[{id:'dg',name:'画布',mode:'graph',source:'',graph:{...emptyGraph(),nodes}}]},'graph');
 const center=async(u,id)=>u.run(`(()=>{const r=document.querySelector('.node[data-node=${id}]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
 for(const u of [a,b]){
  await u.wait("document.querySelector('.node[data-node=first]')");
  const pos=await center(u,'first');
  for(const count of [1,2]){
   await mouse(u,'mousePressed',...pos,count);await mouse(u,'mouseReleased',...pos,count);
  }
  await u.wait("document.activeElement.matches('.node-inline-editor')");
  await u.run('window.input=document.activeElement');
 }
 await delayWrite(a);await insert(a,0,'甲');await a.wait('window.releaseWrite');await insert(b,2,'乙');
 await a.wait("input.value==='甲项目乙'");await a.run('releaseWrite()');
 for(const u of [a,b])await u.wait("input.value==='甲项目乙'&&input===document.activeElement&&WenShu.state().status==='synced'");
 await b.run("input.setSelectionRange(1,3)");
 await a.wait("document.querySelector('.peer-highlight')&&document.querySelector('.peer-selection')");
 await a.shot('graph-text');
 for(const u of [a,b])await u.run('input.blur()');
 const [x,y]=await center(a,'first'),[x2,y2]=await center(b,'second');
 await mouse(a,'mousePressed',x,y);await mouse(a,'mouseMoved',x+15,y+84);
 await b.wait("document.querySelector('.peer-selection[data-moving]')");
 await b.shot('graph-move');
 await mouse(b,'mousePressed',x2,y2);await mouse(b,'mouseMoved',x2+19,y2-65);
 await Promise.all([mouse(a,'mouseReleased',x+15,y+84),mouse(b,'mouseReleased',x2+19,y2-65)]);
 const graph="(await WenShu.call('project.get')).documents[0].graph";
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${graph}.nodes[0].y>0&&${graph}.nodes[1].y<0`);
 await b.run("document.getElementById('node-label').focus();window.input=document.activeElement");
 await insert(b,2,'已签');
 await a.wait(`${graph}.nodes[1].label==='任务已签'`);
 await a.click('#undo-btn');
 await b.wait(`${graph}.nodes[0].y===0&&${graph}.nodes[1].y<0&&${graph}.nodes[1].label==='任务已签'`);
 await a.click('#redo-btn');
 await b.wait(`${graph}.nodes[0].y>0&&${graph}.nodes[1].label==='任务已签'`);
});

test('composition and reconnection replay a pending edit exactly once and clear departed selections',options,async t=>{
 const p=createPage('输入法',{id:'page1',blocks:[createBlock('markdown',{id:'left',content:'原文'})]});
 const [a,b]=await pair(t,{pages:[p]},'/page/page1');
 for(const u of [a,b]){
  await u.wait("document.querySelector('.article-layout [data-action=edit-page]')");
  await u.click('.article-layout [data-action=edit-page]');await openText(u,'left');
 }
 await a.run('input.setSelectionRange(2,2)');
 await a.send('Input.imeSetComposition',{text:'han',selectionStart:3,selectionEnd:3});
 await insert(b,0,'新');
 await a.wait("(await WenShu.call('project.get')).pages[0].blocks[0].content==='新原文'");
 assert.equal(await a.run('input.value'),'原文han');
 assert.equal(await b.run('input.value'),'新原文');
 await a.send('Input.insertText',{text:'汉'});
 for(const u of [a,b])await u.wait("input.value==='新原文汉'&&WenShu.state().status==='synced'");
 await delayWrite(a);await insert(a,4,'续');await a.wait('window.releaseWrite');
 await insert(b,0,'再');await a.wait("input.value==='再新原文汉续'");
 await a.run("heldSocket.close()");
 await b.wait("input.value==='再新原文汉续'&&WenShu.state().status==='synced'");
 await a.wait("input.value==='再新原文汉续'&&input===document.activeElement&&WenShu.state().status==='synced'");
 await a.run("input.setSelectionRange(1,4)");
 await b.wait("document.querySelector('.peer-highlight')");
 await a.send('Page.navigate',{url:'about:blank'});
 await b.wait("!document.querySelector('.peer-label')");
 await insert(b,6,'。');
 await b.wait("WenShu.state().status==='synced'&&(await WenShu.call('project.get')).pages[0].blocks[0].content==='再新原文汉续。'");
});

test('three authors typing continuously into one paragraph converge, including a reader text selection',options,async t=>{
 const p=createPage('共同书写',{id:'page1',blocks:[createBlock('markdown',{id:'left',content:'原文'})]});
 const users=await pair(t,{pages:[p]},'/page/page1',['小林','小周','小赵']);
 for(const u of users)await u.wait("document.querySelector('.article-layout [data-action=edit-page]')");
 await users[0].run(`{const n=document.querySelector('[data-block=left] .block-content');const r=document.createRange();r.selectNodeContents(n);getSelection().removeAllRanges();getSelection().addRange(r);}`);
 await users[1].wait("document.querySelector('.peer-highlight')&&document.querySelector('.peer-label')?.textContent==='小林'");
 await users[0].run('getSelection().removeAllRanges()');
 for(const u of users){await u.click('.article-layout [data-action=edit-page]');await openText(u,'left');}
 const texts=['一二三四五六七八九十','甲乙丙丁戊己庚辛壬癸','春夏秋冬风雨雷电日月'];
 await Promise.all(users.map((u,i)=>u.run(`(async()=>{
  for(const c of '${texts[i]}'){
   input.setSelectionRange(input.value.length,input.value.length);
   input.setRangeText(c,input.selectionStart,input.selectionEnd,'end');
   input.dispatchEvent(new InputEvent('input',{data:c,bubbles:true}));
   await new Promise(done=>setTimeout(done,90));
  }
 })()`)));
 const versions=[];
 for(const u of users){
  await u.wait("WenShu.state().status==='synced'&&input.value.length>=32&&Object.keys(await WenShu.call('ui.drafts.get')).length===0");
  versions.push(await u.run("input.value"));
  assert.equal(await u.run('input===document.activeElement'),true);
 }
 assert.equal(new Set(versions).size,1);
 assert.deepEqual([...versions[0]].sort(),[...('原文'+texts.join(''))].sort());
 for(const text of texts)assert.equal([...versions[0]].filter(char=>text.includes(char)).join(''),text);
 // A new socket has no local echo, pending queue or unsent drafts.
 const reader=await browser(t,await users[0].run('location.href'),'核对者');
 assert.equal(await reader.run("WenShu.call('project.get').then(p=>p.pages[0].blocks[0].content)"),versions[0]);
 await users[0].shot('article-three');
});

test('spreadsheet peers share ranges, merge concurrent edits and resolve competing writes explicitly',options,async t=>{
 const {operations,page}=createTypedPageOperations('spreadsheet','共同计划',{id:'spreadsheet_page'},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/'+page.id);
 const ready="window.WenShuSpreadsheets?.list().length===1&&!WenShuSpreadsheets.list()[0].busy";
 const write=(u,address,value)=>u.run(`WenShuSpreadsheets.writeRange('sheet1','${address}',[[${JSON.stringify(value)}]])`);
 const save=u=>u.run("WenShuSpreadsheets.save().then(()=>true,()=>document.querySelector('.ws-advanced>.ws-editor-notice:not(.ws-remote)').textContent)");
 const read=u=>u.run("WenShuSpreadsheets.readRange('sheet1','B2:C2')");
 for(const u of [a,b])await u.wait(ready);
 await a.run("WenShuSpreadsheets.editWorkbook(book=>{const sheet=book.getActiveSheet();sheet.setActiveRange(sheet.getRange('B2:C3'));})");
 await b.wait("document.querySelector('.ws-peer')?.textContent.includes('小林 选中 工作表1 B2:C3')");
 await b.wait("document.querySelector('.ws-editor-frame').contentDocument.querySelector('.peer-label')?.textContent==='小林'");
 await b.shot('spreadsheet-selection');
 await write(a,'B2','甲');await write(b,'C2','乙');
 await delayWrite(b);
 await b.run("window.saving=WenShuSpreadsheets.save().then(()=>true,()=>document.querySelector('.ws-advanced>.ws-editor-notice:not(.ws-remote)').textContent);void 0");
 await b.wait('window.releaseWrite');
 assert.equal(await save(a),true);
 await b.wait("(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.B2?.value==='甲'");
 await b.run('releaseWrite()');
 assert.equal(await b.run('window.saving'),true);
 assert.deepEqual(await b.run('rejections'),['CONFLICT']);
 await a.wait(`${ready}&&(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.C2?.value==='乙'`);
 assert.deepEqual(await read(a),[['甲','乙']]);assert.deepEqual(await read(b),[['甲','乙']]);
 await write(a,'B2','另一端');await write(b,'B2','本地');await write(b,'C2','保留');
 assert.equal(await save(a),true);
 await b.wait("document.querySelector('.ws-remote').textContent.includes('B2')");
 assert.match(await save(b),/冲突/);
 assert.deepEqual(await read(b),[['本地','保留']]);
 await b.click('.ws-remote button:last-child');
 await b.wait(`${ready}&&!WenShuSpreadsheets.list()[0].dirty`);
 assert.deepEqual(await read(b),[['另一端','保留']]);
 await a.wait(`${ready}&&(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.C2.value==='保留'`);
 assert.deepEqual(await read(a),[['另一端','保留']]);
});

test('whiteboard links show peer selections and routing previews, merge first labels, preserve remote style on undo', options, async t=>{
 const elements=['src','dest'].map((id,i)=>({kind:'note',id,x:i*420,y:0,w:200,h:140,text:id}));
 elements.push({id:'line',kind:'edge',from:'src',to:'dest',lineType:'auto'});
 const {operations,page}=createTypedPageOperations('board','连线',{id:'links',board:{version:1,elements}},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/links');
 for(const u of [a,b])await u.wait("document.querySelector('.board-canvas')?.width>500");
 const [x,y]=await pt(a,0,0),board="(await WenShu.call('project.get')).resources[0].board.elements[2]";
 await mouse(a,'mousePressed',x,y);await mouse(a,'mouseReleased',x,y);
 const [grip]=await pt(a,-45,0);
 await mouse(a,'mousePressed',grip,y);await mouse(a,'mouseMoved',grip,y+80);
 await b.wait("document.querySelector('.board-stage .peer-selection')&&document.querySelector('.board-stage .peer-caret')&&document.querySelector('.board-stage .peer-label')?.textContent==='小林'");
 await mouse(a,'mouseReleased',grip,y+80);
 await b.wait(board+'.curveControls?.length===5');
 await Promise.all([dbl(a,[x,y]),dbl(b,await pt(b,0,0))]);
 await delayWrite(b);await insert(b,0,'乙');await b.wait('window.releaseWrite');
 await insert(a,0,'甲');await a.wait(board+".label==='甲'&&WenShu.state().status==='synced'");
 await b.run('releaseWrite()');
 for(const u of [a,b])await u.wait("input.value==='甲乙'&&input===document.activeElement&&WenShu.state().status==='synced'");
 await b.run('input.setSelectionRange(0,1)');
 await a.wait("document.querySelector('.board-stage .peer-highlight')");
 for(const u of [a,b])await u.run('input.blur()');
 await b.wait("document.querySelector('[data-edge-field=style]').offsetWidth>0");
 await b.run(`{const el=document.querySelector('[data-edge-field=style]');el.value='thick';el.dispatchEvent(new Event('change',{bubbles:true}));}`);
 await a.wait(board+".style==='thick'");
 await a.click('[data-board=undo]');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${board}.label==='乙'&&${board}.style==='thick'`);
});

test('smart table: live cell and detail presence, rebased autosave, same-cell conflict and recovery', options, async t => {
 const smartTable={version:1,activeTableId:'tasks',tables:[{id:'tasks',title:'任务',
  fields:[{id:'title',type:'text',title:'标题'},{id:'note',type:'text',title:'备注'}],
  records:[{id:'first',values:{title:'第一条',note:'待办'}}],
  views:[{id:'grid',type:'grid',title:'表格'},{id:'gallery',type:'gallery',title:'画册'}]}]};
 const {operations,page}=createTypedPageOperations('smartTable','智能表格',{id:'smart',smartTable},{});
 const preview=createPage('嵌入预览',{id:'smartpreview',blocks:[createBlock('smartTable',{id:'smartblock',resourceId:page.resourceId})]});
 const [a,b]=await pair(t,{pages:[page,preview],resources:[operations[0].resource]},'/page/smart');
 const field=(id,scope='.sd-stage')=>`${scope} input[data-cell-record=first][data-cell-field=${id}]`;
 const edit=(u,id,text,blur=false,scope)=>u.run(`{
   const input=document.querySelector('${field(id,scope)}');
   input.focus();input.value=${JSON.stringify(text)};input.dispatchEvent(new InputEvent('input',{bubbles:true}));
   input.setSelectionRange(0,2);if(${blur})input.blur();
 }`);
 const values="(await WenShu.call('project.get')).resources[0].smartTable.tables[0].records[0].values";
 for(const u of [a,b])await u.wait(`document.querySelector('${field('title')}')`);
 await edit(a,'title','小林的标题');
 await b.wait("document.querySelector('.sd-editor .peer-highlight')&&document.querySelector('.sd-peers')?.textContent.includes('小林 正在编辑 标题')");
 await b.shot('smart-grid');
 await delayWrite(b);
 await edit(b,'note','小周的备注',true);
 await b.wait("window.releaseWrite");
 await a.run('document.activeElement.blur()');
 await a.wait(`WenShu.state().status==='synced'&&${values}.title==='小林的标题'`);
 await b.run("releaseWrite()");
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&document.querySelector('${field('note')}').value==='小周的备注'&&document.querySelector('${field('title')}').value==='小林的标题'`);
 assert.deepEqual(await b.run('rejections'),['CONFLICT']);
 await edit(a,'title','继续输入');
 await a.run("window.composingCell=document.activeElement;composingCell.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))");
 await edit(b,'note','保留输入',true);
 await a.wait(`${values}.note==='保留输入'`);
 assert.equal(await a.run("document.activeElement===composingCell&&composingCell.value==='继续输入'"),true);
 await a.run("composingCell.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))");
 await a.wait(`document.querySelector('${field('note')}').value==='保留输入'&&document.activeElement.value==='继续输入'&&document.activeElement.selectionEnd===2`);
 await a.run('document.activeElement.blur()');
 await b.wait(`${values}.title==='继续输入'`);
 await a.click('[data-select-view=gallery]');
 await a.wait("document.querySelector('.sd-record-card [data-action=record-detail]')");
 await a.click('.sd-record-card [data-action=record-detail]');
 await a.wait(`document.querySelector('${field('title','.sd-detail-fields')}')`);
 await edit(a,'title','本地草稿',false,'.sd-detail-fields');
 await b.wait("document.querySelector('.sd-editor .peer-selection')&&document.querySelector('.sd-peers')?.textContent.includes('小林 正在编辑 标题')");
 await edit(b,'title','同事修改');
 await a.wait("document.querySelector('.sd-record-detail .sd-peer-competing')&&document.querySelector('.sd-editor .peer-selection')");
 await a.shot('smart-detail');
 await b.run('document.activeElement.blur()');
 await a.wait("document.querySelector('.sd-peer-conflict')?.textContent.includes('草稿已保留')");
 assert.equal(await a.run('document.activeElement.value'),'本地草稿');
 await a.run('document.activeElement.blur()');
 await a.wait("document.querySelector('[data-smart-status]').textContent.includes('保存失败')");
 assert.equal(await a.run(`(async()=>${values}.title)()`),'同事修改');
 await a.run("window.confirm=()=>true;document.querySelector('.sd-peer-conflict button:last-child').click()");
 await a.wait(`!document.querySelector('.sd-peer-conflict')&&document.querySelector('${field('title')}').value==='同事修改'`);
 await a.run("location.hash='#/page/smartpreview'");
 await a.wait("document.querySelector('.sd-reader [data-record-row=first]')");
 await edit(b,'note','预览同步');
 await a.wait("document.querySelector('.sd-reader .peer-label')?.textContent==='小周'&&document.querySelector('.sd-reader .sd-peers')?.textContent.includes('正在编辑 备注')");
 assert.equal(await a.run("Math.abs(document.querySelector('.sd-reader .peer-selection').getBoundingClientRect().x-document.querySelector('.sd-reader td[data-grid-field-id=note]').getBoundingClientRect().x)<2"),true);
 await a.shot('smart-preview');
 await b.run('document.activeElement.blur()');
 await a.wait("document.querySelector('.sd-reader td[data-grid-field-id=note]')?.textContent.includes('预览同步')");
 await b.wait("WenShu.state().status==='synced'&&!document.querySelector('.sd-editor[aria-busy=true]')");
 await b.click('[data-action=field-edit][data-field-id=title]');
 await a.wait("document.querySelector('.sd-reader .sd-peers')?.textContent.includes('正在编辑 标题')");
 assert.equal(await a.run("Math.abs(document.querySelector('.sd-reader .peer-selection').getBoundingClientRect().y-document.querySelector('.sd-reader th[data-field-id=title]').getBoundingClientRect().y)<2"),true);
});

test('spreadsheet peers follow real cell editing across dedicated page and resource preview or dialog',options,async t=>{
 const {operations,page}=createTypedPageOperations('spreadsheet','交叉入口',{id:'sheet_page'},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/'+page.id);
 const ready="window.WenShuSpreadsheets?.list().length===1&&!WenShuSpreadsheets.list()[0].busy";
 for(const u of [a,b])await u.wait(ready);
 await b.run(`location.hash='/resource/resource%3A${page.resourceId}'`);
 await b.wait("document.querySelector('.resource-page [data-cell=D4]')");
 const canvas=`(()=>{const frame=document.querySelector('.ws-editor-frame');const rect=frame.getBoundingClientRect();const grid=[...frame.contentDocument.querySelectorAll('canvas')].map(c=>c.getBoundingClientRect()).sort((a,b)=>b.width*b.height-a.width*a.height)[0];return grid?.width>500&&grid.left<5&&frame.contentDocument.elementFromPoint(396,grid.top+108)?.tagName==='CANVAS'?[rect.left+grid.left+396,rect.top+grid.top+108]:null})()`;
 await a.wait("document.querySelector('.ws-editor-frame').contentDocument.body.innerText.includes('开始')");
 await a.wait(canvas);
 const pos=await a.run(canvas);
 for(const count of [1,2]){
  await mouse(a,'mousePressed',...pos,count);await mouse(a,'mouseReleased',...pos,count);
 }
 await b.wait("document.querySelector('[data-cell=D4]')?.dataset.wsPeer==='小林'&&document.querySelector('.ws-peer').textContent.includes('正在编辑')");
 await b.shot('spreadsheet-preview-peers');
 await b.click('.resource-page [data-open-resource-editor]');
 await b.wait(ready);
 await b.wait("document.querySelector('.ws-editor-dialog .ws-peer')?.textContent.includes('小林 正在编辑 工作表1 D4')");
 await a.send('Input.insertText',{text:'同伴输入'});
 await b.run("WenShuSpreadsheets.writeRange('sheet1','C4',[['编辑期间保存']])");
 await b.run("WenShuSpreadsheets.save()");
 await a.wait("document.querySelector('.ws-remote')?.textContent.includes('C4')");
 await b.wait("document.querySelector('.ws-editor-dialog .ws-peer')?.textContent.includes('正在编辑')");
 await a.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
 await a.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
 await b.wait("document.querySelector('.ws-editor-dialog .ws-peer')?.textContent.includes('选中')");
 await b.run("WenShuSpreadsheets.writeRange('sheet1','D5',[['本地草稿']])");
 await a.run("WenShuSpreadsheets.save()");
 await b.wait("document.querySelector('.ws-remote').textContent.includes('D4')");
 await b.run("WenShuSpreadsheets.save()");
 assert.deepEqual(await b.run("WenShuSpreadsheets.readRange('sheet1','D4:D5')"),[['同伴输入'],['本地草稿']]);
 await a.wait(`${ready}&&(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.D5?.value==='本地草稿'`);
 assert.deepEqual(await a.run("WenShuSpreadsheets.readRange('sheet1','C4:D5')"),[['编辑期间保存','同伴输入'],[null,'本地草稿']]);
});

test('whiteboard competing line styles keep the losing draft, undo adopts the saved style', options, async t=>{
 const elements=['src','dest'].map((id,i)=>({kind:'note',id,x:i*420,y:0,w:200,h:140,text:id}));
 elements.push({id:'line',kind:'edge',from:'src',to:'dest',lineType:'auto'});
 const {operations,page}=createTypedPageOperations('board','冲突',{id:'competition',board:{version:1,elements}},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/competition');
 const field="document.querySelector('[data-edge-field=style]')";
 const setStyle=(u,value)=>u.run(`{const el=${field};el.value='${value}';el.dispatchEvent(new Event('change',{bubbles:true}));}`);
 for(const u of [a,b]){
  await u.wait("document.querySelector('.board-canvas')?.width>500");
  const pos=await pt(u,0,0);
  await mouse(u,'mousePressed',...pos);await mouse(u,'mouseReleased',...pos);
  await u.wait(field+'.offsetWidth>0');
 }
 const board="(await WenShu.call('project.get')).resources[0].board.elements[2]";
 await delayWrite(b);await setStyle(b,'dashed');await b.wait('window.releaseWrite');
 await setStyle(a,'thick');
 await a.wait(board+".style==='thick'&&WenShu.state().status==='synced'");
 await b.run('releaseWrite()');
 await b.wait("document.querySelector('.typed-page-notice.is-error')?.textContent.includes('冲突')");
 assert.equal(await b.run(field+'.value'),'dashed');
 await b.click('[data-board=undo]');
 await b.wait(field+".value==='thick'&&document.querySelector('.typed-page-notice').hidden");
 for(const u of [a,b])assert.equal(await u.run(`(async()=>${board}.style)()`),'thick');
});

test('spreadsheet timeout acknowledges rebased operations by ID while retaining edits made after submission',options,async t=>{
 const {operations,page}=createTypedPageOperations('spreadsheet','迟到的确认',{id:'late_sheet'},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/'+page.id);
 const ready="window.WenShuSpreadsheets?.list().length===1&&!WenShuSpreadsheets.list()[0].busy";
 for(const u of [a,b])await u.wait(ready);
 await b.run(`location.hash='/resource/resource%3A${page.resourceId}'`);
 await b.wait("document.querySelector('.resource-page [data-open-resource-editor]')");
 await b.click('.resource-page [data-open-resource-editor]');
 await b.wait(ready);
 const write=(u,address,value)=>u.run(`WenShuSpreadsheets.writeRange('sheet1','${address}',[[${value}]])`);
 const matrix=u=>u.run("WenShuSpreadsheets.readRange('sheet1','A1:B2')");
 const users=[a,b];
 await Promise.all(users.map(async(u,i)=>{
  await write(u,i?'B1':'A1',i+1);
  await delayWrite(u);
  // Shorten only the persistence observer's 15s timer. The held requests,
  // version rejection, retry, and subsequent acknowledgements all use real WebSockets.
  await u.run(`{
    const original=window.setTimeout;
    window.setTimeout=function(callback,ms,...args){
      if(ms===15000&&new Error().stack.includes('automation-session.js')){
        window.setTimeout=original;return original(callback,500,...args);
      }
      return original(callback,ms,...args);
    };
    window.timed=WenShuSpreadsheets.save().then(()=>false,()=>true);
  }`);
  await u.wait("window.releaseWrite");
  assert.equal(await u.run("window.timed"),true);
  await u.wait("document.querySelector('.ws-save-state').textContent.includes('等待服务器确认')");
  assert.equal(await u.run("document.querySelector('.ws-advanced [data-ws-action=save]').disabled"),true);
  await write(u,i?'B2':'A2',i+3);
 }));
 await a.run('releaseWrite()');
 await a.wait("WenShu.state().status==='synced'&&document.querySelector('.ws-save-state').textContent.includes('未保存')");
 await b.wait("(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.A1?.value===1");
 await b.run('releaseWrite()');
 await b.wait("WenShu.state().status==='synced'&&document.querySelector('.ws-save-state').textContent.includes('未保存')");
 assert.deepEqual(await b.run('rejections'),['CONFLICT']);
 for(const u of users){
  assert.equal(await u.run("WenShuSpreadsheets.list()[0].dirty"),true);
  assert.match(await u.run("document.querySelector('.ws-advanced>.ws-editor-notice:not(.ws-remote)').textContent"),/已收到上次保存确认/);
 }
 await b.run("WenShuSpreadsheets.save()");
 assert.deepEqual(await matrix(b),[[1,2],[null,4]]);
 await a.wait("(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.B2?.value===4");
 await a.run("WenShuSpreadsheets.save()");
 await b.wait(`${ready}&&(await WenShu.call('project.get')).resources[0].workbook.sheets[0].cells.A2?.value===3`);
 for(const u of users)assert.deepEqual(await matrix(u),[[1,2],[3,4]]);
});

async function importTexts(user,selector,files){
 await user.run(`(()=>{
  const input=document.querySelector(${JSON.stringify(selector)}),data=new DataTransfer();
  for(const [name,text] of Object.entries(${JSON.stringify(files)}))data.items.add(new File([text],name));
  input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 })()`);
}

test('Markdown UI: board, spreadsheet, independent smart table and workspace exports can be read back',options,async t=>{
 const typed=['board','spreadsheet','smartTable'].map(kind=>createTypedPageOperations(kind,kind,{id:'sample_'+kind},{}));
 const [u]=await pair(t,{pages:typed.map(v=>v.page),resources:typed.map(v=>v.operations[0].resource)},'/page/sample_board',['小林']);
 const read=async()=>{
  await u.wait("document.querySelector('#wiki-modal[open] textarea.copy-area')");
  const text=await u.run("document.querySelector('#wiki-modal textarea.copy-area').value");
  assert.match(text,/linkweave:transfer/);
  await u.click('#wiki-modal [data-modal-close]');
  return text;
 };
 await u.wait("document.querySelector('.board-export [data-action=export-markdown]')");
 const applyFile=async text=>{
  await importTexts(u,'[data-page-import-form] input[type=file]',{'append.md':text});
  await u.wait("document.querySelector('[data-page-import-form] button[type=submit]')?.disabled===false");
  await u.click('[data-page-import-form] button[type=submit]');
  await u.wait("!document.querySelector('#wiki-modal').open&&WenShu.state().status==='synced'");
 };
 await u.click('[data-board=export]');
 await u.click('.board-export [data-action=import-board-markdown]');
 await applyFile('白板追加');
 await u.click('[data-board=export]');
 await u.click('.board-export:not([hidden]) [data-action=export-markdown]');
 const board=await read();
 assert.match(board,/白板追加/);
 await u.run("location.hash='/page/sample_spreadsheet'");
 await u.wait("window.WenShuSpreadsheets?.list().length===1&&!WenShuSpreadsheets.list()[0].busy");
 await u.click('#topbar [data-page-menu]');await u.click('[data-page-command=export]');
 const sheet=await read();
 await u.click('#topbar [data-page-menu]');await u.click('[data-page-command=import]');
 await applyFile('| 列名 |\n| --- |\n| 插入记录 |');
 await u.wait("window.WenShuSpreadsheets?.list().length===1&&!WenShuSpreadsheets.list()[0].busy");
 assert.deepEqual(await u.run("WenShuSpreadsheets.readRange('sheet1','A1:A2')"),[['列名'],['插入记录']]);
 await u.run("location.hash='/resource/resource%3A"+typed[2].page.resourceId+"'");
 await u.wait("document.querySelector('[data-resource-markdown]')");
 await u.click('[data-resource-markdown]');await u.click('#wiki-modal [data-action=export-markdown]');
 const smart=await read();
 await importTexts(u,'#markdown-file',{'board.md':board,'sheet.md':sheet,'smart.md':smart,'external.md':'# 外部文档\n\n正文\n\n## 注意\n\n> [!TIP]\n> 提醒'});
 await u.wait("document.querySelector('#confirm-import')");
 await u.click('#confirm-import');
 await u.wait("!document.querySelector('#wiki-modal').open&&WenShu.state().status==='synced'");
 const project=await u.run('WenShu.call("project.get")');
 assert.equal(project.pages.length,6);
 assert.equal(project.resources.length,6);
 assert.equal(project.pages.find(p=>p.title==='外部文档').blocks.at(-1).type,'callout');
 await u.click('[data-action=workspace]');
 await u.wait("document.querySelector('[data-manager-export-md]')");
 await u.click('.workspace-tools summary');
 await u.click('[data-manager-export-md]');
 const workspace=await read();
 await importTexts(u,'#markdown-file',{'workspace.md':workspace});
 await u.wait("document.querySelector('#confirm-import')");
 assert.equal(await u.run("document.querySelector('#import-home-layout')?.checked"),false);
 await u.click('#confirm-import');
 await u.wait("!document.querySelector('#wiki-modal').open&&WenShu.state().status==='synced'");
 const restored=await u.run('WenShu.call("project.get")');
 assert.deepEqual(restored.home,project.home);
 assert.equal(restored.pages.length,12);
 assert.equal(restored.resources.length,12);
 assert.equal(restored.resources.filter(r=>r.board?.elements[0]?.text==='白板追加').length,4);
});

test('Markdown UI: graph export preserves manual positions when reimported as a new graph',options,async t=>{
 const nodes=[createNode('保留位置',234,123,{id:'first'})];
 const [u]=await pair(t,{documents:[{id:'dg',name:'画布',mode:'graph',source:'',graph:{...emptyGraph(),nodes}}]},'graph',['小林']);
 await u.wait("document.querySelector('.node[data-node=first]')");
 await u.click('[data-action=export]');await u.click('[data-export=md]');
 const text=await u.run("document.querySelector('#export-source').value");
 assert.match(text,/linkweave:transfer/);
 await importTexts(u,'#import-file',{'graph.md':text});
 await u.wait("document.querySelector('#confirm-graph-markdown')");
 await u.click('#confirm-graph-markdown');
 await u.wait("!document.querySelector('#modal').open&&WenShu.state().status==='synced'");
 const {documents}=await u.run("WenShu.call('project.get')");
 assert.equal(documents.length,2);
 assert.equal(documents.find(d=>d.id!=='dg').graph.nodes[0].x,234);
});

test('smart table: rich text inline competition keeps the unsaved original node tree', options, async t=>{
 const smartTable={version:1,activeTableId:'tasks',tables:[{id:'tasks',title:'资料',
  fields:[{id:'title',type:'text',title:'标题'},{id:'notes',type:'richText',title:'富文本'}],
  records:[{id:'first',values:{title:'第一条',notes:{format:'wenshu-rich-text',nodes:[{tag:'p',children:['原文']}]}}}],
  views:[{id:'grid',type:'grid',title:'表格'}]}]};
 const {operations,page}=createTypedPageOperations('smartTable','富文本',{id:'smart',smartTable},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/smart');
 for(const [person,text] of [[a,'保留草稿'],[b,'远程保存']]){
  await person.wait("document.querySelector('[data-record-row=first] [data-rich-text-summary]')");
  await person.run("document.querySelector('[data-record-row=first] [data-rich-text-summary]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
  await person.send('Input.insertText',{text});
 }
 await a.wait("document.querySelector('.sd-peers')?.textContent.includes('小周 也在编辑此处')&&document.querySelector('.sd-peer-competing')");
 await b.run('document.activeElement.blur()');
 const saved="(await WenShu.call('project.get')).resources[0].smartTable.tables[0].records[0].values.notes";
 await a.wait(`JSON.stringify(${saved}).includes('远程保存')`);
 assert.equal(await a.run('document.activeElement.textContent'),'原文保留草稿');
 await a.run('document.activeElement.blur()');
 await a.wait("document.querySelector('.sd-peer-conflict')?.textContent.includes('草稿已保留')");
 assert.equal(await a.run("document.querySelector('[data-record-row=first] [data-rich-text-summary]').textContent"),'原文保留草稿');
 assert.equal(await a.run(`(async()=>${saved}.nodes[0].children[0])()`),'原文远程保存');
});

test('graph: inline edge, group and document title survive IME, shared changes, cancellation and undo',options,async t=>{
 const nodes=[createNode('项目',0,0,{id:'first'}),createNode('任务',450,0,{id:'second'})];
 const edges=[{id:'join',source:'first',target:'second',label:'依赖',direction:'forward',style:'solid'}];
 const groups=[{id:'both',label:'分组',nodeIds:['first','second'],color:'blue'}];
 const [a,b]=await pair(t,{documents:[{id:'dg',name:'画布',mode:'graph',source:'',graph:{...emptyGraph(),nodes,edges,groups}}]},'graph');
 async function edit(u,selector,input){
  const pos=await u.run(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  for(const count of [1,2]){await mouse(u,'mousePressed',...pos,count);await mouse(u,'mouseReleased',...pos,count);}
  await u.wait(`document.activeElement.matches('${input}')&&!document.querySelector('dialog[open]')`);
  await u.run('window.input=document.activeElement');
 }
 const doc="(await WenShu.call('project.get')).documents[0]";
 for(const [selector,input,field,label] of [['.edge-label','.edge-label-editor','graph.edges[0].label','依赖'],
  ['[data-group=both] [data-group-grab=title]','.group-label-editor','graph.groups[0].label','分组'],
  ['#doc-title','.graph-name-editor','name','画布']]){
  await Promise.all([edit(a,selector,input),edit(b,selector,input)]);
  await a.run("input.dispatchEvent(new CompositionEvent('compositionstart'))");
  await insert(a,0,'甲');
  await a.run("input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await insert(b,2,'乙');
  await a.wait(`${doc}.${field}==='${label}乙' && input===document.activeElement && input.value==='甲${label}'`);
  if(field==='name')await a.wait("document.querySelector('#graph-title-peer')?.textContent.includes('小周')");
  await a.run("input.dispatchEvent(new CompositionEvent('compositionend'))");
  for(const u of [a,b])await u.wait(`input===document.activeElement&&input.value==='甲${label}乙'&&WenShu.state().status==='synced'`);
  await a.run("input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await b.wait(`input.value==='${label}乙'`);
  await a.wait("document.querySelector('#undo-btn').disabled");
  await insert(b,3,'次');
  await a.wait(`${doc}.${field}==='${label}乙次'`);
  await b.run("input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await a.wait("WenShu.state().status==='synced'");
  await b.click('#undo-btn');
  for(const u of [a,b])await u.wait(`${doc}.${field}==='${label}' && WenShu.state().status==='synced'`);
 }
});

test('formatted selections map to the same word in the reader, visual editor and Markdown source',options,async t=>{
 const content='本周 **交付** 计划',index=content.indexOf('交付');
 const p=createPage('排期',{id:'plan',blocks:[createBlock('markdown',{id:'line',content})]});
 const [a,b]=await pair(t,{pages:[p]},'/page/plan');
 await a.click('.article-layout [data-action=edit-page]');await openText(a,'line');
 await a.run(`input.setSelectionRange(${index},${index+2});document.dispatchEvent(new Event('selectionchange'))`);
 const over=selector=>`(()=>{const word=document.querySelector('${selector}')?.getBoundingClientRect();
  const peer=document.querySelector('.peer-highlight')?.getBoundingClientRect();
  return peer&&word&&Math.abs(word.left-peer.left)<2&&Math.abs(word.right-peer.right)<2;})()`;
 await b.wait(over('[data-block=line] .block-content strong'));
 await b.run(`{const r=document.createRange();r.selectNodeContents(document.querySelector('[data-block=line] .block-content strong'));
  getSelection().removeAllRanges();getSelection().addRange(r);}`);
 await a.wait(over('[data-block=line] .md-edit-surface strong'));
 await b.click('.article-layout [data-action=edit-page]');await openText(b,'line');
 await b.wait(over('[data-block=line] .md-edit-surface strong'));
 await b.click('[data-md-mode=source]');
 await b.wait(`(()=>{const range=document.createRange(),node=input.firstChild;
  range.setStart(node,${index});range.setEnd(node,${index+2});
  const word=range.getBoundingClientRect(),peer=document.querySelector('.peer-highlight')?.getBoundingClientRect();
  return peer&&Math.abs(word.left-peer.left)<2&&Math.abs(word.right-peer.right)<2;})()`);
 await a.send('Input.insertText',{text:'验收'});
 await b.wait("input===document.activeElement&&input.value==='本周 **验收** 计划'&&input.textContent===input.value");
 await b.click('[data-md-mode=visual]');
 assert.equal(await b.run("input.querySelector('strong').textContent"),'验收');
});

test('long article body remains in place during remote update and refreshes on blur',options,async t=>{
 const content=('段落内容'.repeat(30)+'\n\n').repeat(70)+'末尾';
 const p=createPage('协同长文',{id:'page1',blocks:[createBlock('markdown',{id:'left',content}),createBlock('markdown',{id:'right',content:'下一段'})]});
 const [a,b]=await pair(t,{pages:[p]},'/page/page1');
 for(const u of [a,b]){
  await u.wait("document.querySelector('.article-layout [data-action=edit-page]')");
  await u.click('.article-layout [data-action=edit-page]');
  await openText(u,'left');
  await u.run('window.start=input.firstElementChild;window.end=input.lastElementChild;void 0');
 }
 await insert(a,0,'甲');
 await b.wait("input.value.startsWith('甲段落')");
 assert.deepEqual(await b.run('[input.firstElementChild===start,input.lastElementChild===end,input===document.activeElement]'),[true,true,true]);
 await insert(b,content.length+1,'乙');
 await a.wait("input.value.endsWith('末尾乙')");
 for(const u of [a,b]){
  await u.wait("WenShu.state().status==='synced'&&!(Object.keys(await WenShu.call('ui.drafts.get')).length)");
  assert.equal(await u.run('input.value'),'甲'+content+'乙');
  assert.deepEqual(await u.run("input.blur();[...document.querySelectorAll('[data-block=left] .markdown-body p')].map(p=>p.textContent).filter((p,i,ps)=>i===0||i===ps.length-1)"),['甲'+'段落内容'.repeat(30),'末尾乙']);
 }
});

test('whiteboard text formatting merges with an active peer editor and undo preserves peer content',options,async t=>{
 const elements=[{kind:'note',id:'title',x:0,y:0,w:200,h:140,text:'便签'}];
 const {operations,page}=createTypedPageOperations('board','白板',{id:'bp',board:{version:1,elements}},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/bp');
 for(const u of [a,b])await u.wait("document.querySelector('.board-canvas')?.width>500");
 await Promise.all([dbl(a,await pt(a,0,0)),dbl(b,await pt(b,0,0))]);
 await delayWrite(b);await insert(b,0,'新');await b.wait('window.releaseWrite');
 await a.click('[data-text-toggle=bold]');
 const note="(await WenShu.call('project.get')).resources[0].board.elements[0]";
 await a.wait(`${note}.fontWeight===700&&WenShu.state().status==='synced'`);
 await b.run('releaseWrite()');
 for(const u of [a,b])await u.wait("input.value==='新便签'&&input.style.fontWeight==='700'&&WenShu.state().status==='synced'");
 assert.equal(await b.run('input===document.activeElement&&input.selectionStart===1'),true);
 await a.run('input.blur()');await a.click('[data-board=undo]');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&!${note}.fontWeight&&${note}.text==='新便签'`);
});

const boardData="(await WenShu.call('project.get')).resources[0].board.elements";
const pixelAt=(x,y)=>`(()=>{const c=document.querySelector('.board-canvas');return c.getContext('2d').getImageData(c.width/2+(${x}),c.height/2+(${y}),1,1).data[3]})()`;
async function inkBoard(t){
 const elements=['one','two'].map((id,i)=>({kind:'note',id,x:i*320,y:0,w:200,h:140,text:id}));
 elements.push({kind:'stroke',id:'ink',points:[[260,20],[260,120]],color:'#334455',width:8});
 const {operations,page}=createTypedPageOperations('board','白板',{id:'bp',board:{version:1,elements}},{});
 const users=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/bp');
 for(const u of users)await u.wait(`document.querySelector('.board-canvas')?.width>500&&${pixelAt(0,0)}>200`);
 return users;
}
test('whiteboard: live canvas moves and erases during a second gesture, then undo leaves the peer removal intact',options,async t=>{
 const [a,b]=await inkBoard(t);
 const start=await pt(a,-160,0),end=await pt(a,-240,20),ink=await pt(b,0,0);
 await mouse(a,'mousePressed',...start);await mouse(a,'mouseMoved',...end);
 await b.wait(`${pixelAt(-305,15)}>180&&${pixelAt(-87,15)}===0&&${boardData}[0].x===0`);
 await b.click('[data-board=eraser]');await mouse(b,'mousePressed',...ink);
 await a.wait(`${pixelAt(0,0)}===0&&${boardData}.length===3`);
 await mouse(b,'mouseReleased',...ink);
 await a.wait(`${boardData}.length===2&&${pixelAt(-305,15)}>180`);
 await mouse(a,'mouseReleased',...end);
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===2&&${boardData}[0].x===-80`);
 await a.click('[data-board=undo]');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===2&&${boardData}[0].x===0&&${pixelAt(0,0)}===0`);
});
test('whiteboard: erase a peer’s moving stroke at its visible position while the move receipt is pending',options,async t=>{
 const [a,b]=await inkBoard(t);
 const start=await pt(a,0,0),end=await pt(a,36,0),at=await pt(b,36,0);
 await delayWrite(a);
 await mouse(a,'mousePressed',...start);await mouse(a,'mouseMoved',...end);
 await b.wait(`${pixelAt(36,0)}>200&&${pixelAt(0,0)}===0`);
 await mouse(a,'mouseReleased',...end);await a.wait('window.releaseWrite');
 await b.click('[data-board=eraser]');await mouse(b,'mousePressed',...at);await mouse(b,'mouseReleased',...at);
 await a.wait(`${boardData}.length===2&&${pixelAt(36,0)}===0`);
 await a.run('releaseWrite()');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===2`);
 await a.click('[data-board=stroke]');await mouse(a,'mousePressed',...start);await mouse(a,'mouseReleased',...start);
 for(const u of [a,b]){
  await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===3&&!${boardData}.some(i=>i.id==='ink')&&${pixelAt(0,0)}>200`);
  assert.equal(await u.run("document.body.innerText.includes('保留副本')||!!document.querySelector('.typed-page-notice:not([hidden])')"),false);
 }
});

for(const blur of [false,true])test('whiteboard: erasing the link being edited retains its pending label for a new note without reloading, blur='+blur,options,async t=>{
 const elements=['src','dest'].map((id,i)=>({kind:'note',id,x:i*420,y:0,w:200,h:140,text:id}));
 elements.push({id:'line',kind:'edge',from:'src',to:'dest',lineType:'auto'});
 const {operations,page}=createTypedPageOperations('board','连线',{id:'links',board:{version:1,elements}},{});
 const [a,b]=await pair(t,{pages:[page],resources:[operations[0].resource]},'/page/links');
 for(const u of [a,b])await u.wait("document.querySelector('.board-canvas')?.width>500");
 await dbl(a,await pt(a,0,0));await delayWrite(a);await insert(a,0,'待保存的说明');await a.wait('window.releaseWrite');
 if(blur)await a.run('input.blur()');
 const pos=await pt(b,0,0);
 await b.click('[data-board=eraser]');await mouse(b,'mousePressed',...pos);await mouse(b,'mouseReleased',...pos);
 await a.wait("document.querySelector('.board-removed-text textarea')?.value==='待保存的说明'");
 await a.run('releaseWrite()');
 await a.wait("WenShu.state().status==='synced'");
 await a.click('.board-removed-text button');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===3&&${boardData}.every(el=>el.kind==='note')&&${boardData}[2].text==='待保存的说明'`);
});

test('whiteboard: concurrent erasers restore only the stroke removed by this author on undo',options,async t=>{
 const [a,b]=await inkBoard(t);
 const p=await pt(a,0,0),q=await pt(b,0,0);
 // Let both users hit the original before either sees the other gesture.
 await a.run(`{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){
   if(JSON.parse(data).type!=='presence')return send.call(this,data);
 }}`);
 await delayWrite(a);
 await a.click('[data-board=eraser]');await mouse(a,'mousePressed',...p);await mouse(a,'mouseReleased',...p);
 await a.wait('window.releaseWrite');
 await b.click('[data-board=eraser]');await mouse(b,'mousePressed',...q);await mouse(b,'mouseReleased',...q);
 await b.wait(`WenShu.state().status==='synced'&&${boardData}.length===2`);
 await a.wait("document.querySelector('[data-board=undo]').disabled");
 await a.run('releaseWrite()');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===2`);
 const owns=await Promise.all([a,b].map(u=>u.run("!document.querySelector('[data-board=undo]').disabled")));
 assert.equal(owns.filter(Boolean).length,1);
 await (owns[0]?a:b).click('[data-board=undo]');
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&${boardData}.length===3&&${pixelAt(0,0)}>200`);
});

test('whiteboard: IME keeps the composing word while a peer erases and edits the same note',options,async t=>{
 const [a,b]=await inkBoard(t);
 await dbl(a,await pt(a,-160,0));await a.run("input.setSelectionRange(3,3)");
 await a.send('Input.imeSetComposition',{text:'han',selectionStart:3,selectionEnd:3});
 const q=await pt(b,0,0);
 await b.click('[data-board=eraser]');await mouse(b,'mousePressed',...q);await mouse(b,'mouseReleased',...q);
 await a.wait(`${boardData}.length===2&&${pixelAt(0,0)}===0&&input===document.activeElement&&input.value==='onehan'`);
 await b.click('[data-board=select]');await dbl(b,await pt(b,-160,0));await insert(b,0,'甲');
 await a.wait(`${boardData}[0].text==='甲one'&&input.value==='onehan'`);
 await a.send('Input.insertText',{text:'汉'});
 for(const u of [a,b])await u.wait(`WenShu.state().status==='synced'&&input.value==='甲one汉'&&${boardData}.length===2&&${boardData}[0].text==='甲one汉'`);
});
