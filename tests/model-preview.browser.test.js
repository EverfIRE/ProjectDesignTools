import {mayaASCII,mayaBinary} from './helpers/maya.js';
import {emptyGraph} from '../public/core/graph.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import {localDemoRoute} from './helpers/local-demo.js';
import { computerName } from '../public/computer-name.js';

import {verifyProjectAssetBlob, projectAssetMime} from '../public/core/project-asset-types.js';
import {OBJLoader,FBXLoader} from '../public/vendor/three/model.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {validateProject} from '../public/core/operations.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {importMarkdown} from '../public/wiki-import.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function fixture(t,desktopNickname){
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-model-'));
  const app=await createApp({dataDir,desktopNickname});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+app.port;
  const {project,token}=await (await fetch(base+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'测试工程',nickname:'创建人',accessMode:'open'})})).json();
  const browser=await launchChromium({executable}), cdp=await connectCDP(browser.webSocketUrl);
  t.after(async()=>{cdp.close();await browser.dispose();});
  const open=async path=>{
    const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
    const send=(method,params={})=>cdp.send(method,params,sessionId);
    await send('Page.enable');
    const read=async expression=>{
      const r=await send('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);
      return r.result.value;
    };
    if(!path)path=await localDemoRoute(send,read,app);
    await send('Page.navigate',{url:base+path});
    const wait=async condition=>{
      for(let n=0;n<150;n++){
        if(await read(condition))return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      assert.fail('timeout '+condition+' '+(await read('[document.querySelector("#upload-progress")?.innerText,document.body?.innerText.slice(-550),Array.from(document.querySelectorAll(".model-view"),el=>el.innerText)]')));
    };
    // Wait for the new JS context before using Runtime.evaluate again.
    const reload=async()=>{
      const {promise,resolve}=Promise.withResolvers();
      const off=cdp.on('Page.domContentEventFired',(_,id)=>{if(id===sessionId)resolve();});
      try{await send('Page.reload');await promise;}finally{off();}
    };
    return {read,wait,send,reload};
  };
  return {open,project,base,token,cdp,dataDir};
}

const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7400
}
Objects:  {
	Geometry: 1, "Geometry::Demo", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,1,0,0,0,1,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
	}
	Model: 2, "Model::Demo", "Mesh" {
		Version: 232
	}
}
Connections:  {
	C: "OO",1,2
	C: "OO",2,0
}
`;
test('FBX and OBJ upload validation and triangle decoding',async()=>{
  for(const [ext,source] of Object.entries({obj,fbx})){
    const mime = 'model/'+ext;
    assert.equal(projectAssetMime('零件.'+ext.toUpperCase(),'application/octet-stream'),mime);
    assert.equal(await verifyProjectAssetBlob(new Blob([source]),mime),true);
    assert.equal(await verifyProjectAssetBlob(new Blob(['unrelated']),mime),false);
    const parsed = ext==='obj'?new OBJLoader().parse(source):new FBXLoader().parse(new TextEncoder().encode(source).buffer,'');
    assert.equal(parsed.children[0].geometry.attributes.position.count,3);
  }
});
test('model references, caption and layout survive Markdown and reject remote URLs',()=>{
  const assetId='a_'+'a'.repeat(32), now=new Date().toISOString();
  const block=createBlock('model',{url:'/api/projects/CURRENT/assets/'+assetId,assetId,caption:'零件说明',alt:'零件.obj',span:6,height:320});
  const page=createPage('部件',{blocks:[block]});
  const current={id:'CURRENT',name:'测试',revision:1,createdAt:now,updatedAt:now,pages:[page],documents:[{id:'doc',name:'图表',mode:'graph',source:'',graph:emptyGraph()}]};
  const decoded=importMarkdown(pageToMarkdown(page,current),'预览.md',current).page.blocks[0];
  for(const key of ['type','url','assetId','alt','caption','span','height']) assert.equal(decoded[key],block[key]);
  page.blocks[0].url='https://example.invalid/part.obj';
  assert.throws(()=>validateProject(current),/项目附件/);
});

for(const local of [false,true])test((local?'local':'server')+' page renders both model formats and restores the saved preview',{skip:!executable,timeout:65000},async t=>{
  const {open,project}=await fixture(t,()=>computerName('zhang','张晴'));
  const {read,wait,send,reload}=await open(local?'':'/?project='+project.id);
  await wait("window.WenShu?.state().projectId&&!WenShu.state().projectOperationBusy");
  const revision = await read("WenShu.state().revision");
  await read("WenShu.call('page.create',{title:'模型',id:'model_test'},{expectedRevision:WenShu.state().revision})");
  await read("location.hash='#/page/model_test'");
  await wait("!!document.querySelector('[data-action=edit-page]')");
  await read("document.querySelector('[data-action=edit-page]').click()");
  for(const [ext,source] of Object.entries({obj,fbx})){
    await wait("!!document.querySelector('[data-component-type=model]')");
    await read("document.querySelector('[data-component-type=model]').click()");
    await wait("!!document.querySelector('.media-placeholder [data-media-block]')");
    await read("if(!document.querySelector('#wiki-modal[open] #choose-media-file'))document.querySelector('.media-placeholder [data-media-block]').click()");
    await wait("!!document.querySelector('#wiki-modal[open] #choose-media-file')");
    await read(`{const data=new DataTransfer();data.items.add(new File([${JSON.stringify(source)}],'示例.${ext}'));
      const input=document.querySelector('#media-file');input.files=data.files;input.dispatchEvent(new Event('change'));}`);
    await wait("!document.querySelector('#wiki-modal[open]')");
    await read("document.querySelectorAll('.model-view').item("+ (ext==='obj'?0:1) +")?.scrollIntoView({block:'center'})");
    await wait("!!Array.from(document.querySelectorAll('.model-view')).find(el=>el.textContent.includes('示例."+ext+"')&&el.querySelector('canvas'))");
  }
  await wait('WenShu.state().revision>='+ (revision+5));
  await read('window.beforeModelReload=true'); await reload();
  await wait("!window.beforeModelReload&&document.querySelectorAll('.model-view').length===2");
  await read("document.querySelectorAll('.model-view')[1].scrollIntoView({block:'center'})");
  await wait("document.querySelectorAll('.model-view')[1].querySelector('canvas')!=null");
  const clip=await read("(()=>{const {x,y,width,height}=document.querySelectorAll('.model-view')[1].querySelector('canvas').getBoundingClientRect();return {x,y,width,height}})()");
  const capture=async()=>{
    await read("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(1))))");
    const {data}=await send('Page.captureScreenshot',{clip:{...clip,y:clip.y+await read('scrollY'),scale:1}});
    return data;
  };
  const before=await capture();
  const x=clip.x+clip.width/2, y=clip.y+clip.height/2;
  const mouse=(type,dx)=>send('Input.dispatchMouseEvent',{type,x:x+dx,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  await mouse('mousePressed',0); await mouse('mouseMoved',45); await mouse('mouseReleased',45);
  assert.ok(before!==await capture(),'旋转后画面发生变化');
  await read("document.querySelectorAll('[data-model-reset]')[1].click()");
  assert.ok(before===await capture(),'复位恢复初始画面');
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:160});
  assert.ok(before!==await capture(),'滚轮缩放改变画面');
  const fbxReview="document.querySelectorAll('.model-view')[1]?.querySelector('[data-model-review]:not(:disabled)')";
  await wait('!!'+fbxReview);
  await read(fbxReview+'.click()');
  await wait("!!document.querySelector('.model-review[open]')");
  await read("document.querySelector('[data-review-mode=box]').click()");
  const center=await read("(()=>{const r=document.querySelector('.model-review canvas').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  for(const [type,offset] of [['mousePressed',-60],['mouseMoved',30],['mouseReleased',60]]){
    await send('Input.dispatchMouseEvent',{type,x:center.x+offset,y:center.y+offset,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  }
  await read("(()=>{const t=document.querySelector('.review-form textarea');t.value='调整 FBX 边缘';t.dispatchEvent(new Event('input'));document.querySelector('.review-form [type=submit]').click()})()");
  await wait("document.querySelector('.review-message').textContent.includes('已保存')");
  await read("document.querySelector('[data-review-close]').click();window.wasReview=true");
  await reload();
  await wait("!window.wasReview&&document.querySelectorAll('.model-view').length===2");
  await read("document.querySelectorAll('.model-view')[1].scrollIntoView({block:'center'})");
  await wait(fbxReview+"?.textContent==='批注 1'");
});

test('surface review uses real depth, brush and box, shares feedback and persists resolution',{skip:!executable,timeout:60000},async t=>{
  const {open,base,token,project}=await fixture(t,()=>computerName('zhang','张晴'));
  const endpoint=base+'/api/v1/projects/'+project.id;
  async function request(path,data,mime='application/json'){
    const r=await fetch(endpoint+path,{method:data?'POST':'GET',body:data&&mime==='application/json'?JSON.stringify(data):data,
      headers:{Authorization:'Bearer '+token,'Content-Type':mime}});
    const value=await r.json();
    assert.ok(r.ok,JSON.stringify(value));
    return value;
  }
  const {asset}=await request('/assets?name=part.obj','v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nf 1 2 3 4\nv -1 -1 -0.2\nv 1 -1 -0.2\nv 1 1 -0.2\nv -1 1 -0.2\nf 8 7 6 5\n','model/obj');
  await request('/actions',{requestId:'init_model',expectedRevision:0,action:'page.create',
    args:{title:'模型评审',id:'review',blocks:[{type:'model',id:'part',assetId:asset.id,url:asset.url,alt:'样件.obj'}]}});
  async function reviewer(){
    const tab=await open('/?project='+project.id+'#/page/review');
    const {read,wait,send}=tab;
    await send('Emulation.setDeviceMetricsOverride',{width:1210,height:820,deviceScaleFactor:1,mobile:false});
    const click=async sel=>{await wait('!!document.querySelector('+JSON.stringify(sel)+')');await read('document.querySelector('+JSON.stringify(sel)+').click()');};
    await wait('!!document.querySelector("[data-model-review]:not(:disabled)")');
    await click('[data-model-review]');
    await wait('!!document.querySelector(".model-review[open]")');
    const clip=await read("(()=>{const {x,y,width,height}=document.querySelector('.model-review canvas').getBoundingClientRect();return {x,y,width,height}})()");
    const move=(type,dx,dy)=>send('Input.dispatchMouseEvent',{type,x:clip.x+clip.width/2+dx,y:clip.y+clip.height/2+dy,
      button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
    const drag=async(dx,dy,ex,ey)=>{await move('mousePressed',dx,dy);await move('mouseMoved',ex,ey);await move('mouseReleased',ex,ey);};
    const color=async()=>{
      await send("Page.bringToFront");
      await read('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(1))))');
      const {data}=await send('Page.captureScreenshot',{clip:{...clip,y:clip.y+await read('scrollY'),scale:1}});
      const count=await read(`(async()=>{const img=new Image();img.src="data:image/png;base64,${data}";await img.decode();
        const c=document.createElement("canvas");c.width=img.width;c.height=img.height;const ctx=c.getContext("2d");
        ctx.drawImage(img,0,0);const px=ctx.getImageData(0,0,c.width,c.height).data;
        let n=0;for(let i=0;i<px.length;i+=4)if(px[i]>px[i+1]+90&&px[i+1]>px[i+2]+12)n++;
        return n;})()`);
      return count;
    };
    const write=async text=>read(`{const el=document.querySelector('.review-form textarea');el.value=${JSON.stringify(text)};el.dispatchEvent(new Event('input'));}`);
    const key=async(key,modifiers=0)=>{
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,modifiers});
    };
    const set=(selector,value)=>read(`{const field=document.querySelector('${selector}');field.value='${value}';field.dispatchEvent(new Event('change'))}`);
    const shot=async name=>{
      if(process.env.MODEL_ANNOTATION_SHOT_DIR){
        await send('Page.bringToFront');
        await read('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(1))))');
        const {data}=await send('Page.captureScreenshot');
        await writeFile(path.join(process.env.MODEL_ANNOTATION_SHOT_DIR,name+'.png'),Buffer.from(data,'base64'));
      }
    };
    return {...tab,click,write,color,drag,clip,key,set,shot};
  }
  const a=await reviewer(),b=await reviewer();
  assert.equal(await a.color(),0);
  const output="document.querySelector('.review-size').textContent";
  assert.match(await a.read(output),/X 2.*Y 2.*Z 0.2 模型单位/);
  await a.key('r');
  assert.equal(await a.read("document.querySelector('.review-scale').hidden"),true);
  await a.key('r');
  await a.click('[data-review-space]');
  await a.set('[data-review-source]','m');
  await a.set('[data-review-unit]','cm');
  assert.match(await a.read(output),/X 200.*Y 200.*Z 20 cm/);
  await a.set('[data-review-up]',3);
  assert.match(await a.read(output),/X 200.*Y 20.*Z 200 cm/);
  await a.set('[data-review-up]',2);
  await a.click('[data-review-space]');
  await a.click('[data-review-measure]');
  await a.drag(-70,0,-70,0);await a.drag(70,0,70,0);
  assert.match(await a.read(output),/两点距离 [1-9][\d.]* cm/);
  await a.shot('measure');
  await a.click('[data-review-measure]');
  await a.click('[data-review-mode=brush]');
  for(const [pen,width] of [['highlighter',42],['pencil',6],['marker',24]]){
    await a.set('[data-review-pen]',pen);
    assert.equal(await a.read("document.querySelector('.review-tools [type=range]').valueAsNumber"),width);
  }
  await a.drag(-a.clip.width/2+25,0,-a.clip.width/2+35,0);
  assert.match(await a.read("document.querySelector('.review-message').textContent"),/未选中模型表面/);
  await a.drag(-50,0,50,0);
  for(const modifier of [2,4]){
    await a.key('z',modifier);
    assert.equal(await a.read("document.querySelector('[data-review-undo]').disabled"),true);
    await a.drag(-50,0,50,0);
  }
  await a.read("document.querySelector('.review-form textarea').focus()");
  await a.key('z',2);
  assert.equal(await a.read("document.querySelector('[data-review-undo]').disabled"),false,'textarea retains native undo');
  await a.read("document.querySelector('.model-review canvas').focus()");
  await a.click('[data-review-mode=orbit]');
  const painted=await a.color();
  assert.ok(painted>1000,'笔刷投影 '+painted);
  await a.key('h');
  assert.equal(await a.color(),0,'hide without losing a draft');
  await a.key('h');
  assert.equal(await a.color(),painted);
  await a.drag(0,0,35,0);
  assert.ok(await a.color()>500,'转动后保持标记');
  await a.drag(0,0,a.clip.height/2,0);
  assert.equal(await a.color(),0,'被前面挡住的背面没有投影');
  await a.click('[data-review-mode=box]');
  await a.drag(-60,-40,60,40);
  await a.click('[data-review-mode=orbit]');
  assert.ok(await a.color()>painted+2000);
  await a.write('边缘倒角再大一点');
  await b.click('[data-review-mode=box]');await b.drag(0,10,60,70);await b.write('这里贴材质');
  await Promise.all([a,b].map(tab=>tab.click('.review-form [type=submit]')));
  for(const tab of [a,b]){
    await tab.wait("document.querySelectorAll('.review-note').length===2&&document.querySelector('.review-form').hidden");
    assert.ok(await tab.color()>500);
    await tab.wait("document.querySelector('[data-model-pending]').textContent==='2 条批注待处理'");
  }
  const notes=(await request('')).project.pages[0].blocks[0].modelNotes;
  assert.equal(notes.length,2);
  const brush=notes.find(n=>n.text==='边缘倒角再大一点');
  assert.equal(brush.strokes[0].pen,'marker');
  assert.deepEqual(brush.strokes.map(s=>s.tool),['brush','box']);
  const selected="document.querySelector('.review-list .is-current').dataset.noteId";
  await a.key('ArrowRight');
  assert.notEqual(await a.read(selected),brush.id);
  await a.key('ArrowLeft');
  assert.equal(await a.read(selected),brush.id);
  const sizeVisible="(()=>{const o=document.querySelector('.review-size'),r=o.getBoundingClientRect(),p=o.parentElement.getBoundingClientRect();return o.checkVisibility()&&r.width>0&&r.left>=p.left&&r.right<=p.right&&r.bottom<=p.bottom&&r.top>=p.top})()";
  assert.ok(await a.read(sizeVisible));
  await a.shot('review');
  await a.click('[data-review-space]');
  await a.set('[data-review-up]',3);
  await a.click('[data-review-mirror]');
  await a.click('[data-review-space]');
  await a.click('[data-note-id="'+brush.id+'"] .review-note');
  assert.ok(await a.color()>500,'legacy marks remain attached after up-axis and handedness change');
  await a.click('[data-note-action=resolve]');
  await b.wait("!!document.querySelector('.review-note .is-resolved')");
  // The preceding pixel check activated A. B's model is lazy-loaded via
  // IntersectionObserver, which Chrome can suspend during a background reload.
  await b.send('Page.bringToFront');
  await b.click('[data-review-close]');
  await b.wait("document.querySelector('[data-model-pending]').textContent==='1 条批注待处理'");
  await b.shot('banner');
  await b.read('window.wasReview=true');await b.reload();
  await b.wait("!window.wasReview&&!!document.querySelector('[data-model-review]')");
  assert.equal(await b.read("document.querySelector('[data-model-pending]').textContent"),'1 条批注待处理');
  assert.ok(await b.read("(()=>{const center=sel=>{const r=document.querySelector(sel).getBoundingClientRect();return r.left+r.width/2};return Math.abs(center('.model-toolbar')-center('[data-model-pending]'))<2})()"));
  await b.click('[data-model-review]');
  await b.wait("!!document.querySelector('.review-note .is-resolved')");
  await b.click('[data-note-id="'+brush.id+'"] .review-note');
  await b.click('[data-note-action=edit]');await b.write('已确认倒角');
  await b.click('.review-form [type=submit]');
  await a.wait("document.querySelector('.review-list').textContent.includes('已确认倒角')");
  await a.click('[data-note-action=delete]');await a.click('[data-note-action=confirm-delete]');
  await b.wait("document.querySelectorAll('.review-note').length===1");
  assert.equal((await request('')).project.pages[0].blocks[0].modelNotes[0].text,'这里贴材质');
  await a.click('.review-note');await a.click('[data-note-action=resolve]');
  await b.wait("document.querySelector('[data-model-pending]').hidden");
  await a.click('[data-review-new]');await a.drag(-30,0,30,0);await a.write('新坐标批注');
  await a.click('.review-form [type=submit]');
  await b.wait("document.querySelector('.review-list').textContent.includes('新坐标批注')");
  const calibrated=(await request('')).project.pages[0].blocks[0].modelNotes.at(-1);
  assert.deepEqual(calibrated.camera.axes,[-1,3,-2]);
  await b.click('[data-note-id="'+calibrated.id+'"] .review-note');
  assert.ok(await b.color()>150,'cross-basis mark appears on a different viewer');
  await b.click('[data-review-visible]');
  assert.equal(await b.color(),0);
  await b.send('Emulation.setDeviceMetricsOverride',{width:390,height:760,deviceScaleFactor:1,mobile:true});
  await b.wait(sizeVisible);
  assert.match(await b.read(output),/X 2.*Y 0.2.*Z 2 m/,'reopen with local calibration');
  await b.shot('mobile');
  await a.send('Page.bringToFront');
  await a.click('[data-review-mode=bubble]');
  await a.drag(0,0,0,0);
  await a.write('核对气泡处的尺寸');
  await a.wait("document.querySelector('.review-bubble:not([hidden]) span')?.textContent==='核对气泡处的尺寸'");
  await a.click('[data-review-visible]');
  await a.wait("document.querySelector('.review-bubble')?.hidden");
  await a.click('[data-review-visible]');
  await a.read(`(async()=>{
    const dt=new DataTransfer();
    for(const name of ['knowledge-overview.png','collaboration-flow.mp4']){
      const blob=await (await fetch('/assets/'+name)).blob();
      dt.items.add(new File([blob],name,{type:blob.type}));
    }
    const input=document.querySelector('[data-review-files]');
    input.files=dt.files;input.dispatchEvent(new Event('change'));
  })()`);
  await a.wait("document.querySelectorAll('.review-files button').length===2");
  await a.click('[data-review-link]');
  await a.read("document.querySelector('.review-link-row input').value='https://vimeo.com/12345#t=20s'");
  await a.click('.review-link-row button');
  await a.click('.review-form [type=submit]');
  await a.wait("document.querySelector('.review-form').hidden&&!!document.querySelector('.review-attachments')");
  const feedback=(await request('')).project.pages[0].blocks[0].modelNotes.at(-1);
  assert.equal(feedback.strokes[0].tool,'bubble');
  assert.deepEqual(feedback.attachments.map(f=>f.type),['image','video','video']);
  await b.click('[data-note-id="'+feedback.id+'"] .review-note');
  await b.send('Page.bringToFront');
  await b.wait("!!document.querySelector('.review-bubble:not([hidden])')");
  await b.wait("document.querySelector('.review-attachments img')?.naturalWidth>0");
  await b.wait("document.querySelector('.review-attachments video')?.readyState>=1");
  assert.match(await b.read("document.querySelector('.review-attachments [data-play-platform]').textContent"),/Vimeo/);
  await b.shot('bubble');
  const clip="document.querySelector('.review-attachments video')";
  await b.read(clip+'.muted=true;'+clip+'.play()');
  await b.wait(clip+'.currentTime>0.45');
  await b.read(clip+'.pause()');
  const resumeAt=await b.read(clip+'.currentTime');
  await b.click('[data-note-action=edit]');
  await b.click('.review-files button');
  await b.click('.review-form [type=submit]');
  await b.wait("document.querySelector('.review-form').hidden&&!document.querySelector('.review-attachments img')");
  await b.click('[data-review-close]');
  await b.reload();
  await b.click('[data-model-review]:not(:disabled)');
  await b.click('[data-note-id="'+feedback.id+'"] .review-note');
  await b.wait("document.querySelector('.review-attachments video')?.readyState>=1&&!!document.querySelector('.review-bubble:not([hidden])')");
  assert.equal(await b.read("document.querySelector('.review-attachments img')"),null);
  await b.wait(clip+'.readyState>=2&&Math.abs('+clip+'.currentTime-'+resumeAt+')<.15');
  assert.ok(await b.read("Array.from(document.querySelectorAll('.model-review,.review-viewport,.review-tools,.review-comments')).every(el=>el.scrollWidth<=el.clientWidth+1)"));
});

for(const [ext,bytes] of [['ma',Buffer.from(mayaASCII)],['mb',mayaBinary()]])test('Maya .'+ext+' uploads, downloads, paints and reopens',{skip:!executable,timeout:60000},async t=>{
  const {open,project,cdp,dataDir}=await fixture(t,()=>computerName('zhang','张晴'));
  const {read,wait,send,reload}=await open('/?project='+project.id);
  await wait("window.WenShu?.state().projectId&&!WenShu.state().projectOperationBusy");
  await read("WenShu.call('page.create',{title:'模型',id:'maya_page'},{expectedRevision:WenShu.state().revision})");
  await read("location.hash='#/page/maya_page'");
  const click=async sel=>{
    await wait('!!document.querySelector('+JSON.stringify(sel)+')');
    await read('document.querySelector('+JSON.stringify(sel)+').click()');
  };
  await click('[data-action=edit-page]');
  await click('[data-component-type=model]');
  await wait("!!document.querySelector('.media-placeholder [data-media-block]')");
  await read("if(!document.querySelector('#wiki-modal[open] #choose-media-file'))document.querySelector('.media-placeholder [data-media-block]').click()");
  await wait("!!document.querySelector('#wiki-modal[open] #choose-media-file')");
  await read(`{const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0))],'示例.${ext}'));
    const input=document.querySelector('#media-file');input.files=data.files;input.dispatchEvent(new Event('change'));}`);
  await wait("!!document.querySelector('.model-view .maya-detail')");
  assert.equal(await read("document.querySelector('.model-toolbar a[download]').download"),'示例.'+ext);
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dataDir});
  await click('.model-toolbar a[download]');
  let saved;
  for(let i=0;i<100&&!saved;i++){
    saved=await readFile(path.join(dataDir,'示例.'+ext)).catch(()=>null);
    if(!saved)await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.deepEqual(saved,bytes);
  await click('[data-model-review]:not(:disabled)');
  await click('[data-review-mode=brush]');
  const {x,y}=await read("(()=>{const {x,y,width,height}=document.querySelector('.model-review canvas').getBoundingClientRect();return {x:x+width/2,y:y+height/2}})()");
  for(const [type,dx] of [['mousePressed',-35],['mouseMoved',-10],['mouseReleased',0]]){
    await send('Input.dispatchMouseEvent',{type,x:x+dx,y:y+14,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  }
  await read("{const el=document.querySelector('.review-form textarea');el.value='这里加圆角';el.dispatchEvent(new Event('input'));}");
  await click('.review-form [type=submit]');
  await wait("!!document.querySelector('.review-note')");
  await wait('WenShu.state().revision>=4&&document.querySelector(".review-form").hidden');
  await click('[data-review-close]');
  await click('[data-component-type=model]');
  await wait("!!document.querySelector('.media-placeholder [data-media-block]')");
  await read("if(!document.querySelector('#wiki-modal[open] #choose-media-file'))document.querySelector('.media-placeholder [data-media-block]').click()");
  await click('#asset-grid [data-asset-id]');
  await wait("WenShu.state().revision>=6&&document.querySelectorAll('.model-view .maya-detail').length===2");
  assert.equal(await read("new Set(Array.from(document.querySelectorAll('.model-view'),v=>v.dataset.modelUrl)).size"),1);
  await read('window.beforeMayaReload=true');
  await reload();
  await wait("!window.beforeMayaReload&&!!document.querySelector('.model-view .maya-detail')");
  await click('[data-model-review]:not(:disabled)');
  await wait("!!document.querySelector('.review-note')?.textContent.includes('这里加圆角')");
});

test('task flow opens the original model for bubble feedback and keeps the linked task after reload',{skip:!executable,timeout:60000},async t=>{
  const {open,base,token,project}=await fixture(t,()=>computerName('chen','陈明'));
  const endpoint=base+'/api/v1/projects/'+project.id;
  const request=async(path,data,mime='application/json')=>{
    const response=await fetch(endpoint+path,{method:data?'POST':'GET',body:mime==='application/json'?JSON.stringify(data):data,
      headers:{Authorization:'Bearer '+token,'Content-Type':mime}});
    const result=await response.json();
    assert.ok(response.ok,JSON.stringify(result));
    return result;
  };
  const {asset}=await request('/assets?name=part.obj','v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nf 1 2 3 4\n','model/obj');
  const create=(expectedRevision,action,args)=>request('/actions',{requestId:'flow_'+expectedRevision,expectedRevision,action,args});
  await create(0,'page.create',{title:'模型评审',id:'review',blocks:[{type:'model',id:'part',assetId:asset.id,url:asset.url,alt:'样件.obj'}]});
  const smartTable={version:1,activeTableId:'tasks',tables:[{id:'tasks',title:'产线',fields:[{id:'name',title:'工序',type:'text'}],
    records:[{id:'a',values:{name:'建模'}},{id:'b',values:{name:'验收'}}],
    views:[{id:'flow',title:'流程图',type:'flow',options:{}},{id:'grid',title:'表格',type:'grid',options:{}}]}]};
  await create(1,'resource.create',{id:'pipeline',type:'smartTable',name:'生产',smartTable});
  await create(2,'page.create',{title:'生产',id:'tasks_page',kind:'smartTable',resourceId:'pipeline'});
  const {read,send,wait,reload}=await open('/?project='+project.id+'#/page/tasks_page');
  await send('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
  const click=async selector=>{
    await wait('!!document.querySelector('+JSON.stringify(selector)+')');
    await read('document.querySelector('+JSON.stringify(selector)+').click()');
  };
  await click('[data-task=a] [data-flow-out]');
  await click('[data-task=b] [data-flow-in]');
  await wait("WenShu.state().revision>=4 && !!document.querySelector('[data-from=a][data-to=b]')");
  await click('[data-task=a] [data-flow-components]');
  await read("(()=>{const field=document.querySelector('.sd-flow-dialog select');field.value=[...field.options].find(o=>o.textContent.includes('样件')).value;field.form.requestSubmit()})()");
  await wait('WenShu.state().revision>=5');
  await click('.sd-flow-preview [data-model-review]:not(:disabled)');
  await click('[data-review-mode=bubble]');
  const point=await read("(()=>{const rect=document.querySelector('.model-review canvas').getBoundingClientRect();return {x:rect.x+rect.width/2,y:rect.y+rect.height/2}})()");
  for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1,...point});
  await read("(()=>{const field=document.querySelector('.review-form textarea');field.value='复核边缘';field.dispatchEvent(new Event('input'));field.form.requestSubmit()})()");
  await wait('WenShu.state().revision>=6');
  const saved=(await request('')).project;
  assert.equal(saved.pages.find(p=>p.id==='review').blocks[0].modelNotes[0].text,'复核边缘');
  await reload();
  await wait("!!document.querySelector('[data-from=a][data-to=b]')");
  await click('[data-task=a] [data-flow-components]');
  await wait("document.querySelector('.sd-flow-preview [data-model-pending]')?.textContent.includes('1 条')");
});

test('review lighting separates the faces of an untextured OBJ without WebGL errors',{skip:!executable,timeout:45000},async t=>{
  const {open,base,token,project}=await fixture(t,()=>computerName('chen','陈明'));
  const endpoint=base+'/api/v1/projects/'+project.id;
  const upload=async(path,body,mime)=>{
    const response=await fetch(endpoint+path,{method:'POST',body,headers:{Authorization:'Bearer '+token,'Content-Type':mime}});
    const result=await response.json();
    assert.ok(response.ok,JSON.stringify(result));
    return result;
  };
  const cube=['v -1 -1 1','v 1 -1 1','v 1 1 1','v -1 1 1','v -1 -1 -1','v 1 -1 -1','v 1 1 -1','v -1 1 -1',
    's off','f 1 2 3 4','f 2 6 7 3','f 3 7 8 4','f 5 1 4 8','f 8 7 6 5','f 1 5 6 2',''].join('\n');
  const {asset}=await upload('/assets?name=cube.obj',cube,'model/obj');
  await upload('/actions',JSON.stringify({requestId:'cube_review',expectedRevision:0,action:'page.create',
    args:{title:'光照',id:'lighting',blocks:[{type:'model',id:'cube',assetId:asset.id,url:asset.url,alt:'方块.obj'}]}}),'application/json');
  const {wait,read,send}=await open('/?project='+project.id+'#/page/lighting');
  await send('Emulation.setDeviceMetricsOverride',{width:1210,height:820,deviceScaleFactor:1,mobile:false});
  await wait('!!document.querySelector("[data-model-review]:not(:disabled)")');
  await read('document.querySelector("[data-model-review]").click()');
  await wait('!!document.querySelector(".model-review[open] canvas")');
  await read('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
  const clip=await read("document.querySelector('.model-review canvas').getBoundingClientRect().toJSON()");
  assert.equal(await read("document.querySelector('.model-review canvas').getContext('webgl2').getError()"),0);
  const {data}=await send('Page.captureScreenshot',{clip:{x:clip.x,y:clip.y,width:clip.width,height:clip.height,scale:1}});
  if(process.env.MODEL_ANNOTATION_SHOT_DIR)await writeFile(path.join(process.env.MODEL_ANNOTATION_SHOT_DIR,'cube.png'),Buffer.from(data,'base64'));
  const shades=await read(`(async()=>{
    const img=new Image();img.src='data:image/png;base64,${data}';await img.decode();
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    const bins=new Uint32Array(256);
    for(let i=0;i<pixels.length;i+=4) bins[pixels[i+1]]++;
    return Array.from(bins.keys()).filter(i=>i>40&&i<244&&bins[i]>1800);
  })()`);
  assert.ok(shades.at(-1)-shades[0]>10,'visible faces need distinct brightness: '+shades);
});

test('task flow at views[6] adds a dependency, drags, persists and auto-arranges on a shared smart page', {skip:!executable,timeout:60000},async t=>{
  const {open,base,token,project}=await fixture(t,()=>computerName('chen','陈明'));
  const endpoint=base+'/api/v1/projects/'+project.id;
  async function request(data){
    const response=await fetch(endpoint+(data?'/actions':''),{method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}});
    const body=await response.json();
    assert.ok(response.ok,JSON.stringify(body));
    return body;
  }
  const smartTable={version:1,activeTableId:'tasks',tables:[{id:'tasks',title:'产线',fields:[{id:'name',title:'工序',type:'text'}],
    records:[{id:'a',values:{name:'建模'}},{id:'b',values:{name:'验收'}}],
    views:['grid','kanban','calendar','gantt','gallery','form'].map(type=>({id:type,title:type,type,options:{}}))}]};
  await request({requestId:'create_pipeline',expectedRevision:0,action:'resource.create',args:{id:'pipeline',type:'smartTable',name:'生产',smartTable}});
  await request({requestId:'create_page',expectedRevision:1,action:'page.create',args:{title:'生产',id:'tasks_page',kind:'smartTable',resourceId:'pipeline'}});
  const table=async()=>(await request()).project.resources.find(item=>item.id==='pipeline').smartTable.tables[0];
  const {read,send,wait,reload}=await open('/?project='+project.id+'#/page/tasks_page');
  await send('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
  const click=async selector=>{
    await wait('!!document.querySelector('+JSON.stringify(selector)+')');
    await read('document.querySelector('+JSON.stringify(selector)+').click()');
  };
  await click('[data-action=view-add]');
  await wait("!!document.querySelector('[data-panel-form] [name=type]')");
  await read("(()=>{const form=document.querySelector('[data-panel-form]');form.elements.type.value='flow';form.requestSubmit()})()");
  await wait("WenShu.state().revision>=3 && !!document.querySelector('[data-flow-arrange]')");
  const saved=(await table()).views[6];
  assert.equal(saved.type,'flow');
  await click('[data-task=a] [data-flow-out]');
  await click('[data-task=b] [data-flow-in]');
  await wait("WenShu.state().revision>=4 && !!document.querySelector('[data-from=a][data-to=b]')");
  const first=await read("(()=>{const r=document.querySelector('[data-task=b] [data-flow-move]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  for(const type of ['mousePressed','mouseMoved','mouseReleased'])
    await send('Input.dispatchMouseEvent',{type,x:first.x,y:first.y+(type==='mousePressed'?0:88),button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  await wait('WenShu.state().revision>=5');
  const manual=await table();
  assert.deepEqual(manual.views[6].options.flowPositions,[{recordId:'b',x:312,y:88}]);
  await reload();
  await click('[data-select-view="'+saved.id+'"]');
  await wait("!!document.querySelector('[data-from=a][data-to=b]')");
  assert.equal(await read("document.querySelector('[data-task=b]').offsetTop-document.querySelector('[data-task=a]').offsetTop"),88);
  await click('[data-flow-arrange]');
  await wait("WenShu.state().revision>=6 && document.querySelector('[data-task=b]').offsetTop===document.querySelector('[data-task=a]').offsetTop");
  const arranged=await table();
  assert.equal(arranged.views[6].options.flowPositions,undefined);
  assert.deepEqual(arranged.records,manual.records);
  assert.deepEqual(arranged.records[1].values[manual.views[6].options.flowFieldId],['a']);
});
