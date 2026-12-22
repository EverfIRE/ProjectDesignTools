import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {createDefaultHome,createHomeModule} from '../public/core/home.js';
import {useTestNickname} from './helpers/test-nickname.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
test('article and home bylines are private to the reader, searchable, live and absent from content',
 {skip:!executable,timeout:70000}, async t=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'paragraph-view-'));
  const app=await createApp({dataDir,host:'127.0.0.1',port:0,automationTickMs:0});
  let child,cdp;
  t.after(async()=>{cdp?.close();await child?.dispose();await app.close();await rm(dataDir,{recursive:true,force:true});});
  const origin='http://127.0.0.1:'+app.port;
  async function post(url,body,token){
    const response=await fetch(origin+url,{method:'POST',headers:{'content-type':'application/json',...(token&&{authorization:'Bearer '+token})},body:JSON.stringify(body)});
    const result=await response.json();
    assert.ok(response.ok,JSON.stringify(result).slice(0,160));
    return result;
  }
  const password='test-editor-password',readerPassword='test-reader-password';
  const content='## 场景氛围\n\n远处保留一层薄雾，轮廓向海平面渐隐。\n\n入口的石阶由苔藓和碎石覆盖。';
  const page=createPage('港口场景设计',{id:'harbor',summary:'本轮确认环境光、入口材质和交付细节。',updatedBy:'旧页面署名',blocks:[
    createBlock('markdown',{id:'intro',content}),
    createBlock('callout',{id:'tips',content:'确认远景层次，保留地标建筑。'}),
  ]});
  const a=await post('/api/v1/projects',{name:'海岸场景',password,readerPassword,nickname:'林沐',pages:[page]});
  const id=a.project.id;
  const b=await post('/api/projects/'+id+'/join',{role:'editor',nickname:'许宁',password});
  const edit=(user,revision,...ops)=>post('/api/v1/projects/'+id+'/operations',{expectedRevision:revision,requestId:'change_'+revision,ops},user.token);
  const update=value=>({kind:'block:update',pageId:'harbor',id:'intro',patch:{content:value}});
  const second=content.replace('薄雾','蓝灰色薄雾'),third=second.replace('碎石','细碎的砂砾');
  const home=createDefaultHome();
  home.modules.unshift(createHomeModule('content',{id:'notes',title:'工作记录',block:createBlock('markdown',{id:'notice',content:'本周目标\n\n更新场景入口'})}));
  await edit(a,0,update(second),{kind:'home:replace',home,expected:a.project.home});
  await edit(b,1,update(third),{kind:'block:update',pageId:'harbor',id:'tips',patch:{content:'验收时确认远景层次，保留地标建筑。'}});
  child=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
  cdp=await connectCDP(child.webSocketUrl,{timeoutMs:18000});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(name,args)=>cdp.send(name,args,sessionId);
  const errors=[];
  cdp.on('Runtime.exceptionThrown',(v,s)=>{if(s===sessionId)errors.push(v.exceptionDetails);});
  await send('Runtime.enable');await send('Page.enable');await useTestNickname(send,'只读用户');
  const size=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await size(1440,930);
  const evaluate=async expression=>{
    const value=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(value.exceptionDetails)throw Error(JSON.stringify(value.exceptionDetails));
    return value.result.value;
  };
  const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
    if(${condition})resolve(true);else if(Date.now()-start>8000)reject(Error(document.body.innerText.slice(-550)));else setTimeout(check,45);
  }check()})`);
  const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
  await send('Page.navigate',{url:origin+'/?project='+id+'#/page/harbor'});
  await wait('document.querySelector("#join-form")');
  await evaluate(`(()=>{const f=document.querySelector('#join-form');f.elements.role.value='reader';f.elements.role.dispatchEvent(new Event('change',{bubbles:true}));f.elements.password.value='${readerPassword}';f.requestSubmit()})()`);
  await wait('window.WenShu?.state().status==="synced"');
  await evaluate('location.hash="#/page/harbor"');
  await wait('document.querySelector(".article-title") && document.querySelector(".author-toggle")');
  assert.equal(await evaluate('document.querySelectorAll(".author-panel,[data-paragraph-author]").length'),0);
  const body=await evaluate('document.querySelector("#block-grid").textContent');
  await click('.author-toggle');
  const authors='[...document.querySelectorAll("#block-grid [data-paragraph-author]")].map(el=>el.dataset.paragraphAuthor)';
  assert.deepEqual(await evaluate(authors),['未记录','林沐','许宁','许宁']);
  assert.equal(await evaluate('document.querySelector("#block-grid").textContent'),body);
  await evaluate('document.querySelector(".author-search").value="许宁";document.querySelector(".author-search").dispatchEvent(new Event("input"))');
  assert.equal(await evaluate('document.querySelectorAll(".author-row").length'),2);
  await click('.author-row');
  assert.match(await evaluate('document.querySelector(".author-located").textContent'),/砂砾/);
  await edit(a,2,update(third.replace('细碎的砂砾','砂岩')));
  await wait('document.querySelectorAll(".author-row").length===1');
  assert.deepEqual(await evaluate(authors),['未记录','林沐','林沐','许宁']);
  assert.equal(await evaluate('WenShu.state().revision'),3);
  await click('.author-toggle');
  assert.equal(await evaluate('document.querySelectorAll(".author-panel,[data-paragraph-author]").length'),0);
  await size(390,844);
  await click('.author-toggle');
  assert.ok(await evaluate('document.querySelector(".author-panel").getBoundingClientRect().right<=innerWidth && document.querySelector(".author-toggle").getBoundingClientRect().right<=innerWidth'));
  await evaluate('location.hash="#/home"');
  await wait('document.querySelector(".home-module") && !document.querySelector(".author-panel")');
  await size(1280,860);
  await click('.author-toggle');
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-home-module=notes] p")].map(el=>el.dataset.paragraphAuthor)'),['林沐','林沐']);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
  await wait('!document.querySelector(".author-panel")');
  assert.equal(await evaluate('WenShu.state().revision'),3);
  assert.deepEqual(errors,[]);
});
