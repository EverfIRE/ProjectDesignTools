import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {connectCDP,launchChromium} from '../server/render-cdp.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {createPortableZip,digestBlob,openPortableZip} from '../public/core/portable-archive.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;

async function hasWebGpu(t,evaluate) {
  const available=await evaluate('navigator.gpu?.requestAdapter().then(Boolean).catch(()=>false)');
  if(!available)t.skip('Chromium WebGPU adapter unavailable');
  return available;
}

async function editorBrowser(t,prepare){
  const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-material-editor-'));
  let app,browser,cdp;
  t.after(async()=>{
   cdp?.close();
   try{await browser?.dispose();}finally{try{await app?.close();}finally{await rm(dataDir,{recursive:true,force:true});}}
  });
  app=await createApp({dataDir});
  const origin='http://127.0.0.1:'+app.port;
  const initial=prepare?await prepare(origin):{url:origin};
  browser=await launchChromium({executable});
  cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20_000});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  async function evaluate(expression){
   const packet=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
   if(packet.exceptionDetails)throw Error(packet.exceptionDetails.exception?.description||packet.exceptionDetails.text);
   return packet.result.value;
  }
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1200,height:850,deviceScaleFactor:1,mobile:false});
  const loaded=new Promise(resolve=>cdp.on('Page.loadEventFired',(_,id)=>{if(id===sessionId)resolve();}));
  const navigation=await send('Page.navigate',{url:initial.url});
  assert.equal(navigation.errorText,undefined);
  await loaded;
  return {origin,send,evaluate,dataDir,cdp,initial};
}

test('material editor connects nodes, undoes deletion, and keeps drafts separate from publication',
 {skip:!executable,timeout:60_000},async t=>{
  const {send,evaluate}=await editorBrowser(t);
  await evaluate(`(async()=>{
   const {mountMaterialEditor}=await import('/material-editor.js');
   const styles=document.createElement('link');styles.rel='stylesheet';styles.href='/material-editor.css';
   await new Promise((resolve,reject)=>{styles.onload=resolve;styles.onerror=reject;document.head.append(styles);});
   const dialog=document.createElement('dialog');dialog.className='material-editor-dialog';
   const stage=document.createElement('div');dialog.append(stage);document.body.append(dialog);dialog.showModal();
   window.events=[];
   window.editor=mountMaterialEditor(stage,{
    entry:{graph:{title:'材质测试',nodes:[],outputs:{}}},openSaveAs:true,
    previewFactory:()=>({
     async setGraph(graph){events.push(['preview',graph]);return {};},
     setParameters(){},pause(){},setTime(){},dispose(){},
     async captureCover(){return new Blob(['cover'],{type:'image/png'});}
    }),
    async saveDraft(graph){events.push(['draft',graph]);},
    async saveAs(graph,{name}){events.push(['copy',graph,name]);},
    async publish(graph,{cover}){events.push(['published',graph,cover.size]);}
   });
   window.field=(name)=>stage.querySelector('[data-material-'+name+']');
  })()`);
  assert.equal(await evaluate('field("copy-name").value'),'材质测试（副本）');
  await evaluate('field("copy-cancel").click()');
  const [start,end]=await evaluate(`(()=>{
   field('palette').value='fresnel';field('add').click();
   const locations=[field('out'),document.querySelector('[data-material-node="$output"] [data-material-in="emissive"]')];
   return locations.map(pin=>{const rect=pin.getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};});
  })()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...start});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',buttons:1,...end});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...end});
  assert.equal(await evaluate('field("wires").querySelectorAll("path").length'),1);
  assert.equal(await evaluate('editor.hasUnsavedChanges()'),true);
  await evaluate(`(async()=>{
   field('save-as').click();field('copy-name').value='独立副本';field('copy').requestSubmit();await Promise.resolve();
  })()`);
  const copy=await evaluate('events.find(([kind])=>kind==="copy")');
  assert.equal(copy[1].title,'独立副本');
  assert.equal(copy[2],'独立副本');
  assert.equal(await evaluate('editor.hasUnsavedChanges()'),true);
  await evaluate(`(async()=>{field('out').click();field('remove').click();field('undo').click();field('save').click();await new Promise(r=>setTimeout(r,220));})()`);
  const saved=await evaluate('events.find(([kind])=>kind==="draft")[1]');
  assert.equal(saved.nodes[0].type,'fresnel');
  assert.equal(saved.outputs.emissive.node,saved.nodes[0].id);
  assert.equal(await evaluate('events.some(([kind])=>kind==="published")'),false);
  assert.equal(await evaluate('editor.hasUnsavedChanges()'),false);
  await evaluate(`(async()=>{field('publish').click();await new Promise(r=>setTimeout(r,120));})()`);
  const published=await evaluate('events.find(([kind])=>kind==="published")');
  assert.deepEqual(published,['published',saved,5]);
  await evaluate('editor.dispose();editor.dispose()');
  assert.equal(await evaluate('field("save")===null'),true);
 });

async function waitFor(evaluate,condition,details){
 for(let count=0;count<150;count++){
  const result=await evaluate(condition);
  if(result)return result;
  await new Promise(resolve=>setTimeout(resolve,70));
 }
 assert.fail('Timed out: '+condition+'\n'+(await evaluate(details)));
}

const pageDebug='document.body.innerText.slice(-1200)';

async function joinSharedEditor(evaluate,nickname,password){
 await waitFor(evaluate,'Boolean(document.querySelector("#join-form"))',pageDebug);
 await evaluate(`(()=>{
  const form=document.querySelector('#join-form');form.elements.role.value='editor';
  form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
  form.elements.nickname.value=${JSON.stringify(nickname)};form.elements.password.value=${JSON.stringify(password)};form.requestSubmit();
 })()`);
 await waitFor(evaluate,'Boolean(window.WenShu?.state().writable)',pageDebug);
}

async function sharedEditorBrowser(t,route,project){
 const password='material-test-password',nickname='验收编辑者';
 const browser=await editorBrowser(t,async origin=>{
  const created=await fetch(origin+'/api/projects',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...project,nickname,password})
  });
  const shared=await created.json();
  assert.equal(created.status,201,JSON.stringify(shared));
  return {url:origin+'/?project='+shared.project.id+'#/'+route,shared};
 });
 await joinSharedEditor(browser.evaluate,nickname,password);
 return {...browser,shared:browser.initial.shared};
}

async function browserDownload(cdp,click){
 const download=new Promise(resolve=>{
  const stop=cdp.on('Browser.downloadProgress',packet=>{
   if(packet.state==='completed'||packet.state==='canceled'){clearTimeout(timer);stop();resolve(packet);}
  });
  const timer=setTimeout(()=>{stop();resolve({state:'timed out'});},5000);
 });
 await click();
 return download;
}

test('an empty page render component can create and reference either rendering resource type',
 {skip:!executable,timeout:60_000},async t=>{
  const {origin,evaluate,shared}=await sharedEditorBrowser(t,'page/render_page',{
   name:'渲染组件验收',pages:[createPage('渲染组件',{
    id:'render_page',blocks:['mat_empty','code_empty'].map(id=>createBlock('webgl',{id,unconfigured:true,span:12}))
   })]
  });
  const debug=pageDebug;
  await waitFor(evaluate,'Boolean(document.querySelector("[data-action=edit-page]"))',debug);
  await evaluate('document.querySelector("[data-action=edit-page]").click()');
  const headers={Authorization:'Bearer '+shared.token};
  const readProject=async()=>(await (await fetch(origin+'/api/projects/'+shared.project.id,{headers})).json()).project;
  const openPicker=async id=>{
   await evaluate(`document.querySelector('.wiki-block[data-block="${id}"]').click()`);
   await waitFor(evaluate,`Boolean(document.querySelector('[data-block-source="${id}"] [data-create-block-source]'))`,debug);
   await evaluate(`document.querySelector('[data-block-source="${id}"] [data-create-block-source]').click()`);
   await waitFor(evaluate,'Boolean(document.querySelector("#wiki-modal[open] #new-block-source-form select[name=renderKind]"))',debug);
  };
  await openPicker('mat_empty');
  await evaluate('document.querySelector("#new-block-source-form [data-modal-close]").click()');
  assert.equal(((await readProject()).resources||[]).length,0);
  await openPicker('mat_empty');
  await evaluate(`(()=>{const form=document.querySelector('#new-block-source-form');
   form.elements.renderKind.value='material';form.elements.name.value='材质组件来源';form.requestSubmit();})()`);
  await waitFor(evaluate,'!document.querySelector("#wiki-modal").open',debug);
  await openPicker('code_empty');
  await evaluate(`(()=>{const form=document.querySelector('#new-block-source-form');
   form.elements.renderKind.value='code';form.elements.name.value='代码组件来源';form.requestSubmit();})()`);
  await waitFor(evaluate,'!document.querySelector("#wiki-modal").open',debug);
  const project=await readProject();
  assert.equal(project.resources.length,2);
  const [material,code]=project.pages[0].blocks.map(block=>project.resources.find(item=>item.id===block.resourceId));
  assert.deepEqual([material.language,material.content,code.language,code.content],['material','','javascript','']);
 });

test('legacy project recovery preserves both asset packages and recording without the material plugin',
 {skip:!executable,timeout:60_000},async t=>{
  const draftBytes=Buffer.from('archived draft bytes');
  const publishedBytes=Buffer.from('archived published bytes');
  const recording=await readFile(new URL('./fixtures/attachment-preview.mov',import.meta.url));
  const draft=(await createPortableZip([{path:'Content/draft.bin',blob:draftBytes}])).blob;
  const published=(await createPortableZip([{path:'Content/published.bin',blob:publishedBytes}])).blob;
  const nickname='验收编辑者',password='legacy-test-password';
  const reference='resource/resource%3Alegacy_material';
  async function requestJSON(origin,route,{token,body,type='application/json',status=201}={}){
   const headers={'Content-Type':type};
   if(token)headers.Authorization='Bearer '+token;
   const response=await fetch(origin+route,{method:'POST',headers,body:type==='application/json'?JSON.stringify(body):body});
   const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;
  }
  let backup;
  async function prepare(origin){
   if(!backup){
    const source=await requestJSON(origin,'/api/projects',{body:{name:'旧渲染工程',nickname,password}});
    const route='/api/projects/'+source.project.id;
    const upload=async(name,type,body)=>(await requestJSON(origin,route+'/assets?name='+name,{token:source.token,type,body})).asset.id;
    const draftId=await upload('draft.zip','application/zip',draft);
    const publishedId=await upload('published.zip','application/zip',published);
    const recordingAssetId=await upload('recording.mov','video/quicktime',recording);
    const content=JSON.stringify({version:1,template:'water',title:'历史样例',files:{'Shaders/Waves.usf':'// historical draft'},
     assetBundle:{assetId:draftId},published:{assetId:publishedId,digest:(await digestBlob(published)).sha256,recordingAssetId}});
    await requestJSON(origin,'/api/v1/projects/'+source.project.id+'/operations',{status:200,token:source.token,body:{requestId:'legacy_fixture',
     expectedRevision:0,ops:[{kind:'resource:add',resource:{id:'legacy_material',name:'历史样例',type:'webgl',language:'unreal-prototype',content}}]}});
    const response=await fetch(origin+route+'/export',{headers:{Authorization:'Bearer '+source.token}});
    assert.equal(response.status,200);backup=await response.blob();
   }
   const ticket=await requestJSON(origin,'/api/project-imports',{body:backup,type:'application/zip'});
   const restored=await requestJSON(origin,'/api/project-imports/'+ticket.importId+'/commit',{
    token:ticket.token,body:{name:'恢复的旧渲染工程',nickname,password}
   });
   return {url:origin+'/?project='+restored.project.id+'#/'+reference,restored};
  }

  const previous=process.env.WENSHU_MATERIAL_PLUGIN;
  process.env.WENSHU_MATERIAL_PLUGIN='off';
  let disabled;
  try{disabled=await editorBrowser(t,prepare);}
  finally{if(previous===undefined)delete process.env.WENSHU_MATERIAL_PLUGIN;else process.env.WENSHU_MATERIAL_PLUGIN=previous;}
  const {origin,evaluate,cdp,dataDir}=disabled;
  assert.equal((await fetch(origin+'/api/rendering/plugins').then(response=>response.json())).plugins[0].status,'disabled');
  await joinSharedEditor(evaluate,nickname,password);
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dataDir,eventsEnabled:true});
  const clickAction=action=>evaluate(`document.querySelector('[data-material-action="${action}"]').click()`);
  const download=async(action,name)=>{
   const status=await browserDownload(cdp,()=>clickAction(action));
   assert.equal(status.state,'completed',await evaluate(pageDebug));
   return readFile(path.join(dataDir,name));
  };
  await waitFor(evaluate,'Boolean(document.querySelector("[data-material-action=archive-draft]"))',pageDebug);
  const draftDownload=await download('archive-draft','历史样例-当前源码与资产.zip');
  const zip=await openPortableZip(new Blob([draftDownload]));
  assert.equal(await (await zip.read('Shaders/Waves.usf')).text(),'// historical draft');
  assert.deepEqual(Buffer.from(await (await zip.read('Content/draft.bin')).arrayBuffer()),draftBytes);
  assert.deepEqual(await download('archive-published','历史样例-发布版原包.zip'),Buffer.from(await published.arrayBuffer()));
  assert.deepEqual(await download('record-download','历史样例-录屏.mov'),recording);
  await clickAction('record');
  await waitFor(evaluate,'document.querySelector(".material-stage video")?.readyState>0',pageDebug);

 });

test('WebGPU material pixels preserve color space, normals, blend order, masking and scene depth',
 {skip:!executable,timeout:60_000},async t=>{
  const {evaluate}=await editorBrowser(t);
  if(!await hasWebGpu(t,evaluate))return;
  const pixels=await evaluate(String.raw`(async()=>{
   const {compileMaterialGraph}=await import('/core/material-graph.js');
   const {createMaterialPreview}=await import('/material-preview.js');
   const canvas=document.createElement('canvas');
   Object.assign(canvas.style,{position:'fixed',left:'0',top:'0',width:'256px',height:'224px'});
   document.body.append(canvas);
   const texture=document.createElement('canvas');texture.width=texture.height=2;
   const ctx=texture.getContext('2d');
   async function textureBlob(bytes){
    ctx.putImageData(new ImageData(new Uint8ClampedArray([...bytes,...bytes,...bytes,...bytes]),2,2),0,0);
    return new Promise(resolve=>texture.toBlob(resolve,'image/png'));
   }
   const images=new Map(await Promise.all([
    ['gray',[128,128,128,255]],['normalUp',[128,25,205,255]],['normalDown',[128,230,205,255]]
   ].map(async ([id,bytes])=>[id,await textureBlob(bytes)])));
   const preview=createMaterialPreview(canvas,{loadAsset:id=>images.get(id)});preview.pause();
   const read=document.createElement('canvas'),readCtx=read.getContext('2d',{willReadFrequently:true});
   const pin=node=>({node});
   const red={id:'color',type:'vec3',value:[1,0,0]};
   const scalar=(id,value)=>({id,type:'scalar',value});
   const sample=(assetId,colorSpace)=>({id:'texture',type:'textureSample',assetId,colorSpace});
   async function render(fields,alter){
    const compiled=compileMaterialGraph({shading:'unlit',preview:{mesh:'plane'},...fields});
    if(alter)compiled.source=alter(compiled.source);
    await preview.setCompiled(compiled);
    const image=await createImageBitmap(await preview.captureCover());
    read.width=image.width;read.height=image.height;readCtx.drawImage(image,0,0);image.close();
    const {data,width,height}=readCtx.getImageData(0,0,read.width,read.height);
    const center=(Math.floor(height/2)*width+Math.floor(width/2))*4;
    return {data,width,height,center:[...data.slice(center,center+3)]};
   }
   const sampled=(id,colorSpace,output,shading='unlit')=>render({shading,nodes:[sample(id,colorSpace),{id:'neutral',type:'vec3',value:[0.42,0.47,0.52]}],outputs:{baseColor:pin('neutral'),[output]:pin('texture')}});
   const metal=roughness=>render({shading:'lit',preview:{mesh:'sphere'},nodes:[scalar('metal',1),scalar('rough',roughness),{id:'neutral',type:'vec3',value:[0.42,0.47,0.52]}],
     outputs:{baseColor:pin('neutral'),metallic:pin('metal'),roughness:pin('rough')}});
   try{
    const srgb=(await sampled('gray','srgb','emissive')).center;
    const linear=(await sampled('gray','linear','emissive')).center;
    const normalUp=(await sampled('normalUp','normal','normal','lit')).center;
    const normalDown=(await sampled('normalDown','normal','normal','lit')).center;
    const polished=await metal(0.11), brushed=await metal(0.8);
    let roughnessChanged=0;
    for(let y=65;y<155;y++)for(let x=80;x<175;x++){
     const i=(y*polished.width+x)*4;
     if(Math.abs(polished.data[i]-brushed.data[i])>12)roughnessChanged++;
    }
    const layered=(blend,alpha)=>render({blend,nodes:[red,scalar('opacity',alpha)],outputs:{emissive:pin('color'),opacity:pin('opacity')}});
    const background=(await layered('translucent',0)).center;
    const translucent=(await layered('translucent',0.5)).center;
    const additive=(await layered('additive',0.5)).center;
    const clear=(await render({blend:'masked',maskThreshold:0.5,nodes:[red,scalar('mask',0.25)],
      outputs:{emissive:pin('color'),opacityMask:pin('mask')}})).center;
    const solid=(await render({blend:'masked',maskThreshold:0.5,nodes:[red,scalar('mask',0.75)],
      outputs:{emissive:pin('color'),opacityMask:pin('mask')}})).center;
    const sorted=(await render({blend:'translucent',doubleSided:true,preview:{mesh:'cube'},nodes:[scalar('opacity',0.5)],outputs:{opacity:pin('opacity')}},
      source=>source.replace(/material\.emissive = [^;]+;/,'material.emissive = select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), frontFace);'))).center;
    const baseline=await layered('translucent',1);
    const faded=await render({blend:'translucent',nodes:[red,{id:'fade',type:'depthFade',distance:0.7}],
      outputs:{emissive:pin('color'),opacity:pin('fade')}});
    let fadedLower=0,changedUpper=0;
    for(let y=0;y<baseline.height;y++)for(let x=90;x<165;x++){
     const i=(y*baseline.width+x)*4;
     if(baseline.data[i]-faded.data[i]<18)continue;
     if(y>baseline.height/2)fadedLower++;else changedUpper++;
    }
    return {srgb,linear,normalUp,normalDown,roughnessChanged,background,translucent,additive,clear,solid,sorted,fadedLower,changedUpper};
   } finally {preview.dispose();}
  })()`);
  const detail=JSON.stringify(pixels);
  assert.ok(pixels.linear[0]-pixels.srgb[0]>35,detail);
  assert.ok(pixels.normalUp[0]-pixels.normalDown[0]>25,detail);
  assert.ok(pixels.roughnessChanged>400,detail);
  assert.ok(pixels.translucent[0]-pixels.background[0]>50,detail);
  assert.ok(pixels.additive[2]-pixels.translucent[2]>7,detail);
  assert.deepEqual(pixels.clear,pixels.background);
  assert.ok(pixels.solid[0]-pixels.clear[0]>70,detail);
  assert.ok(pixels.sorted[0]-pixels.sorted[2]>12,detail);
  assert.ok(pixels.fadedLower>150 && pixels.changedUpper<5,detail);
 });

test('typed and legacy C++ material drivers update real WebGPU scalar and vector bindings',
 {skip:!executable,timeout:60_000},async t=>{
  const {evaluate}=await editorBrowser(t);
  if(!await hasWebGpu(t,evaluate))return;
  const results=await evaluate(String.raw`(async()=>{
   const {createMaterialPreview}=await import('/material-preview.js');
   const canvas=document.createElement('canvas');
   Object.assign(canvas.style,{position:'fixed',left:'0',top:'0',width:'128px',height:'128px'});
   document.body.append(canvas);
   const preview=createMaterialPreview(canvas);preview.pause();
   const graph={shading:'unlit',preview:{mesh:'plane'},nodes:[
    {id:'tint',type:'vectorParameter',name:'Tint',value:[1,0,0,1]},
    {id:'gain',type:'scalarParameter',name:'Gain',value:1},
    {id:'color',type:'multiply',inputs:{a:{node:'tint'},b:{node:'gain'}}}
   ],outputs:{emissive:{node:'color'}}};
   const legacy=[
    'extern "C" float wenshu_uniform(int index, float time, int frame, float value) {',
    '  if (index == Param_0_Tint) return time < 0.5f ? value : 0.0f;',
    '  if (index == Param_0_Tint + 1) return time < 0.5f ? value : 1.0f;',
    '  if (index == Param_1_Gain) return value * 0.5f;',
    '  return value;',
    '}'
   ].join('\n');
   const typed=[
    'void updateMaterial(MaterialParameters& p, float time, int frame) {',
    '  if (time >= 0.5f) { p.p_Tint.x = 0.0f; p.p_Tint.y = 1.0f; }',
    '  p.p_Gain *= 0.5f;',
    '}'
   ].join('\n');
   const readable=document.createElement('canvas');readable.width=readable.height=128;
   const ctx=readable.getContext('2d',{willReadFrequently:true});
   async function center(){
    const image=await createImageBitmap(await preview.captureCover());
    ctx.drawImage(image,0,0,128,128);image.close();
    return [...ctx.getImageData(64,64,1,1).data].slice(0,3);
   }
   async function waitForColor(test){
    for(let i=0;i<60;i++){
     const value=await center();if(test(value))return value;
     await new Promise(resolve=>requestAnimationFrame(resolve));
    }
    return center();
   }
   try{
    const modes=[];
    for(const [cppMode,cpp] of [['typed',typed],[undefined,legacy]]){
     preview.setTime(0);
     const artifact=await preview.setGraph({...graph,cppMode,cpp});
     const red=await center();
     preview.setTime(1);
     const green=await waitForColor(color=>color[1]>150);
     await preview.setParameters({Gain:0.25});
     const dimmed=await waitForColor(color=>color[1]<130);
     modes.push({mode:artifact.cppMode,offsets:artifact.parameters.map(({name,type,offset})=>[name,type,offset]),red,green,dimmed});
    }
    return modes;
   } finally {preview.dispose();}
  })()`);
  assert.deepEqual(results.map(result=>result.mode),['typed','legacy']);
  for(const {offsets,mode,red,green,dimmed} of results){
   assert.deepEqual(offsets,[['Tint','vec4',0],['Gain','float',16]]);
   const detail=JSON.stringify({mode,red,green,dimmed});
   assert.ok(red[0]>150&&red[1]<3,detail);
   assert.ok(green[1]>150&&green[0]<3,detail);
   assert.ok(dimmed[1]<130&&green[1]-dimmed[1]>50,detail);
  }
 });

test('published material restores its cover after the real WebGPU device is destroyed',
 {skip:!executable,timeout:60_000},async t=>{
  const {evaluate}=await editorBrowser(t);
  if(!await hasWebGpu(t,evaluate))return;
  await evaluate(`(async()=>{
   const {compileMaterialGraph}=await import('/core/material-graph.js');
   const {renderMaterialBlock,mountMaterialBlocks}=await import('/material-view.js');
   const requestDevice=GPUAdapter.prototype.requestDevice;
   GPUAdapter.prototype.requestDevice=async function(...args){
    window.materialTestDevice=await requestDevice.apply(this,args);
    return window.materialTestDevice;
   };
   const graph={title:'设备恢复',nodes:[{id:'brightness',name:'亮度',type:'scalarParameter',value:0.6}],outputs:{emissive:{node:'brightness'}}};
   const artifactAssetId='a_'+'3'.repeat(32),coverAssetId='a_'+'4'.repeat(32);
   const compiled=compileMaterialGraph(graph);
   const cover=document.createElement('canvas');cover.width=40;cover.height=30;
   const ctx=cover.getContext('2d');ctx.fillStyle='orange';ctx.fillRect(0,0,40,30);
   const images=new Map([
    [artifactAssetId,{blob:new Blob([JSON.stringify(compiled)],{type:'application/json'})}],
    [coverAssetId,{blob:await new Promise(resolve=>cover.toBlob(resolve,'image/png'))}]
   ]);
   const stage=document.createElement('div');stage.id='material-device-loss';
   Object.assign(stage.style,{position:'fixed',left:'0',top:'0',width:'400px',background:'white'});
   stage.innerHTML=renderMaterialBlock({id:'pub',caption:'已发布材质',language:'material',content:JSON.stringify({
    version:1,graph,published:{revision:2,artifactAssetId,coverAssetId,bindings:{}}
   })});
   document.body.append(stage);
   window.disposeMaterialReader=mountMaterialBlocks(stage,{getAssetSession:()=>({readAsset:id=>images.get(id)})});
  })()`);
  const status='document.querySelector("#material-device-loss .webgl-status").textContent';
  const diagnostic='document.querySelector("#material-device-loss").innerText';
  const pause='document.querySelector("#material-device-loss [data-material-action=pause]")';
  try{
   await waitFor(evaluate,status+'.includes("版本 2")',diagnostic);
   assert.equal(await evaluate(`!!document.querySelector('#material-device-loss canvas') && !${pause}.disabled`),true);
   assert.equal(await evaluate('!!document.querySelector("#material-device-loss details")'),true);
   await evaluate('window.materialTestDevice.destroy()');
   await waitFor(evaluate,`${status}.includes('WebGPU 设备丢失') && document.querySelector('#material-device-loss img')?.naturalWidth===40`,diagnostic);
   assert.equal(await evaluate(`${pause}.disabled && !document.querySelector('#material-device-loss canvas, #material-device-loss details')`),true);
  } finally {
   await evaluate('window.disposeMaterialReader()');
  }
 });
