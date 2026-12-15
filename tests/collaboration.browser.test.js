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
 const wait=(expr)=>run(`new Promise((ok,fail)=>{const start=Date.now();async function poll(){
  try{if(${expr})return ok(true);}catch{}
  if(Date.now()-start>7000)return fail(Error(${JSON.stringify(nickname+' timeout '+expr)}+' '+document.body.innerText.slice(-360)+' '+document.activeElement?.value));
  setTimeout(poll,25);
 }poll()})`);
 const click=selector=>run(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const shot=async name=>{if(process.env.LUOJIAN_COLLAB_IMAGES)await writeFile(path.join(process.env.LUOJIAN_COLLAB_IMAGES,name+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));};
 await send('Page.navigate',{url});
 await wait('document.querySelector("#first-nickname input")');
 await run(`{const f=document.querySelector('#first-nickname');f.elements.nickname.value='${nickname}';f.requestSubmit()}`);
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
 assert.deepEqual(await b.run('rejections'),['CONFLICT']);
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
 await a.run(`input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  input.value='原文han';input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));`);
 await insert(b,0,'新');
 await a.wait("(await WenShu.call('project.get')).pages[0].blocks[0].content==='新原文'");
 assert.equal(await a.run('input.value'),'原文han');
 await a.run(`input.value='原文汉';
  input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'汉'}));`);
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
 await users[0].shot('article-three');
});
