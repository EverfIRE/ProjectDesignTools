import test from 'node:test';
import {useTestNickname} from './helpers/test-nickname.js';
import {localDemoRoute} from './helpers/local-demo.js';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {networkInterfaces,tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {GPU_BASIC_EXAMPLES} from '../public/webgl-examples.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function browser(t,{host='127.0.0.1',tls,local=false}={}){
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-iteration-')),app=await createApp({dataDir,host,tls}),child=await launchChromium({executable,selfHost:host,tlsPin:app.tlsPin,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'}),cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 t.after(async()=>{try{cdp.close();await child.dispose();}finally{try{await app.close();}finally{await rm(dataDir,{recursive:true,force:true});}}});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true}),send=(method,params={})=>cdp.send(method,params,sessionId),errors=[];
 cdp.on('Runtime.exceptionThrown',(event,id)=>{if(id===sessionId)errors.push(event.exceptionDetails);});await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>15000)return reject(new Error('Timed out: '+${JSON.stringify(condition)}));setTimeout(poll,30);}poll();})`);
 const load=async route=>{
  const url=`${app.protocol}://${host}:${app.port}${route}`;
  const loaded=Promise.withResolvers();
  const off=cdp.on('Page.loadEventFired',(_,id)=>{if(id===sessionId)loaded.resolve();});
  try{
   if(await evaluate('location.href')===url)await send('Page.reload');
   else await send('Page.navigate',{url});
   await loaded.promise;
  }finally{off();}
  await wait('window.WenShu?.state().projectId && !WenShu.state().projectOperationBusy');
 };
 const call=(action,args={},options={})=>evaluate(`WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`),state=()=>evaluate('WenShu.state()');
 const write=async(action,args)=>call(action,args,{expectedRevision:(await state()).revision});
 const shot=async name=>{const dir=process.env.WENSHU_ITERATION_SCREENSHOT_DIR;if(!dir)return;await mkdir(dir,{recursive:true});await evaluate('document.fonts.ready');const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path.join(dir,name+'.png'),Buffer.from(r.data,'base64'));};
 const runtime=async expression=>{
  const {targetInfos}=await cdp.send('Target.getTargets');
  const target=targetInfos.find(item=>item.type==='iframe'&&item.url.endsWith('/webgl-runtime.html'));
  assert.ok(target,'runtime iframe available');
  const {sessionId:childId}=await cdp.send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
  try{
   const result=await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},childId);
   if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));
   return result.result.value;
  }finally{await cdp.send('Target.detachFromTarget',{sessionId:childId});}
 };
 await useTestNickname(send);
 await load(local?await localDemoRoute(send,evaluate,app):'/');return {app,send,evaluate,wait,load,call,write,state,errors,shot,runtime};
}

test('workspace sidebar retains dimensions and actions between project and graph pages',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);const measure=()=>b.evaluate(`(()=>{const side=document.querySelector('#sidebar,#workspace-sidebar'),parent=side.querySelector('[data-open-page=guide]'),child=side.querySelector('[data-open-page=quickstart]');return {width:side.getBoundingClientRect().width,home:side.querySelector('[data-action=home]').getBoundingClientRect().top,indented:child.getBoundingClientRect().left>parent.getBoundingClientRect().left+10};})()`);
 const openGraph=async()=>{await b.evaluate('document.querySelector("#resource-library-button").click()');await b.wait('document.querySelector("#resource-library-dialog").open');await b.evaluate('document.querySelector("[data-resource-category=graph]").click();document.querySelector(\'[data-resource-open="doc:dependencies"]\').click()');await b.wait('window.WenShu?.state().surface==="graph"');};
 const before=await measure();assert.equal(before.indented,true);await b.shot('workspace-home');
 await openGraph();const after=await measure();assert.deepEqual(after,before);
 const text=await b.evaluate('document.querySelector("#workspace-sidebar").textContent');for(const label of ['项目首页','搜索资料','我的收藏','最近阅读','项目页面'])assert.ok(text.includes(label));assert.doesNotMatch(text,/图表工作台|下载项目/);await b.shot('workspace-graph');
 assert.equal(await b.evaluate('document.querySelectorAll("#workspace-sidebar [data-action=plots],#workspace-sidebar [data-action=webgl]").length'),0);
 await b.evaluate('document.querySelector("#graph-page-list [data-open-page=formula_lab]").click()');await b.wait('window.WenShu?.state().surface==="wiki" && WenShu.state().pageId==="formula_lab"');assert.match(await b.evaluate('document.querySelector("h1").textContent'),/公式实验/);
 await openGraph();await b.evaluate('document.querySelector("#resource-library-button").click()');await b.wait('document.querySelector("#resource-library-dialog").open');
 for(const kind of ['graph','plot','webgl','spreadsheet','smartTable'])assert.equal(await b.evaluate(`!!document.querySelector('[data-resource-category=${kind}]')`),true,`${kind} remains available in the resource library`);
 await b.evaluate('document.querySelector("[data-resource-action=import]").click()');await b.wait('window.WenShu?.state().surface==="wiki" && location.search.includes("action=import")');assert.equal(await b.evaluate('document.querySelector("#import-file").type'),'file');assert.deepEqual(b.errors,[]);
 assert.deepEqual(b.errors,[]);
});

test('WebGL case creates, edits, autoplays, accepts input, isolates project data and survives reload',{skip:!executable,timeout:90000},async t=>{
 const b=await browser(t,{local:true});await b.evaluate('document.querySelector("#resource-library-button").click()');await b.wait('document.querySelector("#resource-library-dialog").open');await b.evaluate('document.querySelector(".resource-library__create summary").click();document.querySelector("[data-resource-create=webgl]").click()');await b.wait('document.querySelector("#new-resource-form")');await b.evaluate('document.querySelector("#new-resource-form [type=submit]").click()');await b.wait('document.querySelector("[data-webgl-block]") && WenShu.state().status==="local"');
 const projectId=(await b.state()).projectId,resource=(await b.call('project.get')).resources.find(item=>item.type==='webgl'),route=await b.evaluate('location.hash');assert.ok(resource);assert.match(route,/#\/resource\/resource%3A/);
 // A saved case now starts when visible. Stop it before exercising manual run.
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中")');
 await b.evaluate('document.querySelector("[data-webgl-action=stop]").click()');
 assert.equal(await b.evaluate('document.querySelector(".webgl-stage iframe")'),null);
 await b.evaluate('document.querySelector("[data-webgl-action=run]").click()');await b.wait('document.querySelector(".webgl-status").textContent.startsWith("运行中")');assert.equal(await b.evaluate('document.querySelector(".webgl-stage iframe").getAttribute("sandbox")'),'allow-scripts allow-pointer-lock');await b.shot('webgl-case');
 await b.evaluate('document.querySelector("[data-webgl-action=stop]").click()');assert.equal(await b.evaluate('document.querySelector(".webgl-stage iframe")'),null);
 const source=`let isolated=false;try{parent.document.body}catch{isolated=true}let storage=false;try{localStorage.getItem('x')}catch{storage=true}fetch('/api/workspace').then(()=>parent.postMessage({test:'isolation',isolated,storage,networkBlocked:false},'*')).catch(()=>parent.postMessage({test:'isolation',isolated,storage,networkBlocked:true},'*'));canvas.addEventListener('pointerdown',()=>parent.postMessage({test:'pointer'},'*'));addEventListener('keydown',e=>parent.postMessage({test:'key',key:e.key},'*'));const gl=canvas.getContext('webgl');if(!gl)throw new Error('No WebGL');gl.clearColor(.2,.3,.4,1);gl.clear(gl.COLOR_BUFFER_BIT);`;
 await b.evaluate('document.querySelector("[data-open-resource-editor]").click()');await b.wait('document.querySelector(".webgl-editor")');
 await b.evaluate(`(()=>{const source=document.querySelector('[data-webgl-source]');source.value=${JSON.stringify(source)};source.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-webgl-save]').click();})()`);await b.wait('document.querySelector("[data-webgl-save-state]").textContent==="已保存"');await b.evaluate('document.querySelector("[data-webgl-close]").click()');
 await b.load('/?local='+projectId+route);assert.equal((await b.call('project.get')).resources.find(item=>item.id===resource.id).content,source);await b.wait('document.querySelector(".webgl-stage iframe")');
 await b.evaluate(`window.webglTestMessages=[];addEventListener('message',event=>{if(event.data?.test && event.source===document.querySelector('.webgl-stage iframe')?.contentWindow)webglTestMessages.push(event.data)});document.querySelector('[data-webgl-action=run]').click()`);
 await b.wait('webglTestMessages.some(m=>m.test==="isolation")');assert.deepEqual(await b.evaluate('webglTestMessages.find(m=>m.test==="isolation")'),{test:'isolation',isolated:true,storage:true,networkBlocked:true});
 await b.wait('document.querySelector(".webgl-status").textContent.startsWith("运行中")');await b.evaluate('document.querySelector(".webgl-stage iframe").scrollIntoView({block:"center"})');await b.send('Page.bringToFront');
 const box=await b.evaluate('(()=>{const r=document.querySelector(".webgl-stage iframe").getBoundingClientRect();return {x:r.x+100,y:r.y+100}})()');assert.equal(await b.evaluate(`document.elementFromPoint(${box.x},${box.y})===document.querySelector('.webgl-stage iframe')`),true,'the actual runtime frame receives the pointer');await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',...box});await b.send('Input.dispatchMouseEvent',{type:'mousePressed',...box,button:'left',clickCount:1});await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',...box,button:'left',clickCount:1});await b.wait('webglTestMessages.some(m=>m.test==="pointer")');await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW',windowsVirtualKeyCode:87});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW',windowsVirtualKeyCode:87});await b.wait('webglTestMessages.some(m=>m.test==="key"&&m.key==="w")');
 await b.evaluate('document.querySelector("[data-action=home]").click()');await b.wait('!document.querySelector(".webgl-stage iframe")');assert.deepEqual(b.errors,[]);
});

test('WebGL HTML execution and errors stay in the sandbox; runtime is sandboxed even as top-level document',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);const response=await fetch(`http://127.0.0.1:${b.app.port}/webgl-runtime.html`);assert.match(response.headers.get('content-security-policy'),/sandbox allow-scripts allow-pointer-lock/);assert.match(response.headers.get('content-security-policy'),/connect-src 'none'/);
 await b.write('page.create',{id:'html_case',title:'HTML',blocks:[{id:'html_code',type:'webgl',language:'html',content:'<html><body><canvas></canvas><script>throw new Error("HTML-error-check")</script></body></html>'}]});await b.call('ui.navigate',{route:'page',pageId:'html_case'});await b.evaluate('document.querySelector("[data-webgl-action=run]").click()');await b.wait('document.querySelector(".webgl-status").textContent.includes("HTML-error-check")');
 for(const [id,content] of [['async_reject',"Promise.reject(new Error('ASYNC-JS'))"],['async_timer',"setTimeout(()=>{throw new Error('TIMER-JS')},10)"]]){
  await b.write('page.create',{id,title:id,blocks:[{id:'code',type:'webgl',language:'javascript',content}]});await b.call('ui.navigate',{route:'page',pageId:id});await b.evaluate('document.querySelector("[data-webgl-action=run]").click()');await b.wait(`document.querySelector('.webgl-status').textContent.includes(${JSON.stringify(id==='async_reject'?'ASYNC-JS':'TIMER-JS')})`);
 }
});

test('WebGL editor preserves failed drafts, distinguishes read-only access, and closes unchanged legacy blocks',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 await b.evaluate(`(async()=>{const {openWebGLEditor}=await import('/webgl-editor.js');window.webglEditor=openWebGLEditor({webgl:{content:'',language:'',caption:''},onSave:async()=>{throw new Error('revision changed')}});})()`);
 await b.evaluate('document.querySelector("[data-webgl-close]").click()');assert.equal(await b.evaluate('!!document.querySelector(".webgl-editor")'),false,'an unchanged legacy language must not trigger an unsaved prompt');
 await b.evaluate(`(async()=>{const {openWebGLEditor}=await import('/webgl-editor.js');openWebGLEditor({webgl:{content:'original',language:'javascript',caption:''},onSave:async()=>{throw new Error('revision changed')}});const input=document.querySelector('[data-webgl-source]');input.value='draft';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-webgl-save]').click();})()`);
 await b.wait('document.querySelector("[data-webgl-save-state]").textContent.includes("revision changed")');assert.deepEqual(await b.evaluate('({value:document.querySelector("[data-webgl-source]").value,disabled:document.querySelector("[data-webgl-source]").disabled})'),{value:'draft',disabled:false});
 // Reload abandons only this isolated fixture's draft, then inspect the read-only editor.
 await b.load('/');await b.evaluate(`(async()=>{const {openWebGLEditor}=await import('/webgl-editor.js');openWebGLEditor({editable:false,webgl:{content:'read-only',language:'javascript',caption:''}});})()`);
 assert.deepEqual(await b.evaluate('({readOnly:document.querySelector("[data-webgl-source]").readOnly,save:!!document.querySelector("[data-webgl-save]"),example:!!document.querySelector("[data-webgl-example]")})'),{readOnly:true,save:false,example:false});
});

async function sampleGpuPixel(b){
 await b.evaluate('document.querySelector(".webgl-stage iframe").scrollIntoView({block:"center"})');
 const clip=await b.evaluate("(()=>{const r=document.querySelector('.webgl-stage iframe').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:2,height:2,scale:1};})()");
 const {data}=await b.send('Page.captureScreenshot',{format:'png',clip,fromSurface:true});
 return b.evaluate('(async()=>{const image=new Image();image.src='+JSON.stringify('data:image/png;base64,'+data)+';await image.decode();const ctx=document.createElement("canvas").getContext("2d");ctx.drawImage(image,0,0);return [...ctx.getImageData(0,0,1,1).data];})()');
}

test('ShaderToy feedback passes autoplay and render the previous output',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const content=JSON.stringify({Shader:{renderpass:[
  {type:'common',code:'vec3 scaleColor(vec3 c){return c*.5;}'},
  {type:'buffer',name:'Buffer A',outputs:[{id:32}],inputs:[{ctype:'buffer',id:32,channel:0}],code:'void mainImage(out vec4 c,in vec2 p){c=vec4(iFrame<1?vec3(.6,.2,.1):scaleColor(texelFetch(iChannel0,ivec2(p),0).rgb)+vec3(.3,.1,.05),1.);}'},
  {type:'image',inputs:[{ctype:'buffer',id:32,channel:0}],code:'void mainImage(out vec4 c,in vec2 p){c=texelFetch(iChannel0,ivec2(p),0);}'},
 ]}});
 await b.write('page.create',{id:'shader_test',title:'Pass',blocks:[{id:'shader_case',type:'webgl',language:'shadertoy',content}]});
 await b.call('ui.navigate',{route:'page',pageId:'shader_test'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-status")?.dataset.error==="true"');
 assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
 const pixel=await sampleGpuPixel(b);
 assert.ok(pixel[0]>140&&pixel[0]<166&&pixel[1]>42&&pixel[1]<61,pixel.join(','));
});

test('WebGPU over HTTPS routes an intermediate WGSL render pass to the canvas',{skip:!executable,timeout:60000},async t=>{
 const lanHost=Object.values(networkInterfaces()).flat().find(entry=>entry.family==='IPv4'&&!entry.internal)?.address;
 const b=await browser(t,{host:lanHost,tls:{}});
 assert.equal(await b.evaluate('location.protocol === "https:" && isSecureContext && !!navigator.gpu'),true);
 const content=JSON.stringify({passes:[
  {name:'Record',scale:.5,source:'@fragment fn main()->@location(0) vec4f {return vec4f(.2,.6,.3,1.);}'},
  {name:'Image',channels:['Record'],source:'@fragment fn main(@builtin(position) p:vec4f)->@location(0) vec4f {return textureSample(channel0,sampler0,p.xy/wenshu.resolution.xy);}'},
 ]});
 await b.write('page.create',{id:'wgsl_test',title:'WGSL',blocks:[{id:'wgsl_case',type:'webgl',language:'wgsl',content}]});
 await b.call('ui.navigate',{route:'page',pageId:'wgsl_test'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-status")?.dataset.error==="true"');
 assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
 const pixel=await sampleGpuPixel(b);
 assert.ok(pixel[0]>42&&pixel[0]<60&&pixel[1]>143&&pixel[1]<163,pixel.join(','));
});

test('C++ frame data reaches a WGSL compute pass and its UAV reaches the displayed pixels',{skip:!executable,timeout:90000},async t=>{
 const b=await browser(t);
 const example=JSON.parse(GPU_BASIC_EXAMPLES.cpp);
 // Freeze tint without changing either shader pass so the pixel proves each binding carried data.
 example.cpp=`extern "C" float wenshu_uniform(int index, float, int) {
  const float values[] = {0.5f, 0.6f, 0.75f, 1.0f};
  return values[index];
 }`;
 await b.write('page.create',{id:'cpp_bindings',title:'GPU bindings',blocks:[{id:'cpp_case',type:'webgl',language:'cpp',content:JSON.stringify(example)}]});
 await b.call('ui.navigate',{route:'page',pageId:'cpp_bindings'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-status")?.dataset.error==="true"');
 assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,350))');
 const pixel=await sampleGpuPixel(b);
 const expected=[0.18*0.5*255,0.68*0.6*255,1.0*0.75*255];
 assert.ok(expected.every((value,index)=>Math.abs(pixel[index]-value)<8),pixel.join(','));
 assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
 await b.evaluate(`(async()=>{
  document.querySelector('[data-webgl-action=stop]').click();
  const {openWebGLEditor}=await import('/webgl-editor.js');
  openWebGLEditor({webgl:{language:'cpp'}});
  document.querySelector('[data-webgl-example]').click();
  [...document.querySelectorAll('[data-webgl-source-tab]')].find(tab=>tab.textContent==='Tint').click();
 })()`);
 assert.equal(await b.evaluate('document.querySelector(\'[data-pass-field="kind"]\')?.value'),'compute');
 await b.wait('document.querySelector(".webgl-editor .webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-editor .webgl-status")?.dataset.error==="true"');
 assert.match(await b.evaluate('document.querySelector(".webgl-editor .webgl-status").textContent'),/^运行中/);
});

test('slow visible cases stop automatically and keep the manual run option',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const content='function step(){const end=performance.now()+72;while(performance.now()<end){};requestAnimationFrame(step);}requestAnimationFrame(step);';
 await b.write('page.create',{id:'slow_test',title:'Slow',blocks:[{id:'slow_case',type:'webgl',language:'javascript',content}]});
 await b.call('ui.navigate',{route:'page',pageId:'slow_test'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("帧率约")');
 assert.equal(await b.evaluate('document.querySelector(".webgl-stage iframe")'),null);
 await b.call('ui.navigate',{route:'home'});await b.call('ui.navigate',{route:'page',pageId:'slow_test'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.includes("此前运行帧率过低")');
 await b.evaluate('document.querySelector("[data-webgl-action=run]").click()');
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中")');
 await b.evaluate('document.querySelector("[data-webgl-action=stop]").click()');
});

test('HLSL and C++ plus GLSL or HLSL compile to renderable browser artifacts',{skip:!executable,timeout:90000},async t=>{
 const b=await browser(t);
 const cpp='#include <cmath>\nextern "C" float wenshu_uniform(int i,float time,int frame){return i==0?.25f+.02f*std::sin(time):0.f;}';
 const cases=[
  ['hlsl','float4 main(float4 p:SV_Position):SV_Target{return float4(.25,.5,.75,1.);}',false],
  ['cpp',JSON.stringify({cpp,shaderLanguage:'glsl',passes:[{name:'Image',source:'uniform vec4 iCpp;out vec4 color;void main(){color=vec4(iCpp.x,.5,.75,1.);}'}]}),true],
  ['cpp',JSON.stringify({cpp,shaderLanguage:'hlsl',passes:[{name:'Image',source:'float4 main(float4 p:SV_Position):SV_Target{return float4(wenshu.cpp.x,.5,.75,1.);}'}]}),true],
 ];
 for(const [i,[language,content,waitCpp]] of cases.entries()){
  const id='native_shader_'+i;
  await b.write('page.create',{id,title:id,blocks:[{id:'gpu_example',type:'webgl',language,content}]});
  await b.call('ui.navigate',{route:'page',pageId:id});
  await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-status")?.dataset.error==="true"');
  assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
  if(waitCpp)await b.evaluate('new Promise(resolve=>setTimeout(resolve,400))');
  const pixel=await sampleGpuPixel(b);
  assert.ok(pixel[0]>52&&pixel[0]<72&&pixel[1]>116&&pixel[1]<140&&pixel[2]>180&&pixel[2]<201,pixel.join(','));
 }
});

test('ShaderToy cube and volume inputs route correctly with a Sound pass present',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const volume=Buffer.alloc(21);
 volume.write('BIN');for(let pos=4;pos<20;pos+=4)volume.writeUInt32LE(1,pos);volume[20]=128;
 const content=JSON.stringify({Shader:{renderpass:[
  {type:'cubemap',name:'Cubemap A',outputs:[{id:77}],code:'void mainCubemap(out vec4 c,in vec2 p,in vec3 o,in vec3 d){c=vec4(.5+.3*d.x,0.,0.,1.);}'},
  {type:'sound',code:'vec2 mainSound(int sampleIndex,float t){return vec2(.05*sin(t*2300.));}'},
  {type:'image',inputs:[{ctype:'cubemap',id:77,channel:0},{ctype:'volume',channel:1,src:'data:application/octet-stream;base64,'+volume.toString('base64')}],code:'void mainImage(out vec4 c,in vec2 p){c=vec4(texture(iChannel0,vec3(1.,0.,0.)).r,texture(iChannel1,vec3(.5)).r,.25,1.);}'},
 ]}});
 await b.write('page.create',{id:'shader_media',title:'Media',blocks:[{id:'shader_media_block',type:'webgl',language:'shadertoy',content}]});
 await b.call('ui.navigate',{route:'page',pageId:'shader_media'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-status")?.dataset.error==="true"');
 assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
 const pixel=await sampleGpuPixel(b);
 assert.ok(pixel[0]>190&&pixel[0]<218&&pixel[1]>118&&pixel[1]<140&&pixel[2]>53&&pixel[2]<76,pixel.join(','));
});

test('ShaderToy webcam is opt-in and clears its frame when capture is stopped',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const content=JSON.stringify({Shader:{renderpass:[{type:'image',inputs:[{ctype:'webcam',channel:0}],code:'void mainImage(out vec4 c,in vec2 p){c=texture(iChannel0,p/iResolution.xy);}'}]}});
 await b.evaluate(`(()=>{
  window.captureRequests=0;
  let stream;
  navigator.mediaDevices.getUserMedia=async()=>{
   captureRequests++;
   const c=document.createElement('canvas');c.width=64;c.height=64;
   stream=c.captureStream(15);const ctx=c.getContext('2d');
   ctx.fillStyle='#e04030';ctx.fillRect(0,0,64,64);
   window.captureFixture=stream;
   return stream;
  };
 })()`);
 await b.write('page.create',{id:'shader_capture',title:'Capture',blocks:[{id:'shader_capture_block',type:'webgl',language:'shadertoy',content}]});
 await b.call('ui.navigate',{route:'page',pageId:'shader_capture'});
 await b.wait('document.querySelector("[data-webgl-action=capture]")?.hidden===false');
 assert.equal(await b.evaluate('captureRequests'),0);
 await b.evaluate('document.querySelector("[data-webgl-action=capture]").click()');
 await b.wait('document.querySelector("[data-webgl-action=capture]")?.textContent==="停止采集"');
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,250))');
 assert.ok((await sampleGpuPixel(b))[0]>=200);
 await b.evaluate('document.querySelector("[data-webgl-action=capture]").click()');
 await b.wait('captureFixture.getTracks()[0].readyState==="ended"');
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,150))');
 assert.ok((await sampleGpuPixel(b))[0]<10);
});

test('ShaderToy video, static texture, and music channels update real pixels',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const sources=await b.evaluate(`(async()=>{
  const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#00b000';ctx.fillRect(0,0,32,32);
  const png=canvas.toDataURL();ctx.fillStyle='#800000';ctx.fillRect(0,0,32,32);document.body.append(canvas);
  const stream=canvas.captureStream(0),[track]=stream.getVideoTracks();
  const records=[],recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
  recorder.ondataavailable=e=>records.push(e.data);
  const complete=new Promise(resolve=>recorder.onstop=resolve);
  await new Promise(resolve=>{recorder.onstart=resolve;recorder.start();track.requestFrame();ctx.fillRect(0,0,32,32);});
  for(let i=0;i<4;i++){ctx.fillStyle='#800000';track.requestFrame();ctx.fillRect(0,0,32,32);await new Promise(resolve=>setTimeout(resolve,75));}
  recorder.stop();await complete;stream.getTracks().forEach(track=>track.stop());canvas.remove();
  const video=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(new Blob(records,{type:'video/webm'}));});
  const player=document.createElement('video');player.muted=true;player.src=URL.createObjectURL(new Blob(records,{type:'video/webm'}));
  await new Promise((resolve,reject)=>{player.onloadeddata=resolve;player.onerror=()=>reject(Error('fixture: '+records.map(r=>r.size)+' '+player.error?.message));});
  return {png,video};
 })()`);
 const size=4800,sampleRate=48000,duration=Buffer.alloc(44+size*2);
 duration.write('RIFF');duration.writeUInt32LE(duration.length-8,4);duration.write('WAVEfmt ',8);
 duration.writeUInt32LE(16,16);duration.writeUInt16LE(1,20);duration.writeUInt16LE(1,22);duration.writeUInt32LE(sampleRate,24);
 duration.writeUInt32LE(sampleRate*2,28);duration.writeUInt16LE(2,32);duration.writeUInt16LE(16,34);duration.write('data',36);duration.writeUInt32LE(size*2,40);
 for(let i=0;i<size;i++)duration.writeInt16LE(Math.round(23000*Math.sin(i*Math.PI*2*400/sampleRate)),44+2*i);
 const content=JSON.stringify({Shader:{renderpass:[{type:'image',inputs:[
  {ctype:'video',channel:0,src:sources.video},{ctype:'texture',channel:1,src:sources.png},
  {ctype:'music',channel:2,src:'data:audio/wav;base64,'+duration.toString('base64')},
 ],code:'void mainImage(out vec4 c,in vec2 p){vec2 uv=p/iResolution.xy;float energy=0.;for(int i=0;i<128;i++) energy=max(energy,abs(texelFetch(iChannel2,ivec2(i,1),0).r-.5));c=vec4(texture(iChannel0,uv).r,texture(iChannel1,uv).g,energy,1.);}'}]}});
 await b.write('page.create',{id:'shader_playback',title:'Media',blocks:[{id:'shader_playback_block',type:'webgl',language:'shadertoy',content}]});
 await b.call('ui.navigate',{route:'page',pageId:'shader_playback'});
 await b.wait('document.querySelector(".webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-status")?.dataset.error==="true"');
 assert.match(await b.evaluate('document.querySelector(".webgl-status").textContent'),/^运行中/);
 const silent=await sampleGpuPixel(b);
 assert.ok(silent[0]>103&&silent[0]<155&&silent[1]>162&&silent[1]<190,silent.join(','));
 const childPoint=await b.runtime("(()=>{const box=document.querySelector('.shader-audio-toggle').getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2};})()");
 const framePoint=await b.evaluate("(()=>{const box=document.querySelector('.webgl-stage iframe').getBoundingClientRect();return {x:box.x,y:box.y};})()");
 const button={x:framePoint.x+childPoint.x,y:framePoint.y+childPoint.y};
 await b.send('Page.bringToFront');await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',...button});
 // Let Chromium commit hit testing for the out-of-process iframe before the press.
 await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...button});
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,300))');
 assert.equal(await b.runtime("document.querySelector('.shader-audio-toggle').textContent"),'静音');
 const playing=await sampleGpuPixel(b);
 assert.ok(playing[2]>30,playing.join(','));
});

test('WebGL editor unwraps saved passes, highlights wrapping source and resizes the split',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 await b.evaluate(`(async()=>{
  const {openWebGLEditor}=await import('/webgl-editor.js');
  const {GPU_FEEDBACK_EXAMPLE}=await import('/webgl-examples.js');
  openWebGLEditor({webgl:{language:'hlsl',content:GPU_FEEDBACK_EXAMPLE},onSave:data=>{window.savedEditorCase=data;}});
 })()`);
 assert.equal(await b.evaluate('document.querySelector("[data-webgl-language]").value'),'shadertoy');
 assert.deepEqual(await b.evaluate('[...document.querySelectorAll("[data-webgl-source-tab]")].map(el=>el.textContent)'),['Common','Buffer A','Image']);
 assert.match(await b.evaluate('document.querySelector("[data-webgl-source]").value'),/^void mainImage[\s\S]*\n {2}vec2/);
 assert.ok(await b.evaluate('document.querySelectorAll(".webgl-code-highlight .webgl-syntax-type").length>0'));
 await b.evaluate('document.querySelector("[data-webgl-source-tab=\\"pass:0\\"]").click(); document.querySelector(".webgl-pass-settings").open=true;');
 assert.equal(await b.evaluate('document.querySelector("[data-channel=pass][data-slot=\\"0\\"]").value'),'Buffer A');
 await b.evaluate(`(()=>{
  const name=document.querySelector('[data-pass-field=name]');
  name.value='Trail';name.dispatchEvent(new Event('change',{bubbles:true}));
  document.querySelector('[data-webgl-source-tab="pass:1"]').click();
 })()`);
 assert.equal(await b.evaluate('document.querySelector("[data-channel=pass][data-slot=\\"0\\"]").value'),'Trail');
 await b.evaluate('document.querySelector("[data-webgl-save]").click()');
 await b.wait('window.savedEditorCase');
 assert.deepEqual((await b.evaluate('JSON.parse(savedEditorCase.content).passes')).map(p=>p.channels[0].pass),['Trail','Trail']);
 await b.evaluate('document.querySelector("[data-webgl-preview]").click()');
 await b.wait('document.querySelector(".webgl-editor .webgl-status")?.textContent.startsWith("运行中")');
 const sizes=()=>b.evaluate(`(()=>{const s=document.querySelector('[data-webgl-split]'),r=s.getBoundingClientRect();
  return {x:r.left+r.width/2,y:r.top+r.height/2,width:document.querySelector('.webgl-source').clientWidth,value:Number(s.getAttribute('aria-valuenow'))};
 })()`);
 const before=await sizes(),to={x:before.x+125,y:before.y};
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:before.x,y:before.y});
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...to});
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...to});
 const after=await sizes();assert.ok(after.width>before.width+70&&after.value>before.value);
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
 await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
 assert.equal((await sizes()).value,after.value-3);
 await b.evaluate(`(()=>{
  const source=document.querySelector('[data-webgl-source]');
  source.value='const '+ 'x'.repeat(4500)+' = 0;';
  source.dispatchEvent(new Event('input',{bubbles:true}));
  source.scrollTop=90;source.dispatchEvent(new Event('scroll'));
 })()`);
 const wrap=await b.evaluate(`(()=>{
  const s=document.querySelector('[data-webgl-source]'),p=document.querySelector('.webgl-code-highlight');
  return {horizontal:s.scrollWidth-s.clientWidth,vertical:s.scrollHeight-s.clientHeight,scroll:p.scrollTop,valueNewline:s.value.includes(String.fromCharCode(10))};
 })()`);
 assert.ok(wrap.horizontal<3&&wrap.vertical>100&&wrap.scroll>0&&!wrap.valueNewline,JSON.stringify(wrap));
 await b.send('Emulation.setDeviceMetricsOverride',{width:720,height:900,deviceScaleFactor:1,mobile:false});
 assert.equal(await b.evaluate('getComputedStyle(document.querySelector("[data-webgl-split]")).display'),'none');
 assert.deepEqual(b.errors,[]);
});

test('pasted ShaderToy source runs from another format and every browser format has a runnable example',{skip:!executable,timeout:90000},async t=>{
 const b=await browser(t);
 await b.evaluate(`(async()=>{
  const {openWebGLEditor}=await import('/webgl-editor.js');
  window.confirm=()=>true;
  openWebGLEditor({webgl:{language:'hlsl',caption:'粘贴测试',content:''},onSave:data=>{window.savedPastedCase=data;}});
 })()`);
 const shader='#version 300 es\nuniform vec3 iResolution;\nvoid mainImage(out vec4 color, in vec2 pixel) {\n  color = vec4(pixel.xy / iResolution.xy, 0.6, 1.0);\n}';
 await b.evaluate(`(()=>{
  const source=document.querySelector('[data-webgl-source]'),clipboardData=new DataTransfer();
  clipboardData.setData('text/plain',${JSON.stringify(shader)});
  source.focus();source.select();source.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
 })()`);
 assert.equal(await b.evaluate('document.querySelector("[data-webgl-language]").value'),'shadertoy');
 assert.equal(await b.evaluate('document.querySelector("[data-webgl-source]").value'),shader);
 const check=async()=>{
  await b.wait('document.querySelector(".webgl-editor .webgl-status")?.textContent.startsWith("运行中") || document.querySelector(".webgl-editor .webgl-status")?.dataset.error==="true"');
  assert.match(await b.evaluate('document.querySelector(".webgl-editor .webgl-status").textContent'),/^运行中/);
 };
 await b.evaluate('document.querySelector(".webgl-editor [data-webgl-action=run]").click()');
 await check();
 await b.evaluate('document.querySelector("[data-webgl-save]").click()');
 await b.wait('window.savedPastedCase');
 assert.deepEqual(await b.evaluate('savedPastedCase'),{language:'shadertoy',caption:'粘贴测试',content:shader});
 const formats=await b.evaluate('[...document.querySelector("[data-webgl-language]").options].map(o=>o.value)');
 assert.ok(!formats.includes('unreal'));
 assert.ok(!formats.includes('unreal-prototype'));
 const browserFormats=formats;
 assert.equal(browserFormats.length,7);
 assert.deepEqual(await b.evaluate('[...document.querySelectorAll("[data-webgl-examples] optgroup:first-of-type option")].map(o=>o.value)'),browserFormats);
 for(const format of browserFormats){
  await b.evaluate(`(()=>{
   const select=document.querySelector('[data-webgl-language]');
   select.value=${JSON.stringify(format)};select.dispatchEvent(new Event('change',{bubbles:true}));
   document.querySelector('[data-webgl-example]').click();
  })()`);
  try{await check();}catch(error){throw Error(format+': '+error.message);}
  const actual=await b.evaluate('document.querySelector("[data-webgl-source]").value');
  assert.ok(actual.includes('\n')&&!actual.trimStart().startsWith('{'),format);
 }
 assert.deepEqual(b.errors,[]);
});
