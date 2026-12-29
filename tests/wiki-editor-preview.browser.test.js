import {localDemoRoute} from './helpers/local-demo.js';
import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { BLOCK_TYPES } from '../public/wiki-content.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const live = (name, fn) => test(name, { skip: !executable, timeout: 60000 }, fn);
const componentTypes = BLOCK_TYPES.map(({ type }) => type).sort();

live('table pages choose an existing matching resource from the library and ordinary creation is empty',async t=>{
 const b=await browser(t);
 const wait=condition=>b.evaluate(`new Promise((resolve,reject)=>{const started=Date.now();function check(){
  if(${condition})resolve();else if(Date.now()-started>8000)reject(Error(document.body.innerText.slice(-1500)));else setTimeout(check,25);
 }check();})`);
 await b.mutate('resource.create',{id:'existing_sheet',name:'原始电子表格',type:'spreadsheet',workbook:createWorkbook()});
 const smartTable=await b.evaluate(`import('/core/smart-document.js').then(({createSmartDocument})=>createSmartDocument({title:'现有智能资料'}))`);
 await b.mutate('resource.create',{id:'existing_smart',name:'现有智能资料',type:'smartTable',smartTable});
 const open=async action=>{
  await b.click('#sidebar .page-create-types summary');
  await b.click(`#sidebar .page-create-types[open] [data-action="${action}"]`);
  await wait('Boolean(document.querySelector("#wiki-modal[open] #new-page-form"))');
 };
 await b.call('ui.navigate',{route:'home'});
 await open('new-page');
 assert.equal(await b.evaluate('Boolean(document.querySelector("#new-page-form [name=kind], #new-page-form [name=existing]"))'),false);
 await b.evaluate(`(()=>{const form=document.querySelector('#new-page-form');form.elements.title.value='空白正文';form.requestSubmit();})()`);
 await wait('!document.querySelector("#wiki-modal[open]")&&document.querySelector(".article-title")?.textContent.trim()==="空白正文"');
 for(const [action,id,title] of [['new-smart-table-page','existing_smart','复用智能资料'],['new-spreadsheet-page','existing_sheet','复用电子表格']]){
  await b.call('ui.navigate',{route:'home'});
  await wait('window.WenShu?.state().route==="home"');
  await open(action);
  await b.evaluate(`(()=>{
   const form=document.querySelector('#new-page-form');form.elements.title.value=${JSON.stringify(title)};
   form.elements.existing.checked=true;form.requestSubmit();
  })()`);
  const picker='.resource-library-dialog[open]';
  const selected=picker+' [data-resource-open="resource:'+id+'"]';
  const candidates=await b.evaluate(`[...document.querySelectorAll('${picker} [data-resource-open]')].map(button=>button.dataset.resourceOpen)`);
  assert.ok(candidates.includes('resource:'+id)&&!candidates.includes('resource:'+(id==='existing_sheet'?'existing_smart':'existing_sheet')),
   JSON.stringify({id,candidates}));
  await b.evaluate(`document.querySelector(${JSON.stringify(selected)}).click()`);
  await wait(`!document.querySelector("#wiki-modal[open], .resource-library-dialog[open]")&&document.querySelector(".top-breadcrumb .current")?.textContent===${JSON.stringify(title)}`);
 }
 const saved=await b.call('project.get');
 assert.equal(saved.pages.find(page=>page.title==='空白正文').blocks.length,0);
 assert.equal(saved.pages.find(page=>page.title==='复用电子表格').resourceId,'existing_sheet');
 assert.equal(saved.pages.find(page=>page.title==='复用智能资料').resourceId,'existing_smart');
 assert.equal(saved.resources.filter(item=>item.id==='existing_sheet'||item.id==='existing_smart').length,2);
 assert.equal(saved.resources.some(item=>['复用电子表格','复用智能资料'].includes(item.name)),false);
});

for(const [kind,action,title] of [['spreadsheet','new-spreadsheet-page','空白表格'],['smartTable','new-smart-table-page','空白智能表格']])
 live(`new blank table page creates its own ${kind} resource`,async t=>{
  const b=await browser(t);
  await b.click('#sidebar .page-create-types summary');
  await b.click(`#sidebar [data-action="${action}"]`);
  await b.evaluate(`(()=>{const form=document.querySelector('#new-page-form');
   form.elements.title.value=${JSON.stringify(title)};form.requestSubmit();})()`);
  await b.saved();
  const project=await b.call('project.get'),page=project.pages.find(page=>page.title===title);
  assert.equal(page.kind,kind);
  assert.equal(project.resources.find(item=>item.id===page.resourceId)?.name,title);
  assert.equal(await b.evaluate('document.querySelectorAll(".author-toggle").length'),1);
  await b.click('#topbar .author-toggle');
  assert.match(await b.evaluate('document.querySelector(".author-list").textContent'),new RegExp(title));
  await b.click('.author-heading button');
  assert.equal(await b.evaluate('!!document.querySelector(".author-panel")'),false);
 });

live('resource menu supports keyboard creation and confirmed deletion from the open library',async t=>{
 const b=await browser(t);
 await b.mutate('resource.create',{id:'remove_from_library',name:'待删除资料',type:'spreadsheet',workbook:createWorkbook()});
 await b.click('#resource-library-button');
 const rightClick=async selector=>{
  const point=await b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+8,y:r.y+8};})()`);
  for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'right',clickCount:1,...point});
 };
 const card='[data-resource-open="resource:remove_from_library"]';
 await rightClick(card);
 assert.equal(await b.evaluate('document.querySelectorAll("#resource-library-dialog [data-context-action=refresh-page]").length'),1);
 assert.equal(await b.evaluate('!!document.querySelector("#resource-library-dialog .wenshu-context-menu [data-context-action=import-resource]")'),true);
 await b.click('[data-context-action="delete-resource"]');
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
 await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'});
 await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 assert.equal(await b.evaluate('!document.querySelector(".resource-delete-dialog[open]")&&!!document.querySelector("#resource-library-dialog[open]")'),true);
 assert.ok((await b.call('project.get')).resources.some(resource=>resource.id==='remove_from_library'));
 await rightClick(card);
 await b.click('[data-context-action="delete-resource"]');
 await b.click('[data-resource-delete-confirm]');
 await b.saved();
 assert.equal((await b.call('project.get')).resources.some(resource=>resource.id==='remove_from_library'),false);
 assert.equal(await b.evaluate('!!document.querySelector("#resource-library-dialog[open]")'),true);
 await b.evaluate('document.querySelector("[data-resource-results]").focus()');
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'F10',code:'F10',modifiers:8});
 assert.equal(await b.evaluate('!!document.querySelector("[data-context-action=new-spreadsheet]")'),true);
 await b.click('[data-context-action="new-spreadsheet"]');
 assert.match(await b.evaluate('document.querySelector("#wiki-modal[open] h2")?.textContent'),/新建.*电子表格/);
});

live('library media and inline resource detail support safe right-click deletion',async t=>{
 const b=await browser(t),pageId='preview_page';
 const url='/assets/knowledge-overview.png?library-deletion=1';
 await b.mutate('block.add',{pageId,id:'delete_media_image',type:'image',url,caption:'待删除的图片'});
 await b.mutate('block.add',{pageId,id:'keep_media_text',type:'markdown',content:`保留前文 ![图片](${url}) 保留后文`});
 await b.mutate('block.add',{pageId,id:'delete_inline_diagram',type:'diagram',content:'graph TD; First-->Second;',caption:'待删除的内嵌图表'});
 const media='[data-resource-open="media:page:preview_page:delete_media_image:0"]';
 const graph='[data-resource-open="page:preview_page:delete_inline_diagram"]';
 const rightClick=async (selector,expectedActions=[])=>{
  // Mermaid temporarily adds its measurement SVG to the document. Wait for
  // that scrollbar to disappear, as a viewport resize dismisses the menu.
  const point=await b.evaluate(`(async()=>{
   const target=()=>document.querySelector(${JSON.stringify(selector)});
   const end=Date.now()+5000;
   while(document.querySelector('pre.wiki-mermaid.rendering,body > [id^="dlw_diagram_"]')){
    if(Date.now()>end)throw Error('Diagram layout is still pending');
    await new Promise(resolve=>requestAnimationFrame(resolve));
   }
   target().scrollIntoView({block:'center',behavior:'instant'});
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const r=target().getBoundingClientRect();
   return {x:r.x+Math.min(12,r.width/2),y:r.y+r.height/2};
  })()`);
  for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'right',clickCount:1,...point});
  const required=['delete-resource',...expectedActions];
  await b.evaluate(`new Promise((resolve,reject)=>{const end=Date.now()+5000;function check(){
   const actions=Array.from(document.querySelectorAll('[data-context-action]'),button=>button.dataset.contextAction);
   if(${JSON.stringify(required)}.every(action=>actions.includes(action)))resolve();
   else if(Date.now()>end)reject(Error('Unexpected context actions: '+actions.join(', ')));else setTimeout(check,25);
  }check();})`);
  await b.click('[data-context-action="delete-resource"]');
 };
 const read=async()=>(await b.call('page.get',{pageId})).blocks;
 await b.click('#resource-library-button');
 await rightClick(media);
 assert.match(await b.evaluate('document.querySelector("[data-resource-delete-note]").textContent'),/2 处位置/);
 await b.click('[data-resource-delete-cancel]');
 assert.ok((await read()).some(block=>block.id==='delete_media_image'));
 await rightClick(media);
 await b.click('[data-resource-delete-confirm]');
 await b.saved();
 let blocks=await read();
 assert.equal(blocks.some(block=>block.id==='delete_media_image'),false);
 assert.equal(blocks.find(block=>block.id==='keep_media_text').content,'保留前文  保留后文');
 assert.equal(await b.evaluate(`Boolean(document.querySelector(${JSON.stringify(media)}))`),false);
 await b.evaluate(`document.querySelector(${JSON.stringify(graph)}).click()`);
 const detail='[data-resource-page="page:preview_page:delete_inline_diagram"] h1';
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  if(document.querySelector(${JSON.stringify(detail)}))resolve();else if(Date.now()-start>5000)reject(Error('Inline resource detail was not opened'));else setTimeout(check,25);
 }check();})`);
 await rightClick(detail,['resources','search']);
 await b.click('[data-resource-delete-confirm]');
 await b.saved();
 blocks=await read();
 assert.equal(blocks.some(block=>block.id==='delete_inline_diagram'),false);
 assert.ok(blocks.some(block=>block.id==='preview_graph_block'));
 assert.deepEqual(b.errors,[]);
});

live('page context toggles editing and double-click edits the canonical rendering resource', async t=>{
 const b=await browser(t);
 await b.mutate('resource.create',{id:'render_original',type:'webgl',name:'原始渲染资料',language:'javascript',content:'// 原始代码'});
 await b.mutate('block.add',{pageId:'preview_page',id:'render_instance',type:'webgl',resourceId:'render_original'});
 const section='[data-block="render_instance"]';
 const context=async selector=>{
  const point=await b.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center',behavior:'instant'});const r=el.getBoundingClientRect();return {x:r.x+8,y:r.y+8};})()`);
  for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'right',clickCount:1,...point});
 };
 await context(section);
 assert.equal(await b.evaluate(`document.querySelector('[data-context-action="toggle-page-edit"]')?.textContent.trim()`),'进入编辑');
 await b.click('[data-context-action="toggle-page-edit"]');
 assert.equal(await b.evaluate('WenShu.state().mode'),'edit');
 await b.doubleClick(section+' .webgl-toolbar');
 const wait=condition=>b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(${condition})resolve();else if(Date.now()-start>5000)reject(Error('Editor condition timed out'));else setTimeout(check,25);}check();})`);
 await wait(`document.querySelector('.webgl-editor[open]')`);
 assert.equal(await b.evaluate(`document.querySelector('[data-webgl-title]').value`),'原始渲染资料');
 await b.evaluate(`const editorSource=document.querySelector('[data-webgl-source]');editorSource.value='// 新版本';editorSource.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-webgl-save-as]').click();`);
 await b.evaluate(`const copyForm=document.querySelector('[data-webgl-copy-form]');copyForm.elements.name.value='副本资料';copyForm.requestSubmit();`);
 await wait(`document.querySelector('[data-webgl-save-state]').textContent.includes('已另存')`);
 const project=await b.call('project.get');
 assert.equal(project.resources.find(item=>item.id==='render_original').content,'// 原始代码');
 assert.equal(project.resources.find(item=>item.name==='副本资料').content,'// 新版本');
 assert.equal(project.pages.find(item=>item.id==='preview_page').blocks.find(item=>item.id==='render_instance').resourceId,'render_original');
 await b.click('[data-webgl-save]');
 await wait(`document.querySelector('[data-webgl-save-state]').textContent==='已保存'`);
 assert.equal((await b.call('project.get')).resources.find(item=>item.id==='render_original').content,'// 新版本');
 await b.click('[data-webgl-close]');
 await context(section);
 assert.equal(await b.evaluate(`document.querySelector('[data-context-action="toggle-page-edit"]')?.textContent.trim()`),'完成编辑');
 await b.click('[data-context-action="toggle-page-edit"]');
 assert.equal(await b.evaluate('WenShu.state().mode'),'read');
 assert.deepEqual(b.errors,[]);
});

live('material references keep the published GPU revision across a separate draft and ZIP restore', async t=>{
 const b=await browser(t);
 if(!await b.evaluate('(async()=>Boolean(await navigator.gpu?.requestAdapter()))()')){
  t.skip('Chromium has no WebGPU adapter');return;
 }
 const graph={version:1,title:'可复用红色材质',shading:'unlit',
  nodes:[{id:'red',type:'scalarParameter',name:'Red',value:1,x:60,y:60},
   {id:'color',type:'combine',outputType:'vec3',inputs:{x:{node:'red'}},x:270,y:60}],
  outputs:{emissive:{node:'color'}}};
 await b.mutate('resource.create',{id:'shared_material',type:'webgl',name:graph.title,language:'material',content:JSON.stringify({version:1,graph})});
 for(const [pageId,blockId] of [['material_page_a','material_block_a'],['material_page_b','material_block_b']]){
  await b.mutate('page.create',{id:pageId,title:pageId,blocks:[{type:'webgl',id:blockId,resourceId:'shared_material'}]});
 }
 const wait=(condition,label)=>b.evaluate(`new Promise((resolve,reject)=>{const started=Date.now();function check(){
  if(${condition})resolve(true);else if(Date.now()-started>12000)reject(Error(${JSON.stringify(label)}+'：'+
   [...document.querySelectorAll('[role=status]')].map(el=>el.textContent).filter(Boolean).join(' | ')));else setTimeout(check,30);
 }check();})`);
 const resource=async()=>JSON.parse((await b.call('project.get')).resources.find(item=>item.id==='shared_material').content);
 async function openEditor(pageId,blockId){
  await b.call('ui.navigate',{route:'page',pageId});
  await b.call('ui.mode.set',{mode:'edit'});
  await b.doubleClick(`[data-block="${blockId}"] .webgl-toolbar`);
  await wait(`document.querySelector('.material-editor-dialog[open]')&&document.querySelector('[data-material-preview-status]')?.textContent==='预览已更新'`,'等待真实材质编译');
 }
 async function liveBlock(pageId,blockId,revision){
  await b.call('ui.navigate',{route:'page',pageId});
  await b.call('ui.mode.set',{mode:'read'});
  const root=`[data-block="${blockId}"]`;
  await wait(`document.querySelector('${root} .webgl-status')?.textContent==='已发布 · 版本 ${revision}'`,'等待文档 GPU 预览');
  assert.deepEqual(await b.evaluate(`(()=>{const block=document.querySelector('${root}');return {
   gpu:!!block.querySelector('canvas')?.getContext('webgpu'),cover:!!block.querySelector('.material-stage img'),
   readerValue:block.querySelector('.material-reader-inputs input').value,
   editor:!!document.querySelector('.material-editor-dialog'),compiler:performance.getEntriesByType('resource').some(entry=>entry.name.endsWith('/material-compiler.js'))};})()`),
   {gpu:true,cover:false,readerValue:'1',editor:false,compiler:false});
 }

 await openEditor('material_page_a','material_block_a');
 assert.equal(await b.evaluate(`document.querySelector('[data-material-publish]').disabled`),false);
 await b.click('[data-material-publish]');
 await wait(`document.querySelector('[data-material-feedback]')?.textContent.startsWith('已发布')`,'等待发布和资产写入 IndexedDB');
 const first=await resource();
 assert.equal(first.published.revision,1);
 assert.match(first.published.artifactAssetId,/^a_[a-f0-9]{32}$/);
 assert.match(first.published.coverAssetId,/^a_[a-f0-9]{32}$/);
 await b.click('[data-material-close]');

 await openEditor('material_page_b','material_block_b');
 await b.evaluate(`(()=>{document.querySelector('[data-material-node="red"] [data-material-select]').click();
  const value=document.querySelector('[data-material-node-field="value"]');value.value='0.2';
  value.dispatchEvent(new Event('input',{bubbles:true}));value.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait(`document.querySelector('[data-material-preview-status]')?.textContent==='预览已更新'`,'等待草稿 GPU 预览');
 await b.click('[data-material-save]');
 await wait(`document.querySelector('[data-material-feedback]')?.textContent==='草稿已保存'`,'等待保存草稿');
 const draft=await resource();
 assert.equal(draft.graph.nodes.find(node=>node.id==='red').value,0.2);
 assert.deepEqual(draft.published,first.published);
 await b.click('[data-material-close]');

 await b.send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const request=GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice=async function(...args){const device=await request.apply(this,args);window.testMaterialDevice=device;return device;};})()`});
 await b.reload();
 await wait('window.WenShu?.state().projectId&&WenShu.state().projectOperationBusy===false','等待重新打开本地工程');
 await liveBlock('material_page_a','material_block_a',1);
 await liveBlock('material_page_b','material_block_b',1);
 await b.evaluate('window.testMaterialDevice.destroy()');
 await wait(`document.querySelector('[data-block="material_block_b"] .webgl-status')?.textContent.startsWith('WebGPU 设备丢失')`,
  '等待设备丢失后显示已发布封面');
 assert.equal(await b.evaluate(`(async()=>{const root=document.querySelector('[data-block="material_block_b"]');
  const cover=root.querySelector('.material-stage img');await cover.decode();
  return cover.naturalWidth>0&&!root.querySelector('canvas')&&root.querySelector('[data-material-action=pause]').disabled;})()`),true);

 const restored=await b.evaluate(`(async()=>{
  const state=WenShu.state();
  const {createLocalProjectRepository}=await import('/local-projects.js');
  const {prepareLocalBackup,readProjectBackup}=await import('/project-transfer.js');
  const repository=await createLocalProjectRepository({workspaceId:state.workspaceId});
  try{
   const original=await repository.exportBundle(state.projectId);
   const archive=await prepareLocalBackup(original);
   const clone=await repository.importBundle(await readProjectBackup(archive.blob),{name:'材质备份恢复'});
   const material=JSON.parse(clone.project.resources.find(item=>item.id==='shared_material').content);
   const {blob:artifact}=await repository.readAssetBlob(clone.id,material.published.artifactAssetId);
   const compiled=JSON.parse(await artifact.text());
   const {blob:cover}=await repository.readAssetBlob(clone.id,material.published.coverAssetId);
   const coverImage=await createImageBitmap(cover);
   const pixels=new OffscreenCanvas(coverImage.width,coverImage.height).getContext('2d');
   pixels.drawImage(coverImage,0,0);coverImage.close();
   const [r,g,b]=pixels.getImageData(pixels.canvas.width/2,pixels.canvas.height/2,1,1).data;
   return {id:clone.id,isolated:clone.id!==state.projectId,refs:clone.project.pages.flatMap(page=>page.blocks.filter(block=>block.resourceId==='shared_material')).length,
    artifact:material.published.artifactAssetId,wasm:compiled.wasm?.length>0,published:compiled.parameters[0].value,
    draft:material.graph.nodes.find(node=>node.id==='red').value,png:cover.type==='image/png'&&r>200&&g<30&&b<30};
  }finally{repository.close();}
 })()`);
 const {id:restoredId,...archive}=restored;
 assert.deepEqual(archive,{isolated:true,refs:2,artifact:first.published.artifactAssetId,wasm:true,published:1,draft:0.2,png:true});
 await b.evaluate(`document.querySelector('#sidebar [data-action="workspace"]').click()`);
 await wait(`document.querySelector('[data-local-open="${restoredId}"]')`,'等待恢复工程列入工作空间');
 await b.evaluate(`document.querySelector('[data-local-open="${restoredId}"]').click()`);
 await wait(`WenShu.state().projectId===${JSON.stringify(restoredId)}&&WenShu.state().projectOperationBusy===false`,'等待打开恢复工程');
 await liveBlock('material_page_b','material_block_b',1);

 await b.call('ui.navigate',{route:'home'});
 await b.evaluate(`Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true})`);
 await b.call('ui.navigate',{route:'page',pageId:'material_page_a'});
 await wait(`document.querySelector('[data-block="material_block_a"] .webgl-status')?.textContent==='此浏览器未提供 WebGPU'`,'等待缺少 WebGPU 时显示已发布封面');
 assert.equal(await b.evaluate(`(async()=>{const cover=document.querySelector('[data-block="material_block_a"] .material-stage img');
  await cover.decode();return cover.naturalWidth>0 && !document.querySelector('[data-block="material_block_a"] canvas');})()`),true);
 assert.deepEqual(b.errors,[]);
});

live('material GPU pixels distinguish sRGB conversion, tangent-space orientation and transparent face order',async t=>{
 const b=await browser(t);
 if(!await b.evaluate('(async()=>Boolean(await navigator.gpu?.requestAdapter()))()')){
  t.skip('Chromium has no WebGPU adapter');return;
 }
 const colors=await b.evaluate(`(async()=>{
  const {createMaterialPreview}=await import('/material-preview.js');
  const canvas=document.createElement('canvas');canvas.style.cssText='position:fixed;top:0;left:0;width:360px;height:240px';document.body.append(canvas);
  const images=new Map(),errors=[];
  for(const [key,color] of [['gray','rgb(128,128,128)'],['down','rgb(128,235,196)'],['up','rgb(128,20,196)']]){
   const image=new OffscreenCanvas(4,4);const ctx=image.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,4,4);
   images.set(key,await image.convertToBlob());
  }
  const preview=createMaterialPreview(canvas,{loadAsset:id=>images.get(id),onError:error=>errors.push(error.message)});
  preview.pause();
  async function pixel(graph){
   await preview.setGraph(graph);
   const image=await createImageBitmap(await preview.captureCover());
   const output=new OffscreenCanvas(image.width,image.height).getContext('2d');output.drawImage(image,0,0);image.close();
   return [...output.getImageData(output.canvas.width/2,output.canvas.height/2,1,1).data];
  }
  const sample=(assetId,colorSpace)=>({id:'texture',type:'textureSample',assetId,colorSpace});
  const texture=(space)=>({shading:'unlit',preview:{mesh:'plane'},nodes:[sample('gray',space)],outputs:{emissive:{node:'texture'}}});
  const normal=(id)=>({shading:'lit',preview:{mesh:'plane'},nodes:[sample(id,'normal'),{id:'neutral',type:'vec3',value:[0.42,0.47,0.52]}],outputs:{baseColor:{node:'neutral'},normal:{node:'texture'}}});
  const alpha={shading:'unlit',blend:'translucent',doubleSided:true,preview:{mesh:'sphere'},nodes:[
   {id:'uv',type:'uv'}, {id:'opacity',type:'scalar',value:0.5},
   {id:'color',type:'custom',language:'wgsl',inputTypes:{uv:'vec2'},outputType:'vec3',inputs:{uv:{node:'uv'}},
    code:'if (uv.x < 0.5) { return vec3f(1.0, 0.0, 0.0); } return vec3f(0.0, 0.0, 1.0);'}],
   outputs:{emissive:{node:'color'},opacity:{node:'opacity'}}};
  try {
   return {srgb:await pixel(texture('srgb')),linear:await pixel(texture('linear')),
    normalUp:await pixel(normal('up')),normalDown:await pixel(normal('down')),
    layered:await pixel(alpha),front:await pixel({...alpha,doubleSided:false}),errors};
  }finally{preview.dispose();canvas.remove();}
 })()`);
 assert.ok(colors.linear[0]-colors.srgb[0]>35,JSON.stringify(colors));
 assert.ok(colors.normalUp[0]-colors.normalDown[0]>25,JSON.stringify(colors));
 assert.ok(colors.layered[0]-colors.layered[2]>10,JSON.stringify(colors));
 assert.ok(colors.layered[2]-colors.front[2]>50,JSON.stringify(colors));
 assert.deepEqual(colors.errors,[]);
 assert.deepEqual(b.errors,[]);
});

live('equation dialog converts a selection, edits the right formula and inserts an adjustable plot', async t => {
  const b=await browser(t);
  const selector='[data-block="preview_markdown"] .markdown-body';
  const read=async()=> (await b.call('page.get',{pageId:'preview_page'})).blocks;
  await b.call('ui.mode.set',{mode:'edit'});
  await b.doubleClick(selector);
  await b.evaluate('document.activeElement.select()');
  await b.send('Input.insertText',{text:'长度 $x$，曲线 $x$。'});
  await b.evaluate('document.activeElement.blur()');
  await b.saved();
  await b.click(selector+' [data-md-equation="1"] .katex-html');
  const root='.equation-editor';
  const get=selector=>b.evaluate('document.querySelector('+JSON.stringify(root+' '+selector)+')?.value');
  assert.equal(await get('textarea'),'x');
  await b.evaluate('document.querySelector(".equation-editor textarea").select()');
  await b.send('Input.insertText',{text:'y = a \\sin(x) + b'});
  await b.evaluate('new Promise(resolve=>setTimeout(resolve,170))');
  await b.click(root+' input[type=checkbox]');
  assert.ok(await b.evaluate('!!document.querySelector(".equation-editor .formula-plot__curve")'));
  if(process.env.WENSHU_PLOT_SCREENSHOT_DIR){
    const {writeFile,mkdir}=await import('node:fs/promises');
    await mkdir(process.env.WENSHU_PLOT_SCREENSHOT_DIR,{recursive:true});
    const clip=await b.evaluate('(()=>{const {x,y,width,height}=document.querySelector(".equation-editor").getBoundingClientRect();return{x,y,width,height,scale:1}})()');
    const shot=await b.send('Page.captureScreenshot',{format:'png',clip});
    await writeFile(path.join(process.env.WENSHU_PLOT_SCREENSHOT_DIR,'equation.png'),Buffer.from(shot.data,'base64'));
  }
  await b.click(root+' [data-accept]');
  await b.saved();
  const blocks=await read();
  assert.equal(blocks[1].content,'长度 $x$，曲线 $y = a \\sin(x) + b$。');
  assert.equal(blocks[2].type,'plot');
  assert.deepEqual(blocks[2].plot.parameters.map(p=>p.name),['a','b']);
  await b.editBlock('preview_markdown');
  await b.evaluate('document.activeElement.select();document.querySelector("[data-format=math]").click()');
  await b.evaluate(`(()=>{const input=document.querySelector('.equation-editor textarea');input.select();const clip=new DataTransfer();clip.setData('text/plain','~~~asciimath\\nsqrt(x^2+1)\\n~~~');input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:clip,cancelable:true}));})()`);
  assert.equal(await get('select'),'ascii');
  await b.click(root+' [data-convert]');
  assert.match(await get('textarea'),/\\sqrt/);
  assert.equal(await b.evaluate('document.querySelector(".eq-graph").hidden'),false);
  await b.click(root+' [data-cancel]');
  await b.evaluate('document.activeElement.blur()');
  await b.saved();
  assert.equal((await read())[1].content,blocks[1].content);
  await b.editBlock('preview_markdown');
  await b.evaluate('document.activeElement.select()');
  await b.send('Input.insertText',{text:'第x2段'});
  await b.evaluate('document.activeElement.setSelectionRange(1,2)');
  await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'=',code:'Equal',modifiers:1,windowsVirtualKeyCode:187});
  await b.saved();
  assert.equal(await get('textarea'),'x');
  await b.click(root+' [data-accept]');
  await b.evaluate('document.activeElement.blur()');
  await b.saved();
  assert.equal((await read())[1].content,'第\\(x\\)2段');
  assert.equal(await b.evaluate('document.querySelectorAll(".markdown-body [data-md-equation]").length'),1);
  assert.deepEqual(b.errors,[]);
});

live('editing a Markdown formula saves the source and renders it when focus leaves', async t => {
  const b = await browser(t);
  const selector = '[data-block="preview_markdown"] .markdown-body';
  // The first 40px should hit the prose. A click on the rendered radical opens
  // its own dialog, covered separately above.
  const text = '向量的长度为 $\\sqrt{x_1^2+x_2^2}$';
  await b.call('ui.mode.set', { mode: 'edit' });
  await b.doubleClick(selector);
  await b.evaluate('document.activeElement.select()');
  await b.send('Input.insertText', { text });
  await b.evaluate('document.activeElement.blur()');
  await b.saved();
  assert.equal((await b.call('page.get', { pageId: 'preview_page' })).blocks[1].content, text);
  assert.equal(await b.evaluate(`!!document.querySelector('${selector} .katex msqrt')`), true);
  await b.doubleClick(selector);
  assert.equal(await b.evaluate('document.activeElement.textContent'), text);
  assert.equal(await b.evaluate('document.activeElement.matches("[contenteditable=true]")'),true);
  await b.evaluate('document.activeElement.blur()');
  await b.saved();
  await b.viewport(390,810);
  await b.call('ui.editor.panel.set',{expanded:false});
  await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:380,y:10});
  await b.evaluate(`document.querySelector('${selector} .katex-html').scrollIntoView({block:'center',behavior:'instant'});Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{})))`);
  const touch=await b.evaluate(`(()=>{const el=document.querySelector('${selector} .katex-html'),r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {at:!!hit?.closest('[data-md-equation]'),rect:r.toJSON(),hit:hit?.outerHTML.slice(0,140)};})()`);
  assert.ok(touch.at,JSON.stringify(touch));
  await b.click(selector+' .katex-html');
  const root='.equation-editor';
  assert.equal(await b.evaluate('document.querySelector(".equation-editor textarea").value'),'\\sqrt{x_1^2+x_2^2}');
  assert.equal(await b.evaluate('(()=>{const dialog=document.querySelector(".equation-editor");return dialog.scrollWidth<=dialog.clientWidth&&dialog.getBoundingClientRect().width<=innerWidth})()'),true);
  await b.evaluate('document.activeElement.select()');
  await b.send('Input.insertText',{text:'\\frac{'});
  await b.evaluate('new Promise(resolve=>setTimeout(resolve,180))');
  assert.equal(await b.evaluate('document.querySelector(".equation-editor [data-accept]").disabled'),true);
  await b.evaluate('document.activeElement.select()');
  await b.send('Input.insertText',{text:'\\frac{x}{2}'});
  await b.click(root+' [data-equation-mode=block]');
  assert.equal(await b.evaluate('document.querySelector(".equation-editor textarea")?.value'),'\\frac{x}{2}');
  assert.equal(await b.evaluate('document.querySelector(".equation-editor [data-equation-mode=block]")?.getAttribute("aria-pressed")'),'true');
  await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',modifiers:2,windowsVirtualKeyCode:13});
  assert.equal(await b.evaluate('!!document.querySelector(".equation-editor")'),false);
  assert.equal(await b.evaluate('document.activeElement.value??document.activeElement.tagName'),'向量的长度为 \n\n$$\n\\frac{x}{2}\n$$');
  await b.evaluate('document.activeElement.blur()');
  await b.saved();
  assert.equal((await b.call('page.get',{pageId:'preview_page'})).blocks[1].content,'向量的长度为 \n\n$$\n\\frac{x}{2}\n$$');
  assert.equal(await b.evaluate('!!document.querySelector(".markdown-body .katex-display mfrac")'),true);
  assert.deepEqual(b.errors,[]);
});

live('page body double-click edits text and a held mouse moves the whole component', async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});
 await b.doubleClick('[data-block="preview_markdown"] .markdown-body');
 assert.equal(await b.evaluate(`document.activeElement.matches('[data-block="preview_markdown"] .inline-block-editor [contenteditable=true]')`),true);
 assert.equal(await b.evaluate(`!!document.querySelector('.component-rail [data-block-field="content"]')`),false);
 await b.evaluate('document.activeElement.select()');
 await b.send('Input.insertText',{text:'**正文直接更新**'});
 assert.equal(await b.evaluate(`(()=>{const text=document.querySelector('[data-block="preview_markdown"] .md-edit-surface strong');return !document.querySelector('[data-block="preview_markdown"] .block-content').getClientRects().length&&!!text?.getClientRects().length&&text.textContent==='正文直接更新';})()`),true);
 await b.evaluate('document.activeElement.blur()');
 await b.saved();
 assert.equal((await b.call('page.get',{pageId:'preview_page'})).blocks[1].content,'**正文直接更新**');
 const {from,to}=await b.evaluate(`(()=>{
  document.querySelector('#main-content').scrollTop=0;
  const a=document.querySelector('[data-block="preview_markdown"] .block-content').getBoundingClientRect();
  const b=document.querySelector('[data-block="preview_heading"]').getBoundingClientRect();
  return {from:{x:a.left+a.width/2,y:a.top+a.height/2},to:{x:b.left+b.width/2,y:b.top+2}};
 })()`);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...from});
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...to});
 assert.equal(await b.evaluate(`document.querySelector('.is-placement-source')?.dataset.block`),'preview_markdown');
 assert.equal(await b.evaluate(`document.querySelector('.component-drop-indicator')?.dataset.kind`),'line');
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...to});
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){if((await WenShu.call('page.get',{pageId:'preview_page'})).blocks[0].id==='preview_markdown')resolve();else if(Date.now()-start>5000)reject(Error('Block move did not save'));else setTimeout(check,25);}check();})`);
 assert.deepEqual(b.errors,[]);
});

live('homepage double-click opens a referenced rendering source and finishes through the home draft', async t=>{
 const b=await browser(t);
 await b.mutate('resource.create',{id:'render_home',type:'webgl',name:'首页引用渲染',language:'javascript',content:'// 原始代码'});
 await b.mutate('home.module.add',{id:'render_module',type:'content',block:{type:'webgl',resourceId:'render_home',caption:'首页显示标题'}});
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 await b.doubleClick('[data-home-module="render_module"] .webgl-toolbar');
 const wait=condition=>b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(${condition})resolve();else if(Date.now()-start>5000)reject(Error('Home editor condition timed out'));else setTimeout(check,25);}check();})`);
 await wait(`document.querySelector('.webgl-editor[open]')`);
 assert.equal(await b.evaluate(`document.querySelector('[data-webgl-title]').value`),'首页引用渲染');
 await b.evaluate(`const titleField=document.querySelector('[data-webgl-title]');titleField.value='首页新名称';titleField.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-webgl-save]').click();`);
 await wait(`document.querySelector('[data-webgl-save-state]').textContent==='已保存'`);
 assert.equal((await b.call('project.get')).resources.find(item=>item.id==='render_home').name,'首页引用渲染');
 await b.click('[data-webgl-close]');
 await b.evaluate(`document.querySelector('[data-home-module="render_module"]').dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));`);
 assert.equal(await b.evaluate(`document.querySelector('[data-context-action="toggle-page-edit"]')?.textContent.trim()`),'完成编辑');
 await b.click('[data-context-action="toggle-page-edit"]');
 await wait('!WenShu.state().homeEditing');
 const project=await b.call('project.get');
 assert.equal(project.resources.find(item=>item.id==='render_home').name,'首页新名称');
 assert.equal(project.home.modules.find(item=>item.id==='render_module').block.caption,'首页显示标题');
 assert.deepEqual(b.errors,[]);
});

live('page double-click opens media and focuses the settings for empty and linked components', async t=>{
 const b=await browser(t);
 await b.mutate('page.create',{id:'preview_link_target',title:'链接目的地',blocks:[]});
 await b.mutate('block.add',{pageId:'preview_page',id:'preview_link',type:'pageLink'});
 await b.mutate('block.update',{pageId:'preview_page',blockId:'preview_link',patch:{pageId:'preview_link_target'}});
 await b.mutate('block.add',{pageId:'preview_page',id:'preview_blank_plot',type:'plot',unconfigured:true});
 await b.call('ui.mode.set',{mode:'edit'});
 await b.doubleClick('[data-block="preview_image"] img');
 assert.equal(await b.evaluate(`!!document.querySelector('#wiki-modal[open] #media-url')`),true);
 await b.evaluate(`document.querySelector('#wiki-modal').close()`);
 await b.doubleClick('[data-block="preview_blank_plot"] .block-content');
 assert.equal(await b.evaluate(`document.activeElement.matches('[data-block-source] select')`),true);
 await b.doubleClick('[data-block="preview_link"] .block-content');
 assert.equal(await b.evaluate(`document.activeElement.matches('[data-block-prop="pageId"]')`),true);
 assert.equal(await b.evaluate('WenShu.state().pageId'),'preview_page');
 assert.deepEqual(b.errors,[]);
});

live('homepage text edits stay in the home draft until the homepage is saved', async t=>{
 const b=await browser(t);
 await b.mutate('home.module.add',{id:'inline_home',type:'content',block:{type:'heading',content:'首页旧标题'}});
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 await b.doubleClick('[data-home-module="inline_home"] .home-module-body');
 assert.equal(await b.evaluate(`document.activeElement.matches('[data-home-module="inline_home"] textarea.inline-block-editor')`),true);
 await b.evaluate('document.activeElement.select()');
 await b.send('Input.insertText',{text:'首页直接修改'});
 await b.evaluate('document.activeElement.blur()');
 assert.equal(await b.evaluate(`document.querySelector('[data-home-module="inline_home"] .home-module-body').textContent.trim()`),'首页直接修改');
 assert.equal((await b.call('project.get')).home.modules.find(module=>module.id==='inline_home').block.content,'首页旧标题');
 await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 await undoKey(b);
 assert.equal((await b.call('ui.home.get')).draft.value.modules.find(module=>module.id==='inline_home').block.content,'首页旧标题');
 await undoKey(b,true);
 assert.equal((await b.call('ui.home.get')).draft.value.modules.find(module=>module.id==='inline_home').block.content,'首页直接修改');
 await b.evaluate(`document.querySelector('[data-home-command="save"]').click()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){
   if((await WenShu.call('project.get')).home.modules.find(module=>module.id==='inline_home').block.content==='首页直接修改')resolve();
   else if(Date.now()-start>5000)reject(Error('Homepage edits were not saved'));else setTimeout(check,25);
 }check();})`);
 assert.deepEqual(b.errors,[]);
});

live('relationship graphs are created from resources and inserted into the current page', async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'b',code:'KeyB',windowsVirtualKeyCode:66});
 await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'b',code:'KeyB',windowsVirtualKeyCode:66});
 await b.evaluate(`document.querySelector('[data-resource-create="graph"]').click()`);
 await b.evaluate(`(()=>{const form=document.querySelector('#new-resource-form');form.elements.name.value='从资料创建的关系图';form.requestSubmit();})()`);
 const docId=await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  const item=[...document.querySelectorAll('dialog[open] [data-resource-item]')].find(el=>el.textContent.includes('从资料创建的关系图'));
  if(item?.querySelector('[data-resource-insert]')){item.querySelector('[data-resource-insert]').click();resolve(item.dataset.resourceItem.slice(4));}
  else if(Date.now()-start>5000)reject(Error('New graph is missing from the resource dialog'));else setTimeout(check,25);
 }check();})`);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  if(document.querySelector('[data-diagram-doc="${docId}"] .embedded-graph'))resolve();
  else if(Date.now()-start>5000)reject(Error('Graph was not embedded'));else setTimeout(check,25);
 }check();})`);
 const project=await b.call('project.get');
 assert.equal(project.pages.some(page=>page.kind==='graph'||page.title==='从资料创建的关系图'),false);
 assert.ok(project.pages.find(page=>page.id==='preview_page').blocks.some(block=>block.docId===docId));
 assert.deepEqual(b.errors,[]);
});

live('graph toolbar and mouse gestures save the bend and reconnect either endpoint', async t=>{
 const b=await browser(t);
 const node=(id,x,y)=>({id,label:id,x,y,width:140,height:60,shape:'rect',color:'mint'});
 await b.mutate('document.create',{id:'routing_graph',name:'走向测试',graph:{direction:'LR',groups:[{id:'frame',label:'边界',color:'slate',nodeIds:['a'],frame:{x:-35,y:-80,width:330,height:180}}],
  nodes:[node('a',0,0),node('b',400,0),node('c',0,200),node('d',400,200)],
  edges:[{id:'e',source:'a',target:'b',sourcePort:'right',targetPort:'left',label:'',style:'solid',direction:'forward'}],
 }});
 const {projectId}=await b.evaluate('WenShu.state()');
 await b.send('Page.navigate',{url:`http://127.0.0.1:${b.app.port}/graph.html?local=${projectId}&doc=routing_graph`});
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  if(window.WenShu?.state().documentId==='routing_graph')resolve();
  else if(Date.now()-start>8000)reject(Error('Graph editor did not load'));else setTimeout(check,25);
 }check();})`);
 const point=selector=>b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 const drag=async(from,to)=>{
  await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...from});
  await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...to});
  await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...to});
 };
 const choose=type=>b.evaluate(`(()=>{const control=document.querySelector('#edge-line-type');control.value=${JSON.stringify(type)};control.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 const edge=async()=>(await b.call('graph.get')).graph.edges[0];
 await b.click('[data-edge="e"] .edge-hit');
 assert.equal(await b.evaluate('document.querySelector(".edge-line-type").hidden'),false);
 await choose('straight');
 assert.equal((await edge()).lineType,'straight');
 const middle=await b.evaluate(`(()=>{
  const path=document.querySelector('[data-edge="e"] .edge-hit');
  const position=path.getPointAtLength(path.getTotalLength()*.6).matrixTransform(path.getScreenCTM());
  return {x:position.x,y:position.y};
 })()`);
 await drag(middle,{x:middle.x+20,y:middle.y+68});
 assert.equal((await edge()).lineType,'straight','dragging the line itself only selects');
 await choose('curve');
 const untouched=await edge();
 await drag(middle,{x:middle.x+20,y:middle.y+68});
 assert.deepEqual(await edge(),untouched);
 const curveStart=await point('[data-route-segment="0"]'),bendTarget={x:curveStart.x+5,y:curveStart.y-38};
 const pathData=()=>b.evaluate(`document.querySelector('[data-edge="e"] .edge-line').getAttribute('d')`);
 const before=await pathData();
 await drag(curveStart,bendTarget);
 const first=await pathData();
 assert.equal((first.match(/ C /g)||[]).length,2);
 assert.equal((await edge()).curveControls.length,5);
 assert.deepEqual((await edge()).waypoints,[]);
 const offMidpoint=await b.evaluate(`(()=>{
  const path=document.querySelector('[data-edge="e"] .edge-hit'),goal=${JSON.stringify(bendTarget)},length=path.getTotalLength();
  return Math.min(...Array.from({length:201},(_,i)=>{const p=path.getPointAtLength(length*i/200).matrixTransform(path.getScreenCTM());return Math.hypot(p.x-goal.x,p.y-goal.y);}));
 })()`);
 assert.ok(offMidpoint<4,'the edited curve passes through the actual drop point');
 const secondGrab=await point('[data-route-segment="1"]');
 await drag(secondGrab,{x:secondGrab.x-6,y:secondGrab.y+34});
 const second=await pathData();
 assert.equal((second.match(/ C /g)||[]).length,2);
 assert.deepEqual(second.split(' ').slice(0,3),before.split(' ').slice(0,3));
 assert.deepEqual(second.split(' ').slice(-2),before.split(' ').slice(-2));
 assert.equal(second.split(' C ')[1],first.split(' C ')[1]);
 assert.notEqual(second.split(' C ')[2],first.split(' C ')[2]);
 assert.deepEqual((await edge()).waypoints,[]);
 assert.equal(await b.evaluate(`getComputedStyle(document.querySelector('.node[data-node="a"] .port')).pointerEvents`),'none');
 await drag(await point('[data-endpoint="source"]'),await point('.node[data-node="c"] .node-body'));
 await drag(await point('[data-endpoint="target"]'),await point('.node[data-node="d"] .node-body'));
 const saved=await edge();
 assert.equal(saved.source,'c');assert.equal(saved.target,'d');assert.equal(saved.lineType,'curve');
 assert.equal(saved.curveControls.length,5);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(window.WenShu?.state().status==='local')resolve();else if(Date.now()-start>5000)reject(Error('Graph did not save'));else setTimeout(check,25);}check();})`);
 await b.reload();
 await b.evaluate(`new Promise(resolve=>{function check(){if(window.WenShu?.state().documentId==='routing_graph')resolve();else setTimeout(check,25);}check();})`);
 assert.deepEqual(await edge(),saved);
 const world=(x,y)=>b.evaluate(`(()=>{const point=new DOMPoint(${x},${y}).matrixTransform(document.querySelector('.world').getScreenCTM());return {x:point.x,y:point.y};})()`);
 const right=await point('[data-group="frame"] [data-group-resize="e"]');
 await drag(right,{x:right.x+42,y:right.y});
 const group=async()=>(await b.call('graph.get')).graph.groups[0];
 const resized=await group();
 assert.ok(resized.frame.width>330);
 const inside=await world(167,-62);
 for(const clickCount of [1,2]){
  await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount,...inside});
  await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount,...inside});
 }
 const added=(await group()).nodeIds.find(id=>id!=='a');assert.ok(added,'a newly drawn node joins the containing group');
 await drag(await point(`.node[data-node="${added}"] .node-body`),await world(470,135));
 assert.deepEqual(await group(),resized,'moving the node away removes its membership and leaves the frame sized as before');
 assert.deepEqual(b.errors,[]);
});

live('project media can be reused and an unreferenced local upload is offered for cleanup',async t=>{
 const b=await browser(t);
 await b.mutate('page.create',{id:'media_home',title:'源文件页面',blocks:[
  {id:'cleanup_image',type:'image',caption:'用于清理验收的图片'},
  {id:'cleanup_video',type:'video',url:'https://example.invalid/direct.mp4',caption:'用于分类验收的视频'},
 ]});
 await b.call('ui.navigate',{route:'page',pageId:'media_home'});await b.call('ui.mode.set',{mode:'edit'});
 await b.call('ui.block.select',{blockId:'cleanup_image'});
 await b.evaluate(`(()=>{
  document.querySelector('[data-media-block="cleanup_image"]').click();
  const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
  const data=new DataTransfer();data.items.add(new File([png],'cleanup.png',{type:'image/png'}));
  document.querySelector('.upload-zone').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));
 })()`);
 const id=await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){
  const image=(await WenShu.call('page.get',{pageId:'media_home'})).blocks.find(item=>item.id==='cleanup_image');
  if(image.assetId&&WenShu.state().status==='local')resolve(image.assetId);
  else if(Date.now()-start>6000)reject(Error('Upload did not save'));else setTimeout(check,25);
 }check();})`);
 await b.call('ui.navigate',{route:'page',pageId:'preview_page'});
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'b',code:'KeyB',windowsVirtualKeyCode:66});
 await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'b',code:'KeyB',windowsVirtualKeyCode:66});
 await b.evaluate(`document.querySelector('[data-resource-category="video"]').click()`);
 assert.equal(await b.evaluate(`document.querySelector('dialog[open] [data-kind="video"]')?.textContent.includes('用于分类验收的视频')`),true);
 await b.evaluate(`document.querySelector('[data-resource-category="image"]').click()`);
 await b.evaluate(`[...document.querySelectorAll('dialog[open] [data-kind="image"]')].find(el=>el.textContent.includes('用于清理验收的图片')).querySelector('[data-resource-insert]').click()`);
 const reference=await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){
   const image=(await WenShu.call('page.get',{pageId:'preview_page'})).blocks.find(item=>item.assetId===${JSON.stringify(id)});
   if(image&&WenShu.state().status==='local'&&!document.querySelector('dialog[open]'))resolve(image);
   else if(Date.now()-start>5000)reject(Error('Reuse did not save'));else setTimeout(check,25);
 }check();})`);
 assert.equal(reference.url,`local-asset:${id}`);
 await b.mutate('block.remove',{pageId:'preview_page',blockId:reference.id});
 await b.mutate('page.archive',{pageId:'media_home'});
 await b.call('ui.navigate',{route:'trash'});
 await b.evaluate(`document.querySelector('[data-purge-page="media_home"]').click();document.querySelector('#trash-delete-form').requestSubmit()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  if(document.querySelector('#unused-media-form'))resolve();
  else if(Date.now()-start>5000)reject(Error('Cleanup prompt did not appear'));else setTimeout(check,25);
 }check();})`);
 await b.evaluate(`document.querySelector('#unused-media-form').requestSubmit()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  if(!document.querySelector('dialog[open]'))resolve();
  else if(Date.now()-start>5000)reject(Error(document.querySelector('#unused-media-form .form-error')?.textContent||'Cleanup did not complete'));else setTimeout(check,25);
 }check();})`);
 const assetExists=await b.evaluate(`(async()=>{const state=WenShu.state(),{createLocalProjectRepository}=await import('/local-projects.js');const repo=await createLocalProjectRepository({workspaceId:state.workspaceId});try{return (await repo.exportBundle(state.projectId)).assets.some(asset=>asset.id===${JSON.stringify(id)});}finally{repo.close();}})()`);
 assert.equal(assetExists,false);
 assert.deepEqual(b.errors,[]);
});

live('smart paragraph and list indentation preserves preview, IME, undo and saved Markdown', async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});await b.editBlock('preview_markdown');
 await b.evaluate(`(()=>{const input=document.querySelector('[data-smart-text]');input.focus();input.value='正文';input.setSelectionRange(2,2);input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await b.evaluate(`document.querySelector('[data-text-indent="1"]').click()`);
 assert.equal(await b.evaluate(`document.querySelector('[data-smart-text]').value`),'　　正文');
 assert.equal(await b.evaluate(`document.querySelector('[data-block="preview_markdown"] .markdown-body p').textContent`),'　　正文');
 await b.evaluate(`document.querySelector('[data-smart-text]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
 assert.equal(await b.evaluate(`document.querySelector('[data-smart-text]').value`),'　　正文\n\n　　');
 await b.send('Input.insertText',{text:'第二段'});
 await b.evaluate(`document.querySelector('[data-smart-text]').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}))`);
 assert.equal(await b.evaluate(`document.querySelector('[data-smart-text]').value`),'　　正文\n\n第二段');
 const ime=await b.evaluate(`(()=>{const input=document.querySelector('[data-smart-text]'),before=input.value,event=new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true});input.dispatchEvent(event);return {same:input.value===before,prevented:event.defaultPrevented};})()`);
 assert.deepEqual(ime,{same:true,prevented:false});
 await b.evaluate(`document.activeElement.blur()`);await b.saved();
 const page=await b.call('page.get',{pageId:'preview_page'});assert.equal(page.blocks.find(block=>block.id==='preview_markdown').content,'　　正文\n\n第二段');
 await b.editBlock('preview_markdown');
 await b.evaluate(`(()=>{const input=document.querySelector('[data-smart-text]');input.focus();input.value='1. 待办';input.setSelectionRange(5,5);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));})()`);
 assert.equal(await b.evaluate(`document.querySelector('[data-smart-text]').value`),'1. 待办\n2. ');
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:2});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:2});
 assert.equal(await b.evaluate(`document.querySelector('[data-smart-text]').value`),'1. 待办');
 assert.deepEqual(b.errors,[]);
});

live('one click on a spreadsheet header margin in a reading page opens its editable workbook',async t=>{
 const b=await browser(t);
 await b.mutate('page.create',{id:'sheet_title_page',title:'单击表格',blocks:[{id:'sheet_title_block',type:'spreadsheet',workbook:createWorkbook()}]});
 await b.call('ui.navigate',{route:'page',pageId:'sheet_title_page'});await b.call('ui.mode.set',{mode:'read'});
 const point=await b.evaluate(`(()=>{const r=document.querySelector('.ws-view-toolbar').getBoundingClientRect();return {x:r.x+4,y:r.y+r.height/2};})()`);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(document.querySelector('.ws-editor-dialog'))resolve();else if(Date.now()-start>5000)reject(Error('Spreadsheet title did not open editor'));else setTimeout(check,20);}check();})`);
 // The public workbook barrier waits for the real advanced editor's ready promise.
 const initial=await b.evaluate(`WenShuSpreadsheets.getWorkbook()`),sheetId=initial.sheets[0].id;
 assert.equal(await b.evaluate(`document.querySelector('.ws-editor-dialog iframe')?.contentDocument.querySelectorAll('canvas').length>0`),true,'the offline runtime renders an editable grid');
 assert.equal(await b.evaluate(`document.querySelector('.ws-editor-dialog [data-ws-action="save"]').disabled`),false);
 const grid=await b.evaluate(`(()=>{
  const frame=document.querySelector('.ws-editor-frame'),rect=frame.getBoundingClientRect();
  const box=[...frame.contentDocument.querySelectorAll('canvas')].map(el=>el.getBoundingClientRect()).sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  return {x:rect.left+box.left+205,y:rect.top+box.top+101};
 })()`);
 for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'right',clickCount:1,...grid});
 await b.evaluate(`new Promise((resolve,reject)=>{const end=Date.now()+4000;function check(){
  const text=document.querySelector('.ws-editor-frame').contentDocument.body.innerText;
  if(text.includes('刷新页面')&&text.includes('复制'))resolve();else if(Date.now()>end)reject(Error(text.slice(-500)));else setTimeout(check,20);
 }check();})`);
 for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape'});
 await b.evaluate(`WenShuSpreadsheets.editWorkbook(workbook=>workbook.getActiveSheet().setName('项目计划'))`);
 await b.evaluate(`WenShuSpreadsheets.save()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){const page=await window.WenShu.call('page.get',{pageId:'sheet_title_page'});if(page.blocks[0].workbook.sheets[0].name==='项目计划')resolve();else if(Date.now()-start>5000)reject(Error('Workbook rename was not saved'));else setTimeout(check,20);}check();})`);
 await b.evaluate(`document.querySelector('.ws-editor-dialog [data-ws-action="close"]').click()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(!document.querySelector('.ws-editor-dialog'))resolve();else if(Date.now()-start>5000)reject(Error('Spreadsheet editor did not close'));else setTimeout(check,20);}check();})`);
 await b.click('.ws-view-toolbar');
 await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(document.querySelector('.ws-editor-dialog'))resolve();else if(Date.now()-start>5000)reject(Error('Spreadsheet title did not reopen editor'));else setTimeout(check,20);}check();})`);
 const reopened=await b.evaluate(`WenShuSpreadsheets.getWorkbook()`);
 assert.equal(reopened.sheets[0].name,'项目计划','reopening retains the renamed worksheet');
 assert.equal(await b.evaluate(`document.querySelector('.ws-editor-dialog [data-ws-action="save"]').disabled`),false,'the reopened workbook remains editable');
 await b.evaluate(`WenShuSpreadsheets.writeRange(${JSON.stringify(sheetId)},'A1',[['重开后仍可编辑']])`);
 await b.evaluate(`WenShuSpreadsheets.save()`);
 assert.equal((await b.call('page.get',{pageId:'sheet_title_page'})).blocks[0].workbook.sheets[0].cells.A1.value,'重开后仍可编辑');
 const revision=await b.evaluate('WenShu.state().revision');
 assert.equal(await b.evaluate('document.querySelectorAll(".ws-editor-dialog .author-toggle").length'),1);
 assert.equal(await b.evaluate('!!document.querySelector(".ws-editor-dialog .author-panel")'),false);
 await b.viewport(390,810);
 assert.equal(await b.evaluate(`[...document.querySelectorAll('.ws-editor-dialog .ws-editor-header button')].every(el=>{
   const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===el;
 })`),true);
 await b.click('.ws-editor-dialog .author-toggle');
 assert.deepEqual(await b.evaluate(`[...document.querySelectorAll('.ws-editor-dialog .author-row')].map(row=>row.textContent)`),['项目计划 · A1测试重开后仍可编辑']);
 await b.click('.ws-editor-dialog .author-search');
 assert.equal(await b.evaluate('document.activeElement.matches(".author-search")'),true);
 for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 assert.equal(await b.evaluate('document.querySelector(".ws-editor-dialog[open] .author-toggle")?.getAttribute("aria-expanded")'),'false');
 assert.equal(await b.evaluate('WenShu.state().revision'),revision);
 await b.evaluate(`document.querySelector('.ws-editor-dialog [data-ws-action="close"]').click()`);
 assert.deepEqual(b.errors,[]);
});

async function browser(t) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-editor-preview-'));
  let app, child, cdp;
  t.after(async () => {
    cdp?.close(); await child?.dispose(); await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  app = await createApp({ dataDir, host: '127.0.0.1', port: 0 });
  child = await launchChromium({ executable, noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  cdp = await connectCDP(child.webSocketUrl, { timeoutMs: 20000 });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (name, params) => cdp.send(name, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (value, id) => { if (id === sessionId) errors.push(value.exceptionDetails); });
  await send('Runtime.enable'); await send('Page.enable');await useTestNickname(send);
  const viewport = (width, height = 1000) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await viewport(1440);
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const route=await localDemoRoute(send,evaluate,app);
  await send('Page.navigate',{url:'http://127.0.0.1:'+app.port+route});
  await evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){const state=window.WenShu?.state();if(state?.projectId&&state.projectOperationBusy===false)resolve();else if(Date.now()-start>10000)reject(Error('Bridge not ready for fixture writes'));else setTimeout(check,30);}check();})`);
  const call = (action, args = {}, options = {}) => evaluate(`window.WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
  const mutate = async (action, args) => call(action, args, { expectedRevision: (await evaluate('window.WenShu.state()')).revision });
  const saved = () => evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){try{const current=window.WenShu.state(),drafts=Object.values(await window.WenShu.call('ui.drafts.get'));if(current.status==='local-unsaved'||drafts.some(d=>d.conflict))throw Error('Preview draft could not be saved: '+JSON.stringify({status:current.status,drafts}));if(current.status==='local'&&!drafts.length)resolve();else if(Date.now()-start>5000)throw Error('Preview save acknowledgement timed out');else setTimeout(check,20);}catch(error){reject(error);}}check();})`);
  const click = async selector => {
    const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
    await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  };
  await mutate('document.create', { id: 'preview_graph', name: 'Review flow', template: 'dag' });
  await mutate('page.create', {
    id: 'preview_page', title: '页面排布核对', summary: '保持标题、摘要、正文与图表的阅读尺寸。', icon: '🧩', tags: ['核对'],
    blocks: [
      { id: 'preview_heading', type: 'heading', level: 2, content: '章节标题' },
      { id: 'preview_markdown', type: 'markdown', content: '**正文粗体**与普通文字。\n\n- 第一项\n- 第二项\n\n|字段|值|\n|-|-|\n|状态|可见|' },
      { id: 'preview_callout', type: 'callout', span: 6, tone: 'info', content: '说明中的 **重点**。' },
      { id: 'preview_code', type: 'code', span: 6, language: 'js', content: 'const ready = true;\nconsole.log(ready);' },
      { id: 'preview_image', type: 'image', span: 6, url: '/assets/knowledge-overview.png', caption: '图片说明', alt: '知识图' },
      { id: 'preview_graph_block', type: 'diagram', span: 6, docId: 'preview_graph', caption: '关系图' },
      { id: 'preview_empty', type: 'markdown', content: '' },
    ],
  });
  await call('ui.navigate', { route: 'page', pageId: 'preview_page' });
  await evaluate(`Promise.all([...document.querySelectorAll('.wiki-block img')].map(img=>img.decode().catch(()=>{})))`);
  const reload = async (trigger = () => send('Page.reload', {})) => {
    let stop, timer;
    const loaded = new Promise((resolve, reject) => {
      stop = cdp.on('Page.loadEventFired', (_, id) => { if (id === sessionId) resolve(); });
      timer = setTimeout(() => reject(Error('Reload did not finish')), 10000);
    });
    try { await trigger(); await loaded; } finally { stop(); clearTimeout(timer); }
  };
  const doubleClick = async selector => {
    const point = await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center',behavior:'instant'});const r=el.getBoundingClientRect();return {x:r.x+Math.min(r.width/2,40),y:r.y+Math.min(r.height/2,16)};})()`);
    for(const clickCount of [1,2]){
      await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount,...point});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount,...point});
    }
  };
  const editBlock=id=>evaluate(`document.querySelector('[data-block="${id}"] [data-block-action="edit-text"]').click()`);
  return { app, call, mutate, evaluate, send, sendTo:(name,params,id)=>cdp.send(name,params,id),
    onPrompt:handler=>cdp.on('Page.javascriptDialogOpening',(event,id)=>{if(id===sessionId)void send('Page.handleJavaScriptDialog',{accept:handler(event)});}),
    onFetch: handler=>cdp.on('Fetch.requestPaused',(event,id)=>{if(id===sessionId)void handler(event).catch(error=>errors.push(error));}),
    viewport, reload, click, doubleClick, editBlock, saved, errors };
}

const geometry = `(()=>{const main=document.querySelector('.article-main'),origin=main.getBoundingClientRect();return [...document.querySelectorAll('.article-header,.article-icon,.article-title,.article-summary,.article-tags,.wiki-block,.wiki-block>.block-content,.article-bottom')].map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {key:el.dataset.block||el.className,x:r.x-origin.x,y:r.y-origin.y,width:r.width,height:r.height,fontSize:s.fontSize,lineHeight:s.lineHeight};});})()`;
function sameGeometry(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label}: same rendered elements`);
  actual.forEach((item, i) => {
    assert.equal(item.key, expected[i].key, `${label}: element ${i}`);
    for (const metric of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(item[metric] - expected[i][metric]) < 0.1, `${label}: ${item.key} ${metric}: ${item[metric]} vs ${expected[i][metric]}`);
    assert.equal(item.fontSize, expected[i].fontSize, `${label}: ${item.key} font`);
    assert.equal(item.lineHeight, expected[i].lineHeight, `${label}: ${item.key} line height`);
  });
}

const articleLayout = `(()=>{const surface=document.querySelector('#main-content'),layout=document.querySelector('.article-layout'),article=document.querySelector('.article-main'),style=getComputedStyle(layout),r=layout.getBoundingClientRect(),a=article.getBoundingClientRect(),rail=document.querySelector('.article-layout>.article-toc'),q=rail?.getBoundingClientRect();return {viewportWidth:innerWidth,availableWidth:surface.clientWidth,surfaceLeft:surface.getBoundingClientRect().left,layoutLeft:r.left,layoutWidth:r.width,maxWidth:parseFloat(style.maxWidth),display:style.display,innerWidth:layout.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),articleWidth:a.width,articleRight:a.right,gap:parseFloat(style.columnGap)||0,railCount:document.querySelectorAll('.article-layout>aside').length,rail:rail?{left:q.left,right:q.right,width:q.width,position:getComputedStyle(rail).position,component:rail.classList.contains('component-rail')}:null,components:document.querySelectorAll('[data-component-type]').length,outlineInRail:!!rail?.querySelector('.toc-list[aria-label="本页目录"]'),horizontalOverflow:surface.scrollWidth>surface.clientWidth+1};})()`;
function readingLayout(layout,label){
  assert.equal(layout.railCount,1,`${label}: reading restores one outline/navigation rail`);
  assert.equal(layout.rail.component,false,`${label}: reading does not show the edit rail`);
  assert.equal(layout.components,0,`${label}: reading has no component controls`);
  const maxWidth=layout.viewportWidth>=1650?1360:layout.viewportWidth<=980?800:1250;
  assert.equal(layout.maxWidth,maxWidth,`${label}: original responsive reading width limit`);
  assert.ok(Math.abs(layout.layoutWidth-Math.min(layout.availableWidth,maxWidth))<1,`${label}: reading follows the available width and original maximum`);
  assert.ok(Math.abs(layout.layoutLeft-layout.surfaceLeft-(layout.availableWidth-layout.layoutWidth)/2)<1,`${label}: the reading layout is centered`);
  assert.equal(layout.outlineInRail,true,`${label}: heading links remain in the original outline rail`);
  if(layout.viewportWidth>980){
    assert.equal(layout.display,'grid');assert.equal(layout.rail.position,'sticky');
    assert.ok(Math.abs(layout.articleWidth+layout.gap+layout.rail.width-layout.innerWidth)<1,`${label}: content reserves the original right outline column and gap`);
    assert.ok(Math.abs(layout.rail.left-layout.articleRight-layout.gap)<1,`${label}: outline sits beside the article`);
  }else{
    assert.equal(layout.display,'block');assert.equal(layout.rail.position,'static');
    assert.ok(Math.abs(layout.articleWidth-layout.innerWidth)<1,`${label}: narrow reading uses a single column`);
  }
  assert.equal(layout.horizontalOverflow,false,`${label}: content stays inside the viewport`);
}
function sameTypography(actual,expected,label){
  assert.equal(actual.length,expected.length,`${label}: same rendered content elements`);
  actual.forEach((item,index)=>{
    assert.equal(item.key,expected[index].key,`${label}: element ${index}`);
    assert.equal(item.fontSize,expected[index].fontSize,`${label}: ${item.key} font`);
    assert.equal(item.lineHeight,expected[index].lineHeight,`${label}: ${item.key} line height`);
  });
}

live('reading, editing and selecting blocks keep the same article width', async t => {
  const b = await browser(t);
  for (const width of [1920, 1440, 1100, 760]) {
    await b.viewport(width);
    await b.call('ui.mode.set', { mode: 'read' });
    const reading = await b.evaluate(geometry),readLayout=await b.evaluate(articleLayout);
    readingLayout(readLayout,`${width} reading`);
    await b.call('ui.mode.set', { mode: 'edit' });
    const editing=await b.evaluate(geometry),editLayout=await b.evaluate(articleLayout);
    sameTypography(editing,reading,`${width} edit`);
    assert.ok(Math.abs(editLayout.articleWidth-readLayout.articleWidth)<1,`${width}: entering edit mode preserves the reading content width`);
    assert.ok(Math.abs(editLayout.layoutWidth-readLayout.layoutWidth)<1,`${width}: both modes share the responsive layout width`);
    assert.ok(Math.abs(editLayout.layoutLeft-readLayout.layoutLeft)<1,`${width}: editing retains the centered reading canvas`);
    assert.equal(editLayout.railCount,1,`${width}: edit mode has one component and property rail`);
    assert.equal(editLayout.components,componentTypes.length,`${width}: all supported components are available`);
    assert.deepEqual(await b.evaluate(`[...document.querySelectorAll('[data-component-type]')].map(element=>element.dataset.componentType).sort()`),componentTypes,`${width}: the palette contains every supported component exactly once`);
    assert.equal(editLayout.horizontalOverflow,false,`${width}: edit canvas stays inside the viewport`);
    if(width>980){
      assert.equal(editLayout.rail.position,'sticky');
      assert.equal(editLayout.maxWidth,readLayout.maxWidth,'desktop editing uses the reading width limit');
      assert.ok(Math.abs(editLayout.articleWidth+editLayout.gap+editLayout.rail.width-editLayout.innerWidth)<1,'desktop canvas and rail fill the layout together');
      assert.ok(Math.abs(editLayout.rail.left-editLayout.articleRight-editLayout.gap)<1,'the rail sits beside the canvas without overlapping it');
    }else{
      assert.equal(editLayout.rail.position,'fixed');
      assert.ok(Math.abs(editLayout.articleWidth-editLayout.innerWidth)<1,'the narrow drawer does not reserve a side column');
    }
    for (const blockId of ['preview_markdown', 'preview_heading', 'preview_callout', 'preview_code', 'preview_image', 'preview_graph_block', 'preview_empty']) {
      await b.call('ui.block.select', { blockId });
      sameGeometry(await b.evaluate(geometry), editing, `${width} selected ${blockId}`);
      assert.deepEqual(await b.evaluate(`({overviewHidden:document.querySelector('[data-component-overview]').hidden,details:document.querySelector('[data-inspector-block]')?.dataset.inspectorBlock})`),{overviewHidden:true,details:blockId},`${width}: selection shows only that component's details`);
    }
    assert.deepEqual(await b.evaluate(`({inlineEditors:document.querySelectorAll('.wiki-block textarea').length,inspectorEditors:document.querySelectorAll('.editor-inspector .block-textarea').length,table:!!document.querySelector('[data-block="preview_markdown"] table'),graph:!!document.querySelector('[data-block="preview_graph_block"] svg'),image:!!document.querySelector('[data-block="preview_image"] img')})`), { inlineEditors: 0, inspectorEditors: 0, table: true, graph: true, image: true });
  }
  assert.deepEqual(b.errors, []);
});

live('narrow editing controls stay reachable without scrolling the article and can collapse to reveal the page', async t => {
  const b = await browser(t);
  for (const [width, height] of [[980, 1000], [761, 1000], [760, 1000], [390, 844]]) {
    await b.viewport(width, height);
    if (width <= 760) await b.evaluate(`new Promise(resolve=>{function check(){if(document.querySelector('.wiki-sidebar').getBoundingClientRect().right<=1)resolve();else requestAnimationFrame(check);}check();})`);
    await b.call('ui.mode.set', { mode: 'read' });
    readingLayout(await b.evaluate(articleLayout),`${width} reading`);
    await b.call('ui.mode.set', { mode: 'edit' });
    const editing=await b.evaluate(geometry);
    await b.evaluate(`(()=>{const main=document.querySelector('#main-content');main.style.scrollBehavior='auto';main.scrollTop=0;})()`);
    assert.equal(await b.evaluate(`document.querySelector('.editor-panel-toggle').getAttribute('aria-expanded')`), 'false', `${width}: editor begins collapsed until a block is selected`);
    const drawer=await b.evaluate(`(()=>{const panel=document.querySelector('.editing .component-rail').getBoundingClientRect(),main=document.querySelector('#main-content').getBoundingClientRect(),sidebar=document.querySelector('.wiki-sidebar').getBoundingClientRect(),menu=document.querySelector('.menu-toggle');return {left:panel.left,right:panel.right,mainLeft:main.left,mainRight:main.right,sidebarRight:sidebar.right,menuVisible:!!menu?.getClientRects().length};})()`);
    assert.ok(Math.abs(drawer.left-drawer.mainLeft)<1,`${width}: the drawer starts at the article surface, without a sidebar overlap or an empty gap`);
    assert.ok(Math.abs(drawer.right-drawer.mainRight)<1,`${width}: the drawer reaches the right edge of the article surface`);
    if(width>760)assert.ok(Math.abs(drawer.left-drawer.sidebarRight)<1,`${width}: the drawer begins after the visible 252px sidebar`);
    else{assert.ok(Math.abs(drawer.left)<1,`${width}: the drawer spans the viewport when navigation is hidden`);assert.equal(drawer.menuVisible,true,`${width}: hidden navigation retains its menu button`);}
    await b.click('.editor-panel-toggle');
    const palette=await b.evaluate(`(()=>{const panel=document.querySelector('.editing .component-rail').getBoundingClientRect(),button=document.querySelector('[data-component-type="markdown"]'),r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {types:[...document.querySelectorAll('[data-component-type]')].map(element=>element.dataset.componentType).sort(),reachable:r.top>=panel.top&&r.bottom<=panel.bottom&&button.contains(document.elementFromPoint(x,y)),scroll:document.querySelector('#main-content').scrollTop};})()`);
    assert.deepEqual(palette,{types:componentTypes,reachable:true,scroll:0},`${width}: the collapsed drawer opens to every supported component without scrolling the article`);
    await b.click('.editor-panel-toggle');
    const before = await b.evaluate(`document.querySelector('#main-content').scrollTop`);
    await b.editBlock('preview_markdown');
    const selected = await b.evaluate(`(()=>{const field=document.querySelector('.block-textarea'),panel=document.querySelector('.editing .component-rail');return {scroll:document.querySelector('#main-content').scrollTop,focused:document.activeElement===field,inBlock:field.closest('[data-block="preview_markdown"]')!==null,expanded:panel.querySelector('.editor-panel-toggle')?.getAttribute('aria-expanded')};})()`);
    assert.equal(selected.scroll, before, `${width}: selecting a block must not jump to the article end`);
    assert.equal(selected.focused, true, `${width}: selected source receives focus`);
    assert.equal(selected.inBlock,true);
    assert.equal(selected.expanded,'false');
    await b.evaluate('document.activeElement.blur()');
    sameGeometry(await b.evaluate(geometry), editing, `${width} reachable editor`);
    const panelTop = await b.evaluate(`document.querySelector('.editing .component-rail').getBoundingClientRect().top`);
    await b.evaluate(`document.querySelector('#main-content').scrollTop=300`);
    assert.equal(await b.evaluate(`document.querySelector('.editing .component-rail').getBoundingClientRect().top`), panelTop, `${width}: editor stays in the viewport while the article scrolls`);
    assert.deepEqual(await b.evaluate(`(()=>{const panel=document.querySelector('.editing .component-rail'),button=panel.querySelector('.editor-panel-toggle');return {expanded:button.getAttribute('aria-expanded'),label:button.textContent.trim(),compact:panel.getBoundingClientRect().height<=52,inlineClosed:!document.querySelector('.block-textarea')};})()`), { expanded: 'false', label: '展开编辑面板', compact: true, inlineClosed: true });
    for (const expanded of [true, false]) {
      await b.call('ui.editor.panel.set', { expanded });
      assert.deepEqual(await b.call('ui.editor.panel.get'), { expanded });
      assert.equal(await b.evaluate('window.WenShu.state().editorPanelExpanded'), expanded);
      assert.equal(await b.evaluate(`document.querySelector('.editor-panel-toggle').getAttribute('aria-expanded')`), String(expanded));
    }
    await b.evaluate(`(()=>{const main=document.querySelector('#main-content');main.scrollTop=main.scrollHeight;})()`);
    assert.ok(await b.evaluate(`document.querySelector('.article-bottom').getBoundingClientRect().bottom<=document.querySelector('.editor-panel-toggle').getBoundingClientRect().top`), `${width}: collapsed editor does not cover the end of the page`);
    await b.evaluate(`document.querySelector('#main-content').scrollTop=0`);
    await b.editBlock('preview_markdown');
    assert.deepEqual(await b.evaluate(`({expanded:document.querySelector('.editor-panel-toggle').getAttribute('aria-expanded'),focused:document.activeElement===document.querySelector('.block-textarea'),scroll:document.querySelector('#main-content').scrollTop})`), { expanded: 'false', focused: true, scroll: 0 }, `${width}: editing the same block reopens the inline editor`);
    await b.evaluate(`document.activeElement.blur()`);
    await b.call('ui.block.select', { blockId: null });
    assert.equal(await b.evaluate(`document.querySelector('[data-component-overview]').hidden`),false);
    assert.equal(await b.evaluate(`document.querySelector('[data-component-detail]')`),null);
    await b.click('.editor-panel-toggle');
    const pageFields = await b.evaluate(`(()=>{const title=document.querySelector('[data-page-field="title"]');title.focus();const r=title.getBoundingClientRect(),p=document.querySelector('.editing .component-rail').getBoundingClientRect();return {visible:r.top>=p.top&&r.bottom<=p.bottom,scroll:document.querySelector('#main-content').scrollTop,focused:document.activeElement===title};})()`);
    assert.deepEqual(pageFields, { visible: true, scroll: 0, focused: true }, `${width}: page fields scroll inside the editor`);
    await b.evaluate(`document.activeElement.blur()`);
  }
  assert.deepEqual(b.errors, []);
});

live('blank canvas clicks and the detail back button return to all components after saving the draft', async t => {
  const b = await browser(t);
  for (const width of [1440,760]) {
    await b.viewport(width);
    await b.call('ui.mode.set',{mode:'edit'});
    await b.editBlock('preview_markdown');
    assert.equal(await b.evaluate('window.WenShu.state().selectedBlockId'),'preview_markdown','inspector controls retain the selection');
    await b.evaluate(`(()=>{const input=document.querySelector('.block-textarea');input.value='空白取消前的草稿 ${width}';input.dispatchEvent(new InputEvent('input',{bubbles:true}));})()`);
    const point = await b.evaluate(`(()=>{const first=document.querySelector('[data-block="preview_heading"]').getBoundingClientRect(),next=document.querySelector('[data-block="preview_markdown"]').getBoundingClientRect();const x=first.x+first.width/2,y=first.bottom+Math.min(4,(next.top-first.bottom)/4);return {x,y,blank:!document.elementFromPoint(x,y)?.closest('.wiki-block')};})()`);
    assert.equal(point.blank,true,'the click is in the actual canvas row gap');
    for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x:point.x,y:point.y});
    await b.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    assert.deepEqual(await b.evaluate(`({selected:window.WenShu.state().selectedBlockId,details:!!document.querySelector('[data-component-detail]'),hidden:document.querySelector('[data-component-overview]').hidden,open:document.querySelector('[data-component-palette]').open,visibleTypes:[...document.querySelectorAll('[data-component-type]')].filter(el=>el.getClientRects().length).map(element=>element.dataset.componentType).sort()})`),{selected:'',details:false,hidden:false,open:true,visibleTypes:componentTypes});
    await b.saved();
    assert.equal((await b.call('page.get',{pageId:'preview_page'})).blocks.find(block=>block.id==='preview_markdown').content,`空白取消前的草稿 ${width}`);
    await b.call('ui.block.select',{blockId:'preview_heading'});
    await b.click('[data-action="clear-block-selection"]');
    assert.equal(await b.evaluate('window.WenShu.state().selectedBlockId'),'');
    assert.equal(await b.evaluate(`document.querySelector('[data-component-overview]').hidden`),false);
  }
  assert.deepEqual(b.errors,[]);
});

live('live source and header previews keep the focused field, caret and media elements', async t => {
  const b = await browser(t);
  await b.call('ui.mode.set', { mode: 'edit' });
  await b.editBlock('preview_markdown');
  const value = await b.evaluate(`(()=>{const field=document.querySelector('.block-textarea'),image=document.querySelector('[data-block="preview_image"] img');window.previewField=field;field.focus();field.value='## 即时标题\\n\\n**即时内容**';field.setSelectionRange(3,7);field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));return {same:field===document.querySelector('.block-textarea'),focused:document.activeElement===field,start:field.selectionStart,end:field.selectionEnd,heading:document.querySelector('[data-block="preview_markdown"] h2')?.textContent,strong:document.querySelector('[data-block="preview_markdown"] strong')?.textContent,imageSame:image===document.querySelector('[data-block="preview_image"] img')};})()`);
  assert.deepEqual(value, { same: true, focused: true, start: 3, end: 7, heading: '即时标题', strong: '即时内容', imageSame: true });
  const header = await b.evaluate(`(()=>{const field=document.querySelector('[data-page-field="title"]');field.focus();field.value='即时页面标题';field.setSelectionRange(2,4);field.dispatchEvent(new InputEvent('input',{bubbles:true}));return {title:document.querySelector('.article-title')?.textContent,focused:document.activeElement===field,same:field===document.querySelector('[data-page-field="title"]'),start:field.selectionStart,end:field.selectionEnd};})()`);
  assert.deepEqual(header, { title: '即时页面标题', focused: true, same: true, start: 2, end: 4 });
  await b.evaluate(`document.activeElement.blur()`);
  await b.saved();
  await b.call('ui.drafts.apply', {}, { expectedRevision: (await b.evaluate('window.WenShu.state()')).revision });
  assert.equal((await b.call('page.get', { pageId: 'preview_page' })).title, '即时页面标题');
  assert.deepEqual(b.errors, []);
});

live('IME composition previews the draft without autosaving its intermediate string or replacing its field', async t => {
  const b = await browser(t);
  await b.call('ui.mode.set', { mode: 'edit' });
  await b.editBlock('preview_markdown');
  const before = (await b.call('page.get', { pageId: 'preview_page' })).blocks.find(x => x.id === 'preview_markdown').content;
  await b.evaluate(`(()=>{const field=document.querySelector('.block-textarea');window.composingField=field;field.focus();field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));field.value='输入中';field.setSelectionRange(3,3);field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true}));})()`);
  await b.evaluate(`new Promise(resolve=>setTimeout(resolve,800))`);
  assert.equal((await b.call('page.get', { pageId: 'preview_page' })).blocks.find(x => x.id === 'preview_markdown').content, before);
  assert.deepEqual(await b.evaluate(`({same:window.composingField===document.querySelector('.block-textarea'),focused:document.activeElement===window.composingField,text:document.querySelector('[data-block="preview_markdown"] .markdown-body')?.textContent.trim()})`), { same: true, focused: true, text: '输入中' });
  await b.evaluate(`(()=>{const field=window.composingField;field.value='输入完成';field.setSelectionRange(4,4);field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'完成'}));})()`);
  await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const check=async()=>{const p=await window.WenShu.call('page.get',{pageId:'preview_page'});if(p.blocks.find(x=>x.id==='preview_markdown').content==='输入完成')resolve();else if(Date.now()-start>4000)reject(Error('Composition was not saved'));else setTimeout(check,30);};check();})`);
  assert.deepEqual(await b.evaluate(`({same:window.composingField===document.querySelector('.block-textarea'),focused:document.activeElement===window.composingField,caret:window.composingField.selectionStart,text:document.querySelector('[data-block="preview_markdown"] .markdown-body')?.textContent.trim()})`), { same: true, focused: true, caret: 4, text: '输入完成' });
  assert.deepEqual(b.errors, []);
});


live('media captions and Mermaid sources preview without disturbing their active inputs or rendered media', async t => {
  const b = await browser(t);
  await b.mutate('block.add', { pageId: 'preview_page', id: 'preview_video', type: 'video', url: '/assets/collaboration-flow.mp4', caption: '视频说明' });
  await b.mutate('block.add', { pageId: 'preview_page', id: 'preview_mermaid', type: 'diagram', content: 'flowchart LR\n  A[开始] --> B[结束]', caption: '流程说明' });
  await b.call('ui.mode.set', { mode: 'edit' });
  for (const [blockId, text, selector] of [['preview_image', '图片说明更新', 'img'], ['preview_graph_block', '关系图更新', 'svg']]) {
    await b.call('ui.block.select', { blockId });
    const result = await b.evaluate(`(()=>{const section=document.querySelector('[data-block="${blockId}"]'),media=section.querySelector('${selector}'),field=document.querySelector('[data-block-field="caption"]');field.focus();field.value=${JSON.stringify(text)};field.setSelectionRange(2,4);field.dispatchEvent(new InputEvent('input',{bubbles:true}));return {sameMedia:media===section.querySelector('${selector}'),caption:section.querySelector('figcaption').textContent,focused:document.activeElement===field,sameField:field===document.querySelector('[data-block-field="caption"]'),start:field.selectionStart,end:field.selectionEnd};})()`);
    assert.deepEqual(result, { sameMedia: true, caption: text, focused: true, sameField: true, start: 2, end: 4 });
    await b.evaluate(`document.activeElement.blur()`);
    await b.saved();
  }
  await b.call('ui.block.select', { blockId: 'preview_video' });
  await b.evaluate(`(async()=>{const video=document.querySelector('[data-block="preview_video"] video');video.muted=true;await video.play();window.playingVideo=video;})()`);
  const video = await b.evaluate(`(async()=>{const field=document.querySelector('[data-block-field="caption"]');field.focus();field.value='继续播放的说明';field.dispatchEvent(new InputEvent('input',{bubbles:true}));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return {same:window.playingVideo===document.querySelector('[data-block="preview_video"] video'),playing:!window.playingVideo.paused,caption:document.querySelector('[data-block="preview_video"] figcaption').textContent,focused:document.activeElement===field};})()`);
  assert.deepEqual(video, { same: true, playing: true, caption: '继续播放的说明', focused: true });
  await b.evaluate(`document.activeElement.blur()`);
  await b.saved();
  await b.editBlock('preview_mermaid');
  await b.evaluate(`(()=>{const field=document.querySelector('.block-textarea');window.diagramField=field;field.focus();field.value=${JSON.stringify('flowchart LR\n  A[起点] --> B[新节点]')};field.setSelectionRange(2,5);field.dispatchEvent(new InputEvent('input',{bubbles:true}));})()`);
  await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(document.querySelector('[data-block="preview_mermaid"] .mermaid-output')?.textContent.includes('新节点'))resolve();else if(Date.now()-start>5000)reject(Error('Mermaid draft was not rendered'));else setTimeout(check,30);}check();})`);
  assert.deepEqual(await b.evaluate(`({same:window.diagramField===document.querySelector('.block-textarea'),focused:document.activeElement===window.diagramField,start:window.diagramField.selectionStart,end:window.diagramField.selectionEnd})`), { same: true, focused: true, start: 2, end: 5 });
  assert.deepEqual(b.errors, []);
});

live('a local save failure keeps the rendered draft, focused field and recoverable conflict', async t => {
  const b = await browser(t);
  const initialState = await b.evaluate('window.WenShu.state()');
  const originalPage = await b.call('page.get', { pageId: 'preview_page' });
  await b.call('ui.mode.set', { mode: 'edit' });
  await b.editBlock('preview_markdown');
  // Abort the real IndexedDB project write after it was requested. Legacy
  // localStorage remains available for the independently saved recovery draft.
  await b.evaluate(`(()=>{const original=IDBObjectStore.prototype.put;window.failedProjectTransactions=0;window.restoreStorage=()=>{IDBObjectStore.prototype.put=original;};IDBObjectStore.prototype.put=function(value,...args){const result=original.call(this,value,...args);if(this.name==='projects'&&value.id===${JSON.stringify(initialState.projectId)}){window.failedProjectTransactions++;this.transaction.abort();}return result;};const field=document.querySelector('.block-textarea');window.failedSaveField=field;field.focus();field.value='**仍可恢复的草稿**';field.setSelectionRange(4,4);field.dispatchEvent(new InputEvent('input',{bubbles:true}));})()`);
  await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function check(){const drafts=await window.WenShu.call('ui.drafts.get');if(Object.values(drafts).some(d=>d.conflict))resolve();else if(Date.now()-start>4000)reject(Error('Save failure was not retained'));else setTimeout(check,30);}check();})`);
  assert.deepEqual(await b.evaluate(`({same:window.failedSaveField===document.querySelector('.block-textarea'),focused:document.activeElement===window.failedSaveField,caret:window.failedSaveField.selectionStart,text:document.querySelector('[data-block="preview_markdown"] strong')?.textContent})`), { same: true, focused: true, caret: 4, text: '仍可恢复的草稿' });
  assert.ok(await b.evaluate('window.failedProjectTransactions > 0'));
  assert.equal((await b.evaluate('window.WenShu.state()')).status, 'local-unsaved');
  const persisted = await b.evaluate(`(async()=>{const {createLocalProjectRepository}=await import('/local-projects.js');const repo=await createLocalProjectRepository({workspaceId:${JSON.stringify(initialState.workspaceId)}});try{return (await repo.read(${JSON.stringify(initialState.projectId)})).project.pages.find(p=>p.id==='preview_page');}finally{repo.close();}})()`);
  assert.deepEqual(persisted, originalPage, 'an aborted IDB transaction must retain the last complete saved page');
  await b.evaluate(`window.restoreStorage();document.activeElement.blur()`);
  await b.reload();
  await b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(!window.restoreStorage&&window.WenShu?.state().projectId)resolve();else if(Date.now()-start>10000)reject(Error('Bridge not restored'));else setTimeout(check,30);}check();})`);
  const recovered = Object.values(await b.call('ui.drafts.get')).find(d => d.blockId === 'preview_markdown');
  assert.equal((await b.evaluate('window.WenShu.state()')).projectId, initialState.projectId);
  assert.equal(recovered?.value, '**仍可恢复的草稿**');
  assert.equal(recovered?.conflict, true);
  assert.deepEqual(b.errors, []);
});

async function undoKey(b, redo=false) {
 for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:redo?'Z':'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:redo?10:2});
}

live('Ctrl+Z restores inline page text and Ctrl+Shift+Z saves it again', async t=>{
 const b=await browser(t);
 const content=async()=>(await b.call('page.get',{pageId:'preview_page'})).blocks.find(block=>block.id==='preview_markdown').content;
 const original=await content();
 await b.call('ui.mode.set',{mode:'edit'}); await b.editBlock('preview_markdown');
 await b.evaluate('document.activeElement.select()');
 await b.send('Input.insertText',{text:'可撤销的新段落'});
 await b.evaluate('document.activeElement.blur()'); await b.saved();
 assert.equal(await content(),'可撤销的新段落');
 await undoKey(b); await b.saved(); assert.equal(await content(),original);
 await undoKey(b,true); await b.saved(); assert.equal(await content(),'可撤销的新段落');
 assert.deepEqual(b.errors,[]);
});

live('custom theme colors reach the editing canvas, resources, plotting, Smart Table and workbook live', async t=>{
 const b=await browser(t);
 const result=await b.evaluate(`(async()=>{
  const {applyTheme}=await import('/theme-runtime.js');
  const {DEFAULT_THEME}=await import('/core/theme.js');
  const {mountSpreadsheetEditor}=await import('/spreadsheet-editor.js');
  const {createWorkbook}=await import('/core/spreadsheet.js');
  const mount=document.body.appendChild(document.createElement('section'));
  mount.style.cssText='position:absolute;left:-1800px;top:0;width:1300px;height:720px';
  mount.innerHTML='<div class="sd-editor"><aside class="sd-navigation"></aside><table class="sd-grid"><thead><tr><th>Grid</th></tr></thead></table><button class="sd-primary">Save</button></div><div class="formula-plot-dialog"><div class="formula-plot"><svg><rect class="formula-plot__plot-area"/><g class="formula-plot__grid"/></svg></div></div><div class="webgl-editor"><div class="webgl-source"><textarea></textarea></div></div><div class="resource-library"><div class="resource-library__preview"></div></div><div data-sheet-mount style="height:620px"></div>';
  const editor=mountSpreadsheetEditor(mount.querySelector('[data-sheet-mount]'),{workbook:createWorkbook()});
  const frame=mount.querySelector('iframe');
  await editor.flush();
  const get=(selector,key='backgroundColor',doc=document)=>doc.defaultView.getComputedStyle(doc.querySelector(selector))[key];
  const colors={...DEFAULT_THEME.colors,background:'#111923',surface:'#192432',elevated:'#26384a',sidebar:'#28444e',input:'#365063',text:'#eff7ff',primary:'#d98c32',primaryText:'#321f0c',canvas:'#21314d',canvasGrid:'#405f88',codeBackground:'#181922'};
  applyTheme({...DEFAULT_THEME,colorScheme:'dark',colors},document);
  const first={workspace:get('.wiki-workspace'),resource:get('.resource-library__preview'),navigation:get('.sd-navigation'),tableHead:get('.sd-grid th'),primary:get('.sd-primary','color'),plot:get('.formula-plot__plot-area','fill'),grid:get('.formula-plot__grid','stroke'),code:get('.webgl-source textarea'),workbook:get('#sheet','backgroundColor',frame.contentDocument)};
  applyTheme({...DEFAULT_THEME,colorScheme:'dark',colors:{...colors,surface:'#313842',primary:'#bf4a75'}},document);
  const next={same:frame===mount.querySelector('iframe'),workbook:get('#sheet','backgroundColor',frame.contentDocument),primary:get('.sd-primary')};
  editor.destroy();mount.remove();
  return {first,next};
 })()`);
 assert.deepEqual(result,{first:{workspace:'rgb(17, 25, 35)',resource:'rgb(33, 49, 77)',navigation:'rgb(40, 68, 78)',tableHead:'rgb(38, 56, 74)',primary:'rgb(50, 31, 12)',plot:'rgb(33, 49, 77)',grid:'rgb(64, 95, 136)',code:'rgb(24, 25, 34)',workbook:'rgb(25, 36, 50)'},next:{same:true,workbook:'rgb(49, 56, 66)',primary:'rgb(191, 74, 117)'}});
 assert.deepEqual(b.errors,[]);
});

live('Ctrl+Z restores unsaved plot and WebGL editor configurations', async t=>{
 const b=await browser(t);
 await b.evaluate(`(async()=>{
  const {openPlotEditor}=await import('/plot-editor.js');
  const {defaultPlot}=await import('/core/plot.js');
  window.plotHistoryEditor=openPlotEditor({plot:defaultPlot(),editable:true});
  const template=plotHistoryEditor.dialog.querySelector('[data-plot-template]');
  template.value='surface';template.dispatchEvent(new Event('change',{bubbles:true}));
  plotHistoryEditor.dialog.querySelector('[data-plot-canvas]').focus();
 })()`);
 assert.equal(await b.evaluate('plotHistoryEditor.getPlot().mode'),'3d');
 await undoKey(b); assert.equal(await b.evaluate("plotHistoryEditor.getPlot().mode||'2d'"),'2d');
 await undoKey(b,true); assert.equal(await b.evaluate('plotHistoryEditor.getPlot().mode'),'3d');
 await undoKey(b); await b.evaluate('plotHistoryEditor.close()');
 await b.evaluate(`(async()=>{
  const {openWebGLEditor}=await import('/webgl-editor.js');
  openWebGLEditor();
  const example=document.querySelector('[data-webgl-example]');example.focus();example.click();
 })()`);
 const source=()=>b.evaluate("document.querySelector('[data-webgl-source]').value");
 assert.ok(await source());
 await undoKey(b); assert.equal(await source(),'');
 await undoKey(b,true); assert.ok(await source());
 await undoKey(b); await b.evaluate("document.querySelector('[data-webgl-close]').click()");
 assert.deepEqual(b.errors,[]);
});

live('body color reaches legacy headings and optional title color is independent in read and edit modes', async t => {
 const b=await browser(t);
 await b.mutate('block.update',{pageId:'preview_page',blockId:'preview_markdown',patch:{content:'# **主标题**\n\n### *小节*\n\n正文 **重点** *术语*'}});
 const colors = () => b.evaluate(`(()=>{const selectors=['.article-title','.block-heading','.markdown-body h1 strong','.markdown-body h3 em','.markdown-body p strong','.markdown-body p em'];return selectors.map(selector=>getComputedStyle(document.querySelector(selector)).color);})()`);
 await b.evaluate(`(async()=>{const {applyTheme}=await import('/theme-runtime.js');const {DEFAULT_THEME}=await import('/core/theme.js');window.testHeadingTheme=color=>applyTheme({...DEFAULT_THEME,colors:{...DEFAULT_THEME.colors,text:'#5a2886',...(color?{headingText:color}:{})}},document);testHeadingTheme();})()`);
 assert.deepEqual(await colors(),Array(6).fill('rgb(90, 40, 134)'));
 assert.match(await b.evaluate('document.title'),/络简/);
 assert.equal(await b.evaluate('document.querySelector(".brand-title").firstChild.textContent'),'络简');
 assert.ok(await b.evaluate('parseFloat(getComputedStyle(document.querySelector(".brand-title")).fontSize)<=14'));
 await b.evaluate("testHeadingTheme('#b9332c')");
 assert.deepEqual(await colors(),[...Array(4).fill('rgb(185, 51, 44)'),...Array(2).fill('rgb(90, 40, 134)')]);
 await b.call('ui.mode.set',{mode:'edit'});
 assert.deepEqual(await colors(),[...Array(4).fill('rgb(185, 51, 44)'),...Array(2).fill('rgb(90, 40, 134)')]);
 await b.evaluate('testHeadingTheme()');
 assert.deepEqual(await colors(),Array(6).fill('rgb(90, 40, 134)'));
 assert.deepEqual(b.errors,[]);
});

live('page editing supports header text in place, keyboard insertion and a searchable component picker', async t => {
 const b=await browser(t);
 const key=async(name,code,windowsVirtualKeyCode,modifiers=0)=>{
  for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:name,code,windowsVirtualKeyCode,modifiers});
 };
 const getPage=()=>b.call('page.get',{pageId:'preview_page'});
 await b.call('ui.mode.set',{mode:'edit'});
 await b.doubleClick('.article-title');
 assert.equal(await b.evaluate("document.activeElement.matches('.article-header [data-page-field=title]')"),true);
 await b.send('Input.insertText',{text:'就地编辑的标题'});
 assert.equal(await b.evaluate("document.querySelector('.article-title').textContent"),'就地编辑的标题');
 await key('s','KeyS',83,2);await b.saved();
 assert.equal((await getPage()).title,'就地编辑的标题');
 await key('Enter','Enter',13);
 await b.doubleClick('.article-summary');
 assert.equal(await b.evaluate("document.activeElement.matches('.article-header [data-page-field=summary]')"),true);
 await b.send('Input.insertText',{text:'就地编辑的摘要'});
 await b.evaluate('document.activeElement.blur()');await b.saved();
 assert.equal((await getPage()).summary,'就地编辑的摘要');

 await b.evaluate("document.querySelector('[data-block=preview_heading]').focus()");
 await key('Enter','Enter',13,2);
 const newId=await b.evaluate("document.activeElement.closest('[data-block]')?.dataset.block");
 assert.ok(newId&&newId!=='preview_heading');
 assert.equal((await getPage()).blocks[1].id,newId);
 await b.send('Input.insertText',{text:'键盘插入的新段落'});
 await b.evaluate('document.activeElement.blur()');await b.saved();
 assert.equal((await getPage()).blocks[1].content,'键盘插入的新段落');
 await b.evaluate(`document.querySelector('[data-block="${newId}"]').focus()`);
 await key('ArrowDown','ArrowDown',40,1);await b.saved();
 assert.equal((await getPage()).blocks[2].id,newId);
 assert.equal(await b.evaluate('document.activeElement.dataset.block'),newId);
 await b.evaluate(`document.querySelector('[data-block="${newId}"] [data-block-action="insert"]').click()`);
 assert.equal(await b.evaluate("document.activeElement.matches('[data-add-type-search]')"),true);
 await b.send('Input.insertText',{text:'zzzz-no-component'});
 assert.equal(await b.evaluate("document.querySelector('[data-add-type-empty]').hidden"),false);
 await b.evaluate('document.activeElement.select()');
 await b.send('Input.insertText',{text:'code'});
 assert.deepEqual(await b.evaluate("[...document.querySelectorAll('[data-add-type]:not([hidden])')].map(el=>el.dataset.addType)"),['code']);
 await key('Enter','Enter',13);await b.saved();
 assert.equal((await getPage()).blocks[3].type,'code');
 assert.deepEqual(b.errors,[]);
});

async function openGraphWorkspace(b, docId){
 const {projectId}=await b.evaluate('WenShu.state()');
 await b.send('Page.navigate',{url:`http://127.0.0.1:${b.app.port}/graph.html?local=${projectId}&doc=${docId}`});
 await b.evaluate(`new Promise((resolve,reject)=>{const deadline=Date.now()+8000;function check(){const state=window.WenShu?.state();if(state?.documentId===${JSON.stringify(docId)}&&!state.projectOperationBusy)resolve();else if(Date.now()>deadline)reject(Error('Graph not ready'));else setTimeout(check,25);}check();})`);
}
live('project page title and add icon share one row in both sidebars',async t=>{
 const b=await browser(t);
 const verify=async sidebar=>{
  const geometry=await b.evaluate(`(()=>{
   const root=document.querySelector(${JSON.stringify(sidebar)});
   const title=root.querySelector('[data-tree-section=pages]').getBoundingClientRect();
   const icon=root.querySelector('.page-create-types summary svg').getBoundingClientRect();
   return {delta:Math.abs(title.top+title.height/2-icon.top-icon.height/2),gap:icon.left-title.right};
  })()`);
  assert.ok(geometry.delta<1 && geometry.gap>=0,JSON.stringify(geometry));
 };
 await verify('#sidebar');
 await b.click('#sidebar .page-create-types summary');
 await verify('#sidebar');
 await openGraphWorkspace(b,'preview_graph');
 await verify('#workspace-sidebar');
});
live('both page creation menus use dark theme colors for text and interaction',async t=>{
 const b=await browser(t);
 const verify=async sidebar=>{
  const menu=`${sidebar} .page-create-types__menu`;
  const first=`${menu} button:first-child`;
  await b.evaluate(`(async()=>{
   const {applyTheme}=await import('/theme-runtime.js');
   const {THEME_PRESETS}=await import('/core/theme.js');
   const {theme}=THEME_PRESETS.find(preset=>preset.id==='slate-dark');
   applyTheme({...theme,colors:{...theme.colors,text:'#f5e9c5'}},document);
  })()`);
  await b.click(`${sidebar} .page-create-types summary`);
  assert.deepEqual(await b.evaluate(`(()=>{
   const menu=document.querySelector('${menu}'),style=getComputedStyle(menu);
   return {open:menu.closest('details').open,background:style.backgroundColor,border:style.borderColor,
    text:[...menu.querySelectorAll('button')].map(button=>getComputedStyle(button).color)};
  })()`),{
   open:true,background:'rgb(35, 48, 61)',border:'rgb(59, 78, 97)',
   text:Array(4).fill('rgb(245, 233, 197)'),
  });
  const point=await b.evaluate(`(()=>{const r=document.querySelector('${first}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  const state=()=>b.evaluate(`(()=>{
   const button=document.querySelector('${first}'),style=getComputedStyle(button);
   return {hover:button.matches(':hover'),focus:button.matches(':focus-visible'),color:style.color,background:style.backgroundColor};
  })()`);
  const expected={color:'rgb(245, 233, 197)',background:'rgb(43, 58, 75)'};
  await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  assert.deepEqual(await state(),{...expected,hover:true,focus:false});
  await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
  await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.deepEqual(await state(),{...expected,hover:false,focus:true});
 };
 await verify('#sidebar');
 await openGraphWorkspace(b,'preview_graph');
 await verify('#workspace-sidebar');
});
live('graph sidebar plus opens the smart-table page form in the same project',async t=>{
 const b=await browser(t);
 const {projectId}=await b.evaluate('WenShu.state()');
 await openGraphWorkspace(b,'preview_graph');
 await b.click('#workspace-sidebar .page-create-types summary');
 const point=await b.evaluate(`(()=>{const r=document.querySelector('#workspace-sidebar .page-create-types[open] [data-action="new-smart-table-page"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 await graphMouse(b,point);
 const deadline=Date.now()+8000;
 let form;
 while(!form&&Date.now()<deadline){
  form=await b.evaluate(`(()=>{const form=document.querySelector('#wiki-modal[open] #new-page-form');return form&&{title:form.getAttribute('aria-label'),projectId:WenShu.state().projectId};})()`).catch(()=>null);
  if(!form)await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.deepEqual(form,{title:'新建智能表格页面',projectId});
});
const graphPoint=(b,x,y)=>b.evaluate(`(()=>{const point=new DOMPoint(${x},${y}).matrixTransform(document.querySelector('.world').getScreenCTM());return {x:point.x,y:point.y};})()`);
async function graphMouse(b, point, button='left', modifiers=0){
 for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button,clickCount:1,modifiers,...point});
}
const waitGraphSave=b=>b.evaluate(`new Promise((resolve,reject)=>{const deadline=Date.now()+6000;function check(){if(window.WenShu?.state().status==='local')resolve();else if(Date.now()>deadline)reject(Error('Graph save not acknowledged'));else setTimeout(check,25);}check();})`);
const graphNode=(id,x,y,label=id)=>({id,label,x,y,width:120,height:52,shape:'rounded',color:'mint'});
const simpleGraph=(nodes=[],groups=[])=>({direction:'LR',nodes,edges:[],groups});

live('wiki and graph right-click menus anchor at the pointer and pass outside input through',async t=>{
 const b=await browser(t);
 const menu='.wenshu-context-menu';
 const center=selector=>b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 const menuBounds=()=>b.evaluate(`(()=>{const r=document.querySelector('${menu}')?.getBoundingClientRect();return r?{x:r.x,y:r.y}:null;})()`);
 const assertAt=async point=>{
  const bounds=await menuBounds();
  assert.ok(bounds,'context menu opened');
  assert.ok(Math.abs(bounds.x-point.x)<=1&&Math.abs(bounds.y-point.y)<=1,`${JSON.stringify(bounds)} vs ${JSON.stringify(point)}`);
 };
 await graphMouse(b,{x:404,y:313},'right');
 await assertAt({x:404,y:313});
 assert.equal(await b.evaluate("WenShu.state().mode"),'read');
 await graphMouse(b,await center('[data-action="edit-page"]'));
 assert.equal(await menuBounds(),null);
 assert.equal(await b.evaluate("WenShu.state().mode"),'edit');

 await b.call('ui.mode.set',{mode:'read'});
 await b.mutate('document.create',{id:'nonmodal_context_graph',name:'右键菜单',graph:simpleGraph([graphNode('first',0,0),graphNode('second',320,0)])});
 await openGraphWorkspace(b,'nonmodal_context_graph');
 const open=await center('[data-node="first"] .node-body'),target=await center('[data-node="second"] .node-body');
 await graphMouse(b,open,'right');
 await assertAt(open);
 await graphMouse(b,target);
 assert.equal(await menuBounds(),null);
 assert.deepEqual(await b.evaluate('WenShu.state().selection'),['second']);
 await graphMouse(b,open,'right');
 const before=await b.evaluate('WenShu.state().viewport.y');
 await b.send('Input.dispatchMouseEvent',{type:'mouseWheel',deltaX:0,deltaY:60,...target});
 assert.notEqual(await b.evaluate('WenShu.state().viewport.y'),before);
 assert.equal(await menuBounds(),null);
 assert.deepEqual(b.errors,[]);
});

live('group frame dragging moves its member nodes as one undoable edit and Alt moves the frame alone',async t=>{
 const b=await browser(t);
 const original={x:-30,y:-60,width:360,height:205};
 await b.mutate('document.create',{id:'group_drag_graph',name:'拖动分组测试',graph:simpleGraph([
  graphNode('drag_a',0,0),graphNode('drag_b',165,45),graphNode('outside',440,20),
 ],[{id:'drag_group',label:'拖动这一组',color:'slate',nodeIds:['drag_a','drag_b'],frame:original}])});
 await openGraphWorkspace(b,'group_drag_graph');
 const data=async()=>(await b.call('graph.get')).graph;
 const drag=async(from,to,modifiers=0)=>{
  const p=await graphPoint(b,...from),q=await graphPoint(b,...to);
  await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,modifiers,...p});
  await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,modifiers,...q});
  await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,modifiers,...q});
  await waitGraphSave(b);
 };
 await drag([30,-40],[110,0]);
 let graph=await data();
 assert.deepEqual(graph.groups[0].frame,{...original,x:50,y:-20});
 assert.deepEqual(graph.nodes.map(({x,y})=>[x,y]),[[80,40],[245,85],[440,20]]);
 assert.equal((await b.mutate('ui.history.undo',{})).status,'saved');
 assert.deepEqual((await data()).groups[0].frame,original);
 assert.deepEqual((await data()).nodes.map(({x,y})=>[x,y]),[[0,0],[165,45],[440,20]]);
 assert.equal((await b.mutate('ui.history.redo',{})).status,'saved');
 await drag([120,111],[150,91],1);
 graph=await data();
 assert.deepEqual(graph.groups[0].frame,{...original,x:80,y:-40});
 assert.deepEqual(graph.nodes.map(({x,y})=>[x,y]),[[80,40],[245,85],[440,20]]);
 assert.deepEqual(graph.groups[0].nodeIds,['drag_a','drag_b']);
 await graphMouse(b,await graphPoint(b,130,-22),'right');
 assert.equal(await b.evaluate("document.querySelector('.wenshu-context-menu').getAttribute('aria-label')"),'分组操作');
 await b.evaluate("document.querySelector('[data-context-action=group-rename]').click();document.querySelector('.group-label-editor').value='保留成员的新组名';document.querySelector('.group-label-editor').blur()");
 await waitGraphSave(b);
 assert.equal((await data()).groups[0].label,'保留成员的新组名');
 assert.deepEqual(b.errors,[]);
});

live('NameRouter creates and undoes a pair of independent nodes, then jumps across diagrams after reload',async t=>{
 const b=await browser(t);
 await b.mutate('document.create',{id:'router_from',name:'流程总览',graph:simpleGraph([graphNode('from_node',0,0,'原有节点')])});
 await b.mutate('document.create',{id:'router_to',name:'细节流程',graph:simpleGraph([graphNode('to_node',275,120,'原有详情')])});
 await openGraphWorkspace(b,'router_from');
 await graphMouse(b,await graphPoint(b,50,25),'right');
 assert.equal(await b.evaluate("!!document.querySelector('[data-context-action=router-define]')"),false);
 const doc=async id=>(await b.call('project.get')).documents.find(item=>item.id===id).graph;
 const before=await Promise.all([doc('router_from'),doc('router_to')]);
 const create=async target=>{
  await b.evaluate(`document.querySelector('#router-insert').click();
   document.querySelector('[data-router-name]').value='处理详情';
   document.querySelector('[data-router-target]').value='${target}';
   document.querySelector('#name-router-form').requestSubmit();`);
  await waitGraphSave(b);
 };
 await create('router_to');
 const [origin,destination]=await Promise.all([doc('router_from'),doc('router_to')]);
 assert.equal(origin.nodes.length,2);assert.equal(destination.nodes.length,2);
 assert.deepEqual(origin.nodes[0],before[0].nodes[0]);assert.deepEqual(destination.nodes[0],before[1].nodes[0]);
 const [entry,exit]=[origin.nodes[1],destination.nodes[1]];
 assert.deepEqual(exit.nameRouter,{kind:'anchor',name:'处理详情',nodeId:entry.id,docId:'router_from'});
 assert.deepEqual(entry.nameRouter,{kind:'alias',nodeId:exit.id,docId:'router_to'});
 assert.equal((await b.mutate('ui.history.undo',{})).status,'saved');
 assert.deepEqual(await Promise.all([doc('router_from'),doc('router_to')]),before);
 assert.equal((await b.mutate('ui.history.redo',{})).status,'saved');
 await b.reload();await waitGraphSave(b);
 assert.deepEqual(await Promise.all([doc('router_from'),doc('router_to')]),[origin,destination]);
 const position=await b.evaluate("document.querySelector('.world').getAttribute('transform')");
 const points=async node=>graphPoint(b,node.x+node.width/2,node.y+node.height/2);
 const double=async point=>{
  for(const clickCount of [1,2])for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'left',clickCount,...point});
 };
 await graphMouse(b,await points(entry));
 assert.equal((await b.evaluate('WenShu.state()')).documentId,'router_from');
 await double(await points(entry));
 assert.equal((await b.evaluate('WenShu.state()')).documentId,'router_to');
 assert.equal(await b.evaluate("document.querySelector('.node.selected').dataset.node"),exit.id);
 await double(await points(exit));
 assert.equal((await b.evaluate('WenShu.state()')).documentId,'router_from');
 assert.equal(await b.evaluate("document.querySelector('.world').getAttribute('transform')"),position);
 await create('router_from');
 const local=(await doc('router_from')).nodes.slice(-2);
 assert.deepEqual(local[0].nameRouter,{kind:'alias',nodeId:local[1].id});
 assert.ok(local[0].x+local[0].width<=local[1].x||local[1].x+local[1].width<=local[0].x||local[0].y+local[0].height<=local[1].y||local[1].y+local[1].height<=local[0].y);
 assert.deepEqual(b.errors,[]);
});

live('the resource header aligns its controls and dark graph groups use the theme heading color',async t=>{
 const b=await browser(t);
 await b.evaluate("document.querySelector('#resource-library-button').click()");
 const centers=await b.evaluate(`['.resource-library__create summary','.resource-library__import','.resource-library__close'].map(selector=>{
  const r=document.querySelector(selector).getBoundingClientRect();return r.top+r.height/2;
 })`);
 assert.ok(Math.max(...centers)-Math.min(...centers)<1,JSON.stringify(centers));
 await b.evaluate("document.querySelector('.resource-library__close').click()");
 await b.mutate('document.create',{id:'dark_group',name:'深色分组',graph:simpleGraph([graphNode('dark_node',25,54)],[{id:'dark_frame',label:'深色分组',color:'slate',nodeIds:['dark_node'],frame:{x:0,y:0,width:240,height:160}}])});
 await b.mutate('page.create',{id:'dark_group_page',title:'嵌入深色分组',blocks:[{id:'dark_group_embed',type:'diagram',docId:'dark_group'}]});
 await b.call('ui.navigate',{route:'page',pageId:'dark_group_page'});
 const applyDark=()=>b.evaluate(`(async()=>{
  const {applyTheme}=await import('/theme-runtime.js');
  const {DEFAULT_THEME}=await import('/core/theme.js');
  applyTheme({...DEFAULT_THEME,colorScheme:'dark',colors:{...DEFAULT_THEME.colors,canvas:'#17212b',surface:'#202833',headingText:'#f5e9c5'}},document);
  const title=document.querySelector('[data-group="dark_frame"] [data-group-grab="title"]');
  return {fill:getComputedStyle(title).fill,preview:document.querySelector('[data-graph-background]')?.matches('rect')||false};
 })()`);
 assert.deepEqual(await applyDark(),{fill:'rgb(245, 233, 197)',preview:true});
 assert.equal(await b.evaluate("getComputedStyle(document.querySelector('[data-graph-background]')).fill"),'rgb(23, 33, 43)');
 await openGraphWorkspace(b,'dark_group');
 assert.deepEqual(await applyDark(),{fill:'rgb(245, 233, 197)',preview:false});
 assert.deepEqual(b.errors,[]);
});

live('advanced examples animate in the editors and can be paused without saving the draft',async t=>{
 const b=await browser(t);
 await b.evaluate(`(async()=>{
  const {openPlotEditor}=await import('/plot-editor.js');
  window.waveEditor=openPlotEditor({editable:true});
  const template=waveEditor.dialog.querySelector('[data-plot-template]');
  template.value='interference';template.dispatchEvent(new Event('change',{bubbles:true}));
 })()`);
 assert.equal(await b.evaluate('waveEditor.getPlot().title'),'双波源干涉');
 const wave=()=>b.evaluate(`waveEditor.dialog.querySelector('polyline.formula-plot__curve').getAttribute('points')`);
 const still=await wave();
 await b.evaluate(`(()=>{
  const rate=waveEditor.dialog.querySelector('[data-plot-rate]');
  rate.value='2';rate.dispatchEvent(new Event('change',{bubbles:true}));
  const mode=waveEditor.dialog.querySelector('[data-plot-loop]');
  mode.value='repeat';mode.dispatchEvent(new Event('change',{bubbles:true}));
  waveEditor.dialog.querySelector('[data-plot-animate=phase]').click();
 })()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const until=Date.now()+4000;function check(){
  if(waveEditor.getPlot().parameters[0].value>0)resolve();else if(Date.now()>until)reject(Error('Phase does not animate'));else setTimeout(check,25);
 }check();})`);
 assert.notEqual(await wave(),still);
 await b.evaluate("waveEditor.dialog.querySelector('[data-plot-animate=phase]').click()");
 const paused=await wave();
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,300))');
 assert.equal(await wave(),paused);
 await b.evaluate(`(async()=>{
  window.confirm=()=>true;waveEditor.close();
  const {openWebGLEditor}=await import('/webgl-editor.js');
  window.galaxyEditor=openWebGLEditor({webgl:{content:'<!-- previous draft -->',language:'html',caption:'初始标题'}});
  const picker=document.querySelector('[data-webgl-examples]');
  picker.value='galaxy';picker.dispatchEvent(new Event('change',{bubbles:true}));
  document.querySelector('[data-webgl-example]').click();
 })()`);
 await b.evaluate(`new Promise((resolve,reject)=>{const until=Date.now()+8000;function check(){
  const el=document.querySelector('.webgl-editor .webgl-status');
  if(el?.dataset.error==='true'||Date.now()>until)reject(Error(el?.textContent));
  else if(el?.textContent.startsWith('运行中'))resolve();else setTimeout(check,30);
 }check();})`);
 assert.equal(await b.evaluate("document.querySelector('[data-webgl-language]').value"),'javascript');
 assert.equal(await b.evaluate("document.querySelector('[data-webgl-title]').value"),'粒子星系');
 const clip=await b.evaluate(`(()=>{const {x,y,width,height}=document.querySelector('.webgl-editor iframe').getBoundingClientRect();
  return {x:x+16,y:y+65,width:width-32,height:height-90,scale:1};
 })()`);
 const frame=async()=>(await b.send('Page.captureScreenshot',{format:'png',clip})).data;
 const initial=await frame();
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,300))');
 assert.notEqual(await frame(),initial,'particles should move while running');
 // The sandboxed preview can be an out-of-process frame. Exercise its input
 // handlers directly so parent-target CDP events cannot hit only the iframe box.
 const targets=(await b.send('Target.getTargets')).targetInfos;
 const runtime=targets.find(item=>item.type==='iframe'&&item.url.includes('/webgl-runtime.html'));
 assert.ok(runtime,'expected the sandboxed rendering frame');
 const runtimeSession=(await b.send('Target.attachToTarget',{targetId:runtime.targetId,flatten:true})).sessionId;
 const inspect=async expression=>(await b.sendTo('Runtime.evaluate',{expression,returnByValue:true},runtimeSession)).result.value;
 await inspect(`document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true}))`);
 assert.equal(await inspect(`document.querySelector('[aria-pressed]').getAttribute('aria-pressed')`),'true');
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,150))');
 const frozen=await frame();
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,250))');
 assert.ok((await frame())===frozen,'the particle frame should stay still when paused');
 await inspect(`document.querySelector('canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:-200,bubbles:true,cancelable:true}))`);
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,150))');
 assert.notEqual(await frame(),frozen,'zoom should work while paused');
 await b.evaluate("document.querySelector('[data-webgl-example]').focus()");
 await undoKey(b);
 assert.equal(await b.evaluate("document.querySelector('[data-webgl-language]').value"),'html');
 assert.equal(await b.evaluate("document.querySelector('[data-webgl-title]').value"),'初始标题');
 assert.equal(await b.evaluate("document.querySelector('[data-webgl-source]').value"),'<!-- previous draft -->');
 assert.deepEqual(b.errors,[]);
});


live('Collection folds connections, moves as a unit and opens for a router destination',async t=>{
 const b=await browser(t);
 await b.mutate('document.create',{id:'collection_source',name:'流程总览'});
 await b.mutate('document.create',{id:'collection_detail',name:'明细',graph:simpleGraph([
  graphNode('inside_one',320,55,'处理'),graphNode('inside_two',505,155,'复核'),graphNode('outside_node',0,0,'外部'),
 ])});
 await openGraphWorkspace(b,'collection_detail');
 await b.mutate('graph.router.create',{documentId:'collection_source',targetDocumentId:'collection_detail',name:'审批',entryId:'jump_entry',exitId:'jump_exit',exitPosition:{x:440,y:290}});
 await b.mutate('edge.create',{documentId:'collection_detail',id:'boundary_edge',source:'outside_node',target:'inside_one',lineType:'curve'});
 await b.mutate('edge.create',{documentId:'collection_detail',id:'inner_edge',source:'inside_one',target:'inside_two'});
 await b.call('ui.selection.set',{nodeIds:['inside_one','inside_two','jump_exit']});
 await b.evaluate(`document.querySelector('[data-action=collection-pack]').click();
  document.querySelector('#text-value').value='审批流程';document.querySelector('#text-form').requestSubmit();`);
 await waitGraphSave(b);
 const read=async()=>(await b.call('graph.get')).graph;
 const before=await read(),id=before.groups[0].id;
 assert.equal(before.groups[0].collection,true);
 assert.equal(await b.evaluate("!!document.querySelector('[data-node=inside_one]')"),false);
 assert.equal(await b.evaluate("!!document.querySelector('[data-edge=inner_edge]')"),false);
 assert.equal(await b.evaluate("!!document.querySelector('[data-edge=boundary_edge]')"),true);
 const card=`[data-collection="${id}"]`,header=`[data-collection-toggle="${id}"][data-group-grab="title"]`;
 const cardPoint=await b.evaluate(`(()=>{const r=document.querySelector('${card}').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 const drop={x:cardPoint.x+55,y:cardPoint.y+45};
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...cardPoint});
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...drop});
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...drop});
 await waitGraphSave(b);
 const after=await read(),dx=after.groups[0].frame.x-before.groups[0].frame.x,dy=after.groups[0].frame.y-before.groups[0].frame.y;
 assert.ok(dx>0&&dy>0);
 for(const node of before.nodes){
  const moved=after.nodes.find(item=>item.id===node.id),member=before.groups[0].nodeIds.includes(node.id);
  assert.deepEqual([moved.x,moved.y],[node.x+(member?dx:0),node.y+(member?dy:0)]);
 }
 assert.deepEqual(after.edges,before.edges);
 await b.doubleClick(card);
 assert.equal(await b.evaluate("!!document.querySelector('[data-edge=inner_edge]')"),true);
 await b.doubleClick(header);
 assert.equal(await b.evaluate("!!document.querySelector('[data-node=inside_one]')"),false);
 await b.call('ui.document.open',{documentId:'collection_source'});
 await b.doubleClick('[data-node=jump_entry]');
 assert.equal((await b.evaluate('WenShu.state()')).documentId,'collection_detail');
 assert.equal(await b.evaluate("document.querySelector('.node.selected').dataset.node"),'jump_exit');
 assert.ok((await b.evaluate('WenShu.state()')).expandedCollections.includes(id));
 const mermaid=await b.call('export.mermaid');
 const restored=await b.evaluate(`(async()=>{const {parseMermaid}=await import('/core/graph.js');return parseMermaid(${JSON.stringify(mermaid)}).graph;})()`);
 assert.equal(restored.groups[0].collection,true);
 assert.deepEqual(restored.nodes.find(node=>node.id==='jump_exit').nameRouter,after.nodes.find(node=>node.id==='jump_exit').nameRouter);
 await b.reload();await waitGraphSave(b);
 assert.equal(await b.evaluate("!!document.querySelector('[data-node=inside_one]')"),false);
 await b.call('ui.collection.setExpanded',{collectionId:id,expanded:true});
 assert.equal(await b.evaluate("!!document.querySelector('[data-node=inside_one]')"),true);
 assert.deepEqual(await read(),after);
 assert.deepEqual(b.errors,[]);
});

live('nested Collections expand clear of overlaps, accept node drops and fold back in place',async t=>{
 const b=await browser(t);
 const collection=(id,nodeIds,x,y,width,height)=>({id,label:id,color:'violet',collection:true,nodeIds,frame:{x,y,width,height}});
 await b.mutate('document.create',{id:'collection_drag_nested',name:'嵌套示例',graph:simpleGraph([
  graphNode('one',230,110),graphNode('two',390,112),graphNode('other',520,175),
  graphNode('three',780,130),graphNode('four',930,135),graphNode('free',30,500),
 ],[collection('child_a',['one','two'],205,55,330,153),collection('child_b',['three','four'],750,75,330,150)])});
 await openGraphWorkspace(b,'collection_drag_nested');
 const point=selector=>b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 const box=selector=>b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.left,y:r.top,right:r.right,bottom:r.bottom};})()`);
 const groupFrame=id=>box(`[data-group="${id}"] [data-group-grab=body]`);
 const card=id=>`[data-collection="${id}"] .node-body`;
 const heading=id=>`[data-group="${id}"] [data-collection-toggle][data-group-grab=title]`;
 const has=selector=>b.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
 const drag=async(from,to)=>{
  await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...from});
  await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...to});
  await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...to});
  await waitGraphSave(b);
 };
 const read=async()=>(await b.call('graph.get')).graph;
 const getGroup=async id=>(await read()).groups.find(g=>g.id===id);
 await graphMouse(b,await point(card('child_a')));
 await graphMouse(b,await point(card('child_b')),'left',8);
 await b.evaluate(`document.querySelector('[data-action=collection-pack]').click();
  document.querySelector('#text-value').value='父级 Collection';document.querySelector('#text-form').requestSubmit();`);
 await waitGraphSave(b);
 const baseline=await read(),root=baseline.groups.find(group=>group.label==='父级 Collection');
 assert.ok(root);
 assert.equal(baseline.groups.find(group=>group.id==='child_a').parentId,root.id);
 assert.equal(baseline.groups.find(group=>group.id==='child_b').parentId,root.id);
 const origin=await b.evaluate(`document.querySelector('${card(root.id)}').parentNode.getAttribute('transform')`);
 await b.doubleClick(card(root.id));
 const outer=await groupFrame(root.id),outside=await box('[data-node=other] .node-body');
 assert.ok(outer.right<=outside.x||outer.x>=outside.right||outer.bottom<=outside.y||outer.y>=outside.bottom);
 assert.equal(await has(card('child_a')),true);
 assert.equal(await has('[data-node=one]'),false);
 await b.doubleClick(card('child_a'));
 assert.equal(await has('[data-node=one]'),true);
 assert.equal(await has(card('child_b')),true);
 await b.call('ui.view.fit');
 const inner=await groupFrame('child_a');
 await drag(await point('[data-node=free] .node-body'),{x:inner.x+(inner.right-inner.x)*.76,y:inner.bottom-(inner.bottom-inner.y)*.18});
 assert.ok((await getGroup('child_a')).nodeIds.includes('free'));
 const updated=await groupFrame(root.id),outsideHome=await point('[data-node=other] .node-body');
 assert.ok(outsideHome.y<updated.y||outsideHome.y>updated.bottom||outsideHome.x<updated.x||outsideHome.x>updated.right);
 await drag(await point('[data-node=free] .node-body'),outsideHome);
 assert.equal((await getGroup('child_a')).nodeIds.includes('free'),false);
 await b.doubleClick(heading(root.id));
 assert.equal(await has('[data-node=one]'),false);
 assert.equal(await b.evaluate(`document.querySelector('${card(root.id)}').parentNode.getAttribute('transform')`),origin);
 assert.deepEqual((await read()).groups.filter(g=>g.id===root.id||g.id==='child_b'),baseline.groups.filter(g=>g.id===root.id||g.id==='child_b'));
 await b.reload();
 await waitGraphSave(b);
 assert.equal((await getGroup('child_a')).parentId,root.id);
 assert.equal(await has(card(root.id)),true);
 assert.deepEqual(b.errors,[]);
});

live('structured components start empty and configure saved data in place',async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});
 const baseline=await b.call('project.get');
 for(const type of ['diagram','spreadsheet','smartTable','plot','webgl']){
  await b.evaluate(`document.querySelector('[data-action=clear-block-selection]')?.click();
   document.querySelector('[data-component-type="${type}"]').click();`);
  try{await b.saved();}catch(error){throw new Error(type+": "+await b.evaluate("document.querySelector('#toast-region').textContent"),{cause:error});}
 }
 let current=await b.call('project.get');
 const page=()=>current.pages.find(item=>item.id==='preview_page');
 const blanks=page().blocks.slice(-5);
 assert.deepEqual(blanks.map(block=>block.type),['diagram','spreadsheet','smartTable','plot','webgl']);
 assert.ok(blanks.every(block=>block.unconfigured===true&&!block.docId&&!block.resourceId&&!block.content&&!block.workbook&&!block.smartTable&&!block.plot));
 assert.deepEqual(current.resources,baseline.resources);
 assert.deepEqual(current.documents,baseline.documents);
 await b.call('ui.block.select',{blockId:blanks[0].id});
 await b.evaluate(`(()=>{const form=document.querySelector('[data-block-source]');
  const field=form.querySelector('select');
  field.value='doc:preview_graph';form.requestSubmit();})()`);
 await b.saved();
 current=await b.call('project.get');
 assert.equal(page().blocks.find(block=>block.id===blanks[0].id).docId,'preview_graph');
 await b.call('ui.block.select',{blockId:blanks[2].id});
 await b.evaluate(`(()=>{document.querySelector('[data-create-block-source]').click();
  const form=document.querySelector('#new-block-source-form');
  form.elements.name.value='本页事项';form.requestSubmit();})()`);
 await b.saved();
 current=await b.call('project.get');
 assert.equal(current.pages.length,baseline.pages.length);
 assert.equal(current.resources.length,(baseline.resources?.length||0)+1);
 assert.equal(page().blocks.find(block=>block.id===blanks[2].id).resourceId,current.resources.at(-1).id);
 await b.reload();
 await b.evaluate(`new Promise((resolve,reject)=>{const deadline=Date.now()+7000;function check(){const state=window.WenShu?.state();if(state?.status==='local'&&Number.isSafeInteger(state.revision))resolve();else if(Date.now()>deadline)reject(Error('Stored project did not reload'));else setTimeout(check,25);}check();})`);
 current=await b.call('project.get');
 assert.equal(page().blocks.find(block=>block.id===blanks[4].id).unconfigured,true);
 assert.deepEqual(b.errors,[]);
});


live('homepage source creation stays in the draft until the homepage is saved',async t=>{
 const b=await browser(t);
 const before=await b.call('project.get');
 await b.call('ui.navigate',{route:'home'});
 const place=async()=>{
  await b.call('ui.home.edit');
  await b.evaluate('document.querySelector(\'[data-component-type="plot"]\').click()');
  const draft=(await b.call('ui.home.get')).draft.value;
  const module=draft.modules.find(item=>item.block?.type==='plot');
  assert.equal(module.block.unconfigured,true);
  assert.equal(await b.evaluate("document.querySelector('[data-block-source]')?.dataset.sourceModule"),module.id);
  return module.id;
 };
 const create=async()=>{
  await b.evaluate("(()=>{document.querySelector('[data-create-block-source]').click();"
   +"const form=document.querySelector('#new-block-source-form');form.elements.name.value='首页公式';form.requestSubmit();})()");
  const draft=(await b.call('ui.home.get')).draft.value;
  const block=draft.modules.find(item=>item.block?.type==='plot').block;
  assert.equal(block.unconfigured,undefined);
  assert.ok(block.resourceId);
  assert.deepEqual(await b.call('project.get'),before);
  return block.resourceId;
 };
 await place();
 await create();
 await b.evaluate("document.querySelector('[data-home-command=cancel]').click()");
 assert.deepEqual(await b.call('project.get'),before);
 const moduleId=await place(),resourceId=await create();
 await b.evaluate("document.querySelector('[data-home-command=save]').click()");
 await b.saved();
 const after=await b.call('project.get');
 assert.equal(after.home.modules.find(item=>item.id===moduleId).block.resourceId,resourceId);
 assert.deepEqual(after.resources.filter(item=>item.id===resourceId).map(item=>[item.type,item.name]),[['plot','首页公式']]);
 assert.deepEqual(after.documents,before.documents);
 assert.deepEqual(b.errors,[]);
});

live('a newly created homepage graph opens its full canvas and returns changes to the homepage draft',async t=>{
 const b=await browser(t);
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 await b.evaluate(`document.querySelector('[data-component-type="diagram"]').click()`);
 await b.evaluate(`document.querySelector('[data-create-block-source]').click();
 const graphForm=document.querySelector('#new-block-source-form');
 graphForm.elements.name.value='首页草稿关系图';graphForm.requestSubmit();`);
 const {id,block}= (await b.call('ui.home.get')).draft.value.modules.find(module=>module.block?.type==='diagram');
 const docId=block.docId;
 assert.ok(docId);
 const until=async condition=>{
  const limit=Date.now()+7000;
  while(Date.now()<limit){
   if(await b.evaluate(condition).catch(()=>false))return;
   await new Promise(resolve=>setTimeout(resolve,35));
  }
  throw new Error(`Timed out: ${condition}`);
 };
 await b.doubleClick(`[data-home-module="${id}"] .diagram-header strong`);
 await until(`location.pathname==='/graph.html'&&window.WenShu?.state().documentId==='${docId}'`);
 assert.equal((await b.call('project.get')).documents.some(doc=>doc.id===docId),false);
 await b.click('.empty-canvas [data-action="add-node"]');
 assert.equal((await b.call('graph.get')).graph.nodes.length,1);
 assert.equal((await b.call('project.get')).documents.some(doc=>doc.id===docId),false);
 await b.evaluate(`document.querySelector('#wiki-return').click()`);
 await until(`location.pathname==='/'&&window.WenShu?.state().homeEditing`);
 const draft=(await b.call('ui.home.get')).draft;
 assert.equal(draft.resourceOperations.find(operation=>operation.document?.id===docId).document.graph.nodes.length,1);
 assert.equal((await b.call('project.get')).documents.some(doc=>doc.id===docId),false);
 await b.evaluate(`document.querySelector('[data-home-command="save"]').click()`);
 await until(`window.WenShu?.state().homeEditing===false`);
 assert.equal((await b.call('project.get')).documents.find(doc=>doc.id===docId).graph.nodes.length,1);
 assert.deepEqual(b.errors,[]);
});

live('component modifier selection and a marquee delete once and undo in original order',async t=>{
 const b=await browser(t);
 const read=async()=>(await b.call('page.get',{pageId:'preview_page'})).blocks.map(block=>block.id);
 const original=await read();
 await b.call('ui.mode.set',{mode:'edit'});
 const modifierClick=id=>b.evaluate(`document.querySelector('[data-block="${id}"] [data-block-action="select"]')
  .dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));`);
 await modifierClick('preview_heading');await modifierClick('preview_markdown');
 assert.deepEqual(await b.evaluate('[...document.querySelectorAll(".wiki-block.selected")].map(el=>el.dataset.block)'),['preview_heading','preview_markdown']);
 const del=async()=>{await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Delete',code:'Delete',windowsVirtualKeyCode:46});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Delete',code:'Delete',windowsVirtualKeyCode:46});};
 await del();await b.saved();
 assert.deepEqual(await read(),original.slice(2));
 await undoKey(b);
 await b.evaluate(`new Promise((resolve,reject)=>{const stop=Date.now()+4000;async function check(){
  if((await WenShu.call('page.get',{pageId:'preview_page'})).blocks.length===${original.length})resolve();
  else if(Date.now()>stop)reject(Error('Batch undo did not restore the blocks'));else setTimeout(check,25);
 }check();})`);
 assert.deepEqual(await read(),original);
 const drag=await b.evaluate(`(()=>{
  document.querySelector('#main-content').scrollTop=0;
  const first=document.querySelector('[data-block=preview_heading]').getBoundingClientRect();
  const second=document.querySelector('[data-block=preview_markdown]').getBoundingClientRect();
  return {from:{x:first.left+26,y:first.top+16},to:{x:second.left+110,y:second.bottom-8}};
 })()`);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,modifiers:8,...drag.from});
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,modifiers:8,...drag.to});
 assert.ok(await b.evaluate("document.querySelector('.component-marquee')!==null"));
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,modifiers:8,...drag.to});
 assert.deepEqual(await b.evaluate('WenShu.state().selectedBlockIds'),['preview_heading','preview_markdown']);
 await del();await b.saved();assert.deepEqual(await read(),original.slice(2));
 await b.evaluate("document.querySelector('[data-action=undo-block]').click()");
 await b.saved();assert.deepEqual(await read(),original);
 const gutter=await b.evaluate(`(()=>{
  document.querySelector('#main-content').scrollTop=0;
  const second=document.querySelector('[data-block=preview_markdown]').getBoundingClientRect();
  const third=document.querySelector('[data-block=preview_callout]').getBoundingClientRect();
  const fourth=document.querySelector('[data-block=preview_code]').getBoundingClientRect();
  return {from:{x:second.left+25,y:(second.bottom+third.top)/2},to:{x:fourth.left+30,y:third.top+30}};
 })()`);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...gutter.from});
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...gutter.to});
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...gutter.to});
 assert.deepEqual(await b.evaluate('WenShu.state().selectedBlockIds'),['preview_callout','preview_code']);
 await b.doubleClick('[data-block=preview_markdown] .markdown-body');
 await b.evaluate('document.activeElement.setSelectionRange(document.activeElement.value.length,document.activeElement.value.length)');
 await del();
 assert.deepEqual(await read(),original,'Delete inside a text editor keeps its component');
 assert.deepEqual(b.errors,[]);
});

live('dark embedded diagrams and rendered smart-table views use the project theme',async t=>{
 const b=await browser(t);
 const values=await b.evaluate(`(async()=>{
  const {applyTheme}=await import('/theme-runtime.js');
  const {THEME_PRESETS}=await import('/core/theme.js');
  const {createSmartDocument,applySmartDocumentOperations}=await import('/core/smart-document.js');
  const {renderSmartBody}=await import('/smart-document-render.js');
  applyTheme(THEME_PRESETS.find(item=>item.id==='slate-dark').theme,document);
  const source=applySmartDocumentOperations(createSmartDocument(),[
   {type:'record:add',tableId:'table_1',record:{id:'test',values:{field_1:'验收',field_2:'未开始',field_3:'2026-12-03'}}},
   ...[['gantt',{startFieldId:'field_3'}],['calendar',{dateFieldId:'field_3'}],['kanban',{groupFieldId:'field_2'}],['gallery',{}]].map(([type,options])=>
    ({type:'view:add',tableId:'table_1',view:{id:type,type,options}})),
  ]);
  const mount=document.createElement('div');mount.className='sd-reader';
  for(const viewId of ['gantt','calendar','kanban','gallery'])mount.insertAdjacentHTML('beforeend',renderSmartBody(source,{viewId,month:'2026-12',ganttStart:'2026-12-03'}).html);
  document.body.append(mount);
  const style=(selector,key)=>getComputedStyle(document.querySelector(selector))[key];
  return {
   diagram:style('.embedded-graph','backgroundColor'),fill:style('.embedded-graph [data-graph-background]','fill'),
   pattern:style('.embedded-graph','backgroundImage'),border:style('.diagram-card','borderTopWidth'),
   ganttHeader:style('.sd-gantt-lead > strong','backgroundColor'),ganttRow:style('.sd-gantt-row > .sd-gantt-lead','backgroundColor'),
   weekday:style('.sd-calendar-grid .sd-weekday','backgroundColor'),calendarDay:style('.sd-calendar-day:not(.is-outside)','backgroundColor'),
   kanban:style('.sd-kanban .sd-record-card','backgroundColor'),gallery:style('.sd-gallery .sd-record-card','backgroundColor'),
  };
 })()`);
 assert.deepEqual(values,{diagram:'rgb(23, 34, 45)',fill:'rgb(23, 34, 45)',pattern:'none',border:'0px',
   ganttHeader:'rgb(35, 48, 61)',ganttRow:'rgb(28, 38, 49)',weekday:'rgb(35, 48, 61)',calendarDay:'rgb(28, 38, 49)',
   kanban:'rgb(28, 38, 49)',gallery:'rgb(28, 38, 49)'});
 assert.deepEqual(b.errors,[]);
});

live('marquee scrolls the page while selecting boxes below the viewport',async t=>{
 const b=await browser(t);
 const blocks=Array.from({length:14},(_,i)=>({id:'long_block_'+i,type:'markdown',content:'组件 '+i,height:200}));
 await b.mutate('page.create',{id:'long_marquee',title:'框选长页面',blocks});
 await b.call('ui.navigate',{route:'page',pageId:'long_marquee'});
 await b.call('ui.mode.set',{mode:'edit'});
 const {from,to}=await b.evaluate(`(()=>{
  const root=document.querySelector('#main-content');root.scrollTop=0;
  const first=document.querySelector('[data-block=long_block_0]').getBoundingClientRect();
  return {from:{x:first.left+30,y:first.top+30},to:{x:first.left+90,y:Math.min(innerHeight-8,root.getBoundingClientRect().bottom-8)}};
 })()`);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,modifiers:8,...from});
 await b.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,modifiers:8,...to});
 assert.ok(await b.evaluate("document.querySelector('.component-marquee')!==null"), 'marquee activation');
 await b.evaluate(`new Promise((ok,fail)=>{const deadline=Date.now()+4000;function poll(){
 if(document.querySelector('#main-content').scrollTop>460)ok();
 else if(Date.now()>deadline)fail(Error('Marquee did not scroll'));else requestAnimationFrame(poll);
 }poll();})`);
 await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,modifiers:8,...to});
 assert.ok((await b.evaluate('WenShu.state().selectedBlockIds')).includes('long_block_4'));
 assert.deepEqual(b.errors,[]);
});

live('homepage inline text preserves formatting, module context and draft isolation', async t=>{
 const b=await browser(t);
 for(const [id,block] of [
  ['home_prose',{type:'markdown',content:'待改文字与**原粗体**'}],
  ['home_notice',{type:'callout',content:'**注意事项**',tone:'warning'}],
  ['home_code',{type:'code',language:'js',content:'const a = 1;'}],
 ])await b.mutate('home.module.add',{id,title:'模块名称',type:'content',block});
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 const replace=async(selector,text)=>{
  await b.evaluate(`(()=>{const field=document.querySelector('${selector}'); field.focus();field.select()})()`);
  await b.send('Input.insertText',{text});
 };
 await replace('.project-home-title h1 input','草稿首页');
 await replace('[data-home-module=home_prose] h2 input','草稿名称');
 assert.equal(await b.evaluate(`document.querySelector('.home-component-rail [data-home-field=title]').value`),'草稿名称');
 await b.doubleClick('[data-home-module=home_prose] .home-module-body');
 assert.equal(await b.evaluate(`document.activeElement.matches('.home-content-block [contenteditable]') && document.activeElement.querySelector('strong')?.textContent`),'原粗体');
 await b.evaluate('document.activeElement.setSelectionRange(0,4)');
 const rail='.home-component-rail [data-inline-tools] ';
 await b.click(rail+'[data-format=bold]');
 assert.equal(await b.evaluate(`document.activeElement.querySelector('strong')?.textContent`),'待改文字');
 await b.click(rail+'[data-md-mode=source]');
 assert.equal(await b.evaluate('document.activeElement.textContent'),'**待改文字**与**原粗体**');
 await b.evaluate('document.activeElement.setSelectionRange(2,6)');
 await b.send('Input.insertText',{text:'新内容'});
 await b.evaluate('document.activeElement.blur()');
 assert.equal(await b.evaluate(`document.querySelector('[data-home-module=home_prose] .markdown-body strong')?.textContent`),'新内容');
 await b.doubleClick('[data-home-module=home_notice] .home-module-body');
 assert.equal(await b.evaluate(`document.activeElement.matches('.callout[data-tone=warning] [contenteditable]') && !!document.querySelector('.callout .callout-mark')`),true);
 await b.evaluate(`(()=>{
  const field=document.activeElement;
  field.setSelectionRange(2,6);
  field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  field.querySelector('strong').textContent='中文输入';
  field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文输入'}));
 })()`);
 assert.equal((await b.call('ui.home.get')).draft.value.modules.find(item=>item.id==='home_notice').block.content,'**中文输入**');
 await b.evaluate('document.activeElement.setSelectionRange(2,6)');
 await b.click(rail+'[data-format=link]');
 assert.equal(await b.evaluate(`document.activeElement.matches('.md-link input')`),true);
 await b.send('Input.insertText',{text:'https://example.org/article'});
 await b.click(rail+'[data-md-apply]');
 assert.equal(await b.evaluate('document.activeElement.value'),'**[中文输入](<https://example.org/article>)**');
 await b.doubleClick('[data-home-module=home_code] .home-module-body');
 assert.equal(await b.evaluate(`document.activeElement.matches('.code-card pre textarea') && !document.querySelector('.home-component-rail [data-inline-tools]')`),true);
 await b.evaluate('document.activeElement.select()');
 await b.send('Input.insertText',{text:'const b = 2;'});
 const draft=(await b.call('ui.home.get')).draft.value;
 assert.equal(draft.title,'草稿首页');
 assert.equal(draft.modules.find(item=>item.id==='home_prose').title,'草稿名称');
 assert.equal(draft.modules.find(item=>item.id==='home_prose').block.content,'**新内容**与**原粗体**');
 assert.equal(draft.modules.find(item=>item.id==='home_code').block.content,'const b = 2;');
 await b.evaluate(`document.querySelector('[data-home-command=cancel]').click()`);
 await b.evaluate(`document.querySelector('[data-home-command=edit]').click()`);
 const restored=(await b.call('ui.home.get')).draft.value;
 assert.equal(restored.modules.find(item=>item.id==='home_prose').block.content,'待改文字与**原粗体**');
 assert.equal(restored.modules.find(item=>item.id==='home_code').block.content,'const a = 1;');
 assert.deepEqual(b.errors,[]);
});

live('visual Markdown edits stay in place through link entry, source switching and real IME input',async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});await b.editBlock('preview_markdown');
 await b.evaluate(`window.visual=document.activeElement;visual.select()`);
 await b.send('Input.insertText',{text:'交付里程碑及说明'});
 await b.evaluate('visual.setSelectionRange(2,5)');
 await b.click('.component-rail [data-format=bold]');
 assert.deepEqual(await b.evaluate(`[visual===document.activeElement,visual.value,visual.textContent,visual.querySelector('strong')?.textContent,getSelection().toString()]`),[true,'交付**里程碑**及说明','交付里程碑及说明','里程碑','里程碑']);
 await b.click('[data-md-mode=source]');
 assert.equal(await b.evaluate('visual.textContent'),'交付**里程碑**及说明');
 await b.click('[data-md-mode=visual]');
 assert.equal(await b.evaluate('getSelection().toString()'),'里程碑');
 await b.evaluate('visual.setSelectionRange(10,12)');
 await b.click('.component-rail [data-format=link]');
 await b.send('Input.insertText',{text:'https://example.org/read'});
 await b.click('[data-md-apply]');
 assert.equal(await b.evaluate("visual.value"),'交付**里程碑**及[说明](<https://example.org/read>)');
 await b.evaluate('visual.setSelectionRange(0,0)');
 await b.send('Input.imeSetComposition',{text:'项目',selectionStart:2,selectionEnd:2});
 await b.send('Input.insertText',{text:'项目'});
 assert.deepEqual(await b.evaluate(`[visual.value,visual.selectionStart,visual.querySelector('strong')?.textContent,!!document.querySelector('.wiki-block .is-live-preview')?.offsetWidth]`),['项目交付**里程碑**及[说明](<https://example.org/read>)',2,'里程碑',false]);
 if(process.env.LUOJIAN_COLLAB_IMAGES){
  const fs=await import('node:fs/promises');
  await fs.writeFile(path.join(process.env.LUOJIAN_COLLAB_IMAGES,'inline-page.png'),Buffer.from((await b.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 }
 await b.evaluate('visual.blur()');await b.saved();
 assert.equal(await b.evaluate(`document.querySelector('[data-block=preview_markdown] .markdown-body a')?.getAttribute('href')`),'https://example.org/read');
 assert.deepEqual(b.errors,[]);
});

live('inline image, video and diagram captions use the page and homepage draft paths', async t=>{
 const b=await browser(t);
 await b.mutate('block.add',{pageId:'preview_page',id:'cap_video',type:'video',url:'/assets/collaboration-flow.mp4',caption:'视频原说明'});
 const items=[
  ['preview_image','img','知识图说明',{type:'image',url:'/assets/knowledge-overview.png',alt:'原替代文字'}],
  ['preview_graph_block','svg','图表说明',{type:'diagram',docId:'preview_graph'}],
  ['cap_video','video','视频说明',{type:'video',url:'/assets/collaboration-flow.mp4'}]
 ];
 assert.equal(await b.evaluate('!!document.querySelector("[data-inline-caption]")'),false);
 await b.call('ui.mode.set',{mode:'edit'});
 async function edit(section,tag,text,home){
  await b.evaluate(`(async()=>{
   const media=window.capMedia=document.querySelector('${section} ${tag}');
   if(!${home}&&media.tagName==='VIDEO'){media.muted=true;await media.play()}
  })()`);
  if(home&&tag==='video'){
   await b.evaluate(`document.querySelector('${section} figcaption').focus()`);
   for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  }else await b.doubleClick(section+' figcaption');
  assert.equal(await b.evaluate(`document.activeElement.matches('${section} figcaption textarea')`),true,section);
  await b.send('Input.insertText',{text});
  const inspector=home?'.home-component-rail [data-home-block-field=caption]':'[data-editor-panel] [data-block-field=caption]';
  assert.equal(await b.evaluate(`document.querySelector('${inspector}').value`),text);
  assert.equal(await b.evaluate(`window.capMedia===document.querySelector('${section} ${tag}')`),true);
  if(!home&&tag==='video')assert.equal(await b.evaluate('window.capMedia.paused'),false);
  await b.evaluate('document.activeElement.blur()');
  assert.equal(await b.evaluate(`document.querySelector('${section} figcaption').textContent`),text);
 }
 for(const [id,tag,text] of items){
  await edit('[data-block='+id+']',tag,text,false);
  await b.saved();
  const block=(await b.call('project.get')).pages.find(p=>p.id==='preview_page').blocks.find(item=>item.id===id);
  assert.equal(block.caption,text);
  if(tag==='img')assert.equal(block.alt,'知识图');
 }
 for(const [id,,,block] of items)await b.mutate('home.module.add',{id:'home_'+id,type:'content',block:{...block,caption:'原说明'}});
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 for(const [id,tag,text] of items){
  await edit('[data-home-module=home_'+id+']',tag,text,true);
  assert.equal((await b.call('ui.home.get')).draft.value.modules.find(item=>item.id==='home_'+id).block.caption,text);
 }
 await b.evaluate(`document.querySelector('[data-home-command=cancel]').click()`);
 for(const [id] of items)assert.equal(await b.evaluate(`document.querySelector('[data-home-module=home_${id}] figcaption').textContent`),'原说明');
 assert.deepEqual(b.errors,[]);
});

live('inline formatting keeps table cells editable and preserves the surrounding page and headings',async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});
 await b.doubleClick('.article-header [data-inline-page-field=title]');
 assert.deepEqual(await b.evaluate(`[document.activeElement.dataset.pageField,document.querySelector('.article-title').getClientRects().length]`),['title',0]);
 await b.evaluate('document.activeElement.blur()');
 await b.editBlock('preview_markdown');
 const source=await b.evaluate(`window.bodyField=document.activeElement;bodyField.value`);
 const index=source.indexOf('状态');
 await b.evaluate(`bodyField.setSelectionRange(${index},${index+2})`);
 assert.equal(await b.evaluate('getSelection().toString()'),'状态');
 await b.send('Input.insertText',{text:'结果'});
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
 await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
 assert.equal(await b.evaluate('getSelection().toString()'),'可见');
 await b.send('Input.insertText',{text:'确认'});
 assert.equal(await b.evaluate('bodyField.value'),source.replace('状态|可见','结果|确认'));
 assert.equal(await b.evaluate("bodyField.querySelectorAll('.md-table-cell').length"),4);
 await b.evaluate('bodyField.blur()');await b.saved();
 assert.equal(await b.evaluate("document.querySelector('[data-block=preview_markdown] td:last-child')?.textContent"),'确认');
 await b.editBlock('preview_heading');
 assert.equal(await b.evaluate("document.activeElement.matches('textarea.block-heading')&&!document.querySelector('[data-block=preview_heading] .block-content').offsetWidth"),true);
 assert.deepEqual(b.errors,[]);
});

live('theme settings switch in place, return to the same page or graph and keep the unsaved workspace intact',async t=>{
 const b=await browser(t);
 const wait=expr=>b.evaluate(`new Promise((resolve,reject)=>{const stop=Date.now()+7000;function check(){
  if(${expr})return resolve(true);
  if(Date.now()>stop)return reject(Error(${JSON.stringify(expr)}+' '+document.body.innerText.slice(-200)));
  setTimeout(check,25);
 }check()})`);
 async function shot(name){
  if(!process.env.LUOJIAN_COLLAB_IMAGES)return;
  const {writeFile}=await import('node:fs/promises');
  await writeFile(path.join(process.env.LUOJIAN_COLLAB_IMAGES,name+'.png'),Buffer.from((await b.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 }
 const open=async()=>{
  assert.equal(await b.evaluate("document.querySelector('.theme-entry').target"),'');
  await b.click('.theme-entry');
  await wait("document.querySelector('.theme-screen iframe')?.contentDocument?.querySelector('#theme-preset')?.options.length>1");
  await b.evaluate("window.studio=document.querySelector('.theme-screen iframe').contentDocument;void 0");
  assert.equal(await b.evaluate("!document.querySelector('.resource-modal-bar')&&studio.documentElement.scrollWidth<=studio.documentElement.clientWidth"),true);
 };
 const back=async()=>{
  await b.evaluate("studio.getElementById('theme-back').click()");
  await wait("!document.querySelector('.theme-screen')");
 };
 await b.call('ui.mode.set',{mode:'edit'});await b.editBlock('preview_markdown');
 const before=await b.evaluate(`(()=>{window.host=document.querySelector('#main-content');host.scrollTop=68;
  return [location.href,host.scrollTop,WenShu.state().revision]})()`);
 await open();
 await b.evaluate(`(()=>{const v=studio.getElementById('theme-preset');v.value='slate-dark';v.dispatchEvent(new Event('change'));})()`);
 assert.equal(await b.evaluate("document.documentElement.dataset.colorScheme"),'light');
 assert.equal(await b.evaluate("studio.defaultView.getComputedStyle(studio.querySelector('.studio-panel')).backgroundColor"),'rgb(28, 38, 49)');
 await shot('theme-settings');
 await b.evaluate("studio.getElementById('theme-save').click()");
 await wait("document.documentElement.dataset.colorScheme==='dark'");
 await back();
 assert.deepEqual(await b.evaluate("[location.href,host.scrollTop,WenShu.state().revision]"),before);
 assert.equal(await b.evaluate("host===document.querySelector('#main-content')&&!!host.querySelector('.article-layout.editing')"),true);
 await b.evaluate('host.scrollTop=0');
 await b.editBlock('preview_markdown');
 const grid=await b.evaluate(`(()=>{
  const panel=document.querySelector('.md-format-tools');
  const css=(sel,prop='backgroundColor')=>getComputedStyle(document.querySelector(sel))[prop];
  const rows=sel=>new Set([...panel.querySelectorAll(sel+' button')].map(b=>Math.round(b.getBoundingClientRect().top))).size;
  return [rows('.md-modes'),rows('.md-styles'),rows('.md-buttons'),[...panel.querySelectorAll('button')].every(b=>b.scrollWidth<=b.clientWidth),
   css('.component-rail'),css('.md-modes [aria-pressed=true]'),css('.md-styles button','color'),css('.workspace-switch small','color'),
   css('.wiki-workspace'),css('.editor-inspector')];
 })()`);
 assert.deepEqual(grid,[1,1,3,true,'rgb(28, 38, 49)','rgb(35, 62, 55)','rgb(228, 237, 246)','rgb(162, 178, 195)','rgb(21, 28, 36)','rgb(28, 38, 49)']);
 await shot('theme-inline');
 await open();
 const prompts=[];
 let resolvePrompt;
 const promptOpened=new Promise(resolve=>{resolvePrompt=resolve;});
 b.onPrompt(event=>{prompts.push(event.type);resolvePrompt();return prompts.length>1;});
 await b.evaluate(`studio.getElementById('theme-name').value='暂存';studio.getElementById('theme-name').dispatchEvent(new Event('input'));history.back()`);
 await promptOpened;
 await wait("history.state?.wenshuThemeView===location.href&&studio.getElementById('theme-name').value==='暂存'");
 await b.evaluate("history.back()");
 await wait("!document.querySelector('.theme-screen')");
 assert.deepEqual(prompts,['confirm','confirm']);
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 const savedHome=(await b.call('project.get')).home;
 await b.evaluate("document.querySelector('.project-home-title h1 input').select()");
 await b.send('Input.insertText',{text:'仍在编辑的首页'});
 await open();
 await back();
 assert.equal((await b.call('ui.home.get')).draft.value.title,'仍在编辑的首页');
 assert.deepEqual((await b.call('project.get')).home,savedHome);
 await b.call('ui.home.cancel',{confirm:true});
 await openGraphWorkspace(b,'preview_graph');
 await b.evaluate('window.graphHost=document.querySelector(".graph-svg");void 0');
 await open();
 assert.equal(await b.evaluate("studio.getElementById('theme-preset').value"),'slate-dark');
 await b.viewport(390,800);
 assert.equal(await b.evaluate("studio.documentElement.scrollWidth<=studio.documentElement.clientWidth"),true);
 await b.evaluate("studio.getElementById('theme-reset').click()");
 await wait("document.documentElement.dataset.colorScheme==='light'");
 await back();
 assert.equal(await b.evaluate("graphHost&&graphHost===document.querySelector('.graph-svg')&&WenShu.state().documentId==='preview_graph'"),true);
 assert.deepEqual(b.errors,[]);
});

live('Mermaid previews follow palette changes in the page and the zoom viewer without editing the source',async t=>{
 const b=await browser(t);
 const content='flowchart LR\n  A[起点] --> B[结点]';
 await b.mutate('block.add',{pageId:'preview_page',id:'theme_flow',type:'diagram',content,caption:'图表'});
 await b.saved();
 const flow='[data-block="theme_flow"]',viewer='.diagram-viewer[open]';
 const wait=(container,color)=>b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
  const rect=document.querySelector('${container} svg .node rect');
  if(rect&&getComputedStyle(rect).fill==='${color}')return resolve(true);
  if(Date.now()-start>8000)return reject(Error((rect&&getComputedStyle(rect).fill)+' '+document.querySelector('${container}')?.innerText.slice(-100)));
  setTimeout(check,25);
 }check()})`);
 const apply=mode=>b.evaluate(`(async()=>{
  const {applyTheme}=await import('/theme-runtime.js'),{THEME_PRESETS}=await import('/core/theme.js');
  applyTheme(THEME_PRESETS.find(p=>p.id==='${mode}').theme,document);
 })()`);
 await wait(flow,'rgb(229, 240, 231)');
 await apply('slate-dark');
 await wait(flow,'rgb(35, 62, 55)');
 await b.evaluate(`document.querySelector('${flow} [data-expand-diagram]').click()`);
 await wait(viewer,'rgb(35, 62, 55)');
 const transform=await b.evaluate(`(()=>{document.querySelector('[data-viewer=in]').click();return document.querySelector('svg.diagram-viewer-svg').style.transform})()`);
 await apply('paper-blue');
 await wait(viewer,'rgb(230, 238, 251)');
 assert.equal(await b.evaluate("document.querySelector('svg.diagram-viewer-svg').style.transform"),transform);
 await b.click('[data-viewer=close]');
 await wait(flow,'rgb(230, 238, 251)');
 assert.equal((await b.call('page.get',{pageId:'preview_page'})).blocks.find(v=>v.id==='theme_flow').content,content);
 assert.deepEqual(b.errors,[]);
});

live('single-click text placement, adjacent sections and narrow inline tools preserve the active selection',async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});
 await b.click('[data-block=preview_markdown] td:last-child');
 const caret=await b.evaluate('document.activeElement.selectionStart-document.activeElement.value.indexOf("可见")');
 assert.ok(caret>=0&&caret<=2);
 const press=async(key,windowsVirtualKeyCode)=>{
  for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode});
 };
 await b.evaluate('document.activeElement.setSelectionRange(0,0)');
 await press('ArrowUp',38);
 assert.deepEqual(await b.evaluate('[document.activeElement.dataset.blockId,document.activeElement.selectionStart]'),['preview_heading',4]);
 await press('Enter',13);
 assert.deepEqual(await b.evaluate('[document.activeElement.dataset.blockId,document.activeElement.selectionStart]'),['preview_markdown',0]);
 await b.evaluate('document.activeElement.blur()');
 await b.viewport(390,789);
 if(await b.evaluate('document.querySelector(".editor-panel-toggle").ariaExpanded==="true"'))await b.click('.editor-panel-toggle');
 await b.evaluate("document.querySelector('[data-block=preview_markdown]').scrollIntoView({block:'center'})");
 await b.click('[data-block=preview_markdown] li:nth-child(2)');
 assert.equal(await b.evaluate('document.activeElement.value.slice(0,document.activeElement.selectionStart).endsWith("第二项")'),true);
 await b.evaluate('const at=document.activeElement.selectionStart;document.activeElement.setSelectionRange(at-3,at)');
 await b.click('[data-quick-format=bold]');
 assert.equal(await b.evaluate('document.activeElement.value.includes("- **第二项**")'),true);
 await b.click('[data-quick-add]');
 assert.equal(await b.evaluate('document.activeElement.value'),"");
 await b.send('Input.insertText',{text:'新正文'});
 await b.evaluate('document.activeElement.blur()');await b.saved();
 const page=await b.call('page.get',{pageId:'preview_page'});
 assert.equal(page.blocks[2].content,'新正文');
 assert.deepEqual(b.errors,[]);
});

live('long prose retains DOM during input, keeps the caret above the mobile drawer and refreshes before blur',async t=>{
 const b=await browser(t);
 await b.mutate('page.create',{id:'blank_article',title:'空白页',blocks:[]});
 await b.call('ui.navigate',{route:'page',pageId:'blank_article'});
 await b.call('ui.mode.set',{mode:'edit'});
 await b.viewport(390,789);
 await b.click('[data-action=append-paragraph]');
 const text=('初稿内容'.repeat(30)+'\n\n').repeat(60)+'末段';
 await b.send('Input.insertText',{text});
 await b.evaluate('window.prose=document.activeElement;window.original=prose.firstElementChild;window.last=prose.lastElementChild;void 0');
 await b.send('Input.insertText',{text:'。'});
 assert.equal(await b.evaluate('original===prose.firstElementChild&&last===prose.lastElementChild'),true);
 await b.send('Input.imeSetComposition',{text:'中文',selectionStart:2,selectionEnd:2});
 await b.send('Input.insertText',{text:'中文'});
 await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 assert.equal(await b.evaluate('prose.value'),text+'。中文');
 assert.equal(await b.evaluate('getSelection().getRangeAt(0).getBoundingClientRect().bottom<document.querySelector(".component-rail").getBoundingClientRect().top'),true);
 assert.equal(await b.evaluate('prose.blur();document.querySelector(".wiki-block .markdown-body p:last-child").textContent'),'末段。中文');
 await b.saved();
 assert.equal((await b.call('page.get',{pageId:'blank_article'})).blocks[0].content,text+'。中文');
 assert.deepEqual(b.errors,[]);
});

live('plain typing into 480 paragraphs preserves existing nodes and reports local event processing time',async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});await b.editBlock('preview_markdown');
 const result=await b.evaluate(`(()=>{
  const field=document.activeElement;
  const source=('段落内容'.repeat(30)+'\\n\\n').repeat(480);
  field.value=source;field.setSelectionRange(55,55);
  const first=field.firstChild,last=field.lastElementChild;
  const samples=Array.from({length:36},()=>{
   const start=performance.now();
   field.dispatchEvent(new InputEvent('beforeinput',{data:'测',inputType:'insertText',bubbles:true,cancelable:true}));
   return performance.now()-start;
  }).sort((a,b)=>a-b);
  return {stable:first===field.firstChild&&last===field.lastElementChild,
   exact:field.value===source.slice(0,55)+'测'.repeat(samples.length)+source.slice(55),
   p95:samples[Math.ceil(samples.length*.95)-1],median:samples[samples.length/2]};
 })()`);
 t.diagnostic('Local beforeinput handlers only (ms), median '+result.median.toFixed(2)+', P95 '+result.p95.toFixed(2));
 assert.ok(result.stable&&result.exact);
 await b.evaluate('document.activeElement.blur()');await b.saved();
 assert.deepEqual(b.errors,[]);
});

live('sidebar pages drag between branches, siblings and the root without losing descendants',async t=>{
  const b=await browser(t);
  for(const [id,parentId,order] of [['branch_a',null,-9],['branch_b',null,-8],['child','branch_a',0],['leaf','child',0]]){
    await b.mutate('page.create',{id,title:id,parentId,order});
  }
  const row=id=>'[data-tree-page="'+id+'"]';
  const page=pageId=>b.call('page.get',{pageId});
  const point=(selector,ratio)=>b.evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});node.scrollIntoView({block:'nearest'});const r=node.getBoundingClientRect();return {x:r.left+r.width*.55,y:r.top+r.height*${ratio}}})()`);
  const drag=async(id,target,ratio=.5)=>{
    const from=await point(row(id),.5);
    const mouse=(type,p)=>b.send('Input.dispatchMouseEvent',{type,...p,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
    await mouse('mouseMoved',from);
    await mouse('mousePressed',from);
    await mouse('mouseMoved',{x:from.x+11,y:from.y});
    const to=await point(target,ratio);
    await mouse('mouseMoved',to);
    await mouse('mouseMoved',{...to,x:to.x+1});
    await mouse('mouseReleased',{...to,x:to.x+1});
    await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    if (await b.evaluate("!!document.querySelector('#sidebar')")) await b.saved();
    assert.equal(await b.evaluate("!!document.querySelector('[data-page-drop],[data-moving-page]')"),false);
  };
  await drag('child',row('branch_b'));
  assert.equal((await page('child')).parentId,'branch_b');
  await drag('child',row('leaf'));
  assert.equal((await page('child')).parentId,'branch_b');
  await drag('child','[data-tree-section=pages]');
  assert.equal((await page('child')).parentId,null);
  await drag('child',row('branch_a'),.1);
  assert.ok((await page('child')).order<(await page('branch_a')).order);
  await drag('child',row('branch_a'),.9);
  assert.ok((await page('child')).order>(await page('branch_a')).order);
  await drag('branch_b',row('leaf'),.1);
  assert.equal((await page('branch_b')).parentId,'child');
  await drag('branch_b','[data-page-root]');
  await b.reload();
  await b.evaluate("new Promise(resolve=>{const check=()=>document.querySelector('[data-tree-page=leaf]')?resolve():setTimeout(check,25);check()})");
  assert.equal((await page('branch_b')).parentId,null);
  assert.equal((await page('leaf')).parentId,'child');
  const {projectId}=await b.evaluate('WenShu.state()');
  await b.send('Page.navigate',{url:`http://127.0.0.1:${b.app.port}/graph.html?local=${projectId}&doc=preview_graph`});
  await b.evaluate("new Promise(resolve=>{const check=()=>window.WenShu?.state().documentId==='preview_graph'?resolve():setTimeout(check,25);check()})");
  await drag('leaf','[data-tree-section=pages]');
  assert.equal((await b.call('project.get')).pages.find(item=>item.id==='leaf').parentId,null);
  assert.deepEqual(b.errors,[]);
});

live('refresh-page reloads the same local page, preserves native text menus and blocks an unsaved home draft',async t=>{
 const b=await browser(t);
 const menu=selector=>b.evaluate(`(()=>{
  const node=document.querySelector(${JSON.stringify(selector)});
  node.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,clientX:300,clientY:300}));
  return [...document.querySelectorAll('[data-context-action=refresh-page]')].map(item=>item.textContent);
 })()`);
 const refresh=()=>b.evaluate('document.querySelector("[data-context-action=refresh-page]").click()');
 const url=await b.evaluate('location.href');
 await b.call('ui.mode.set',{mode:'edit'});
 await b.saved();
 assert.deepEqual(await menu('[data-block=preview_heading]'),['刷新页面']);
 await b.reload(refresh);
 await b.evaluate(`new Promise((resolve,reject)=>{const end=Date.now()+8000;function check(){
  if(window.WenShu?.state().pageId==='preview_page' && document.querySelector('[data-block=preview_heading]'))resolve();
  else if(Date.now()>end)reject(Error(document.body.innerText.slice(-500)));else setTimeout(check,25);
 }check();})`);
 assert.equal(await b.evaluate('location.href'),url);
 assert.equal(await b.evaluate('performance.getEntriesByType("navigation")[0].type'),'reload');
 await b.call('ui.navigate',{route:'home'});
 await b.call('ui.home.edit');
 assert.deepEqual(await menu('.project-home-title h1 input'),[]);
 await b.evaluate("document.querySelector('.project-home-title h1 input').select()");
 await b.send('Input.insertText',{text:'保留这份草稿'});
 await b.evaluate('document.activeElement.blur();getSelection().removeAllRanges()');
 assert.deepEqual(await menu('#main-content'),['刷新页面']);
 await refresh();
 await b.evaluate('new Promise(resolve=>setTimeout(resolve,150))');
 assert.equal((await b.call('ui.home.get')).draft.value.title,'保留这份草稿');
 assert.deepEqual(b.errors,[]);
});

live('home reading layout and single-page compression restore through the archive directory',async t=>{
 const b=await browser(t);
 const wait=condition=>b.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){if(${condition})resolve();else if(Date.now()-start>6000)reject(Error(document.body.innerText.slice(-850)));else setTimeout(check,35)}check()})`);
 const click=selector=>b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
 await b.mutate('page.create',{id:'store_doc',title:'开发记录',summary:'原有摘要',tags:['原有标签'],blocks:[{id:'store_text',type:'markdown',content:'需长期保留的内容'.repeat(90)}]});
 await b.mutate('page.create',{id:'store_child',title:'交付说明',parentId:'store_doc'});
 await b.call('ui.navigate',{route:'home'});
 await wait('document.querySelector(".home-standard #home-search")');
 for(const width of [1440,390]){
   await b.viewport(width,900);
   await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
   assert.equal(await b.evaluate('document.querySelector(".project-home").scrollWidth<=document.querySelector("#home-root").clientWidth+1'),true);
 }
 await b.viewport(1440);
 await click('[data-page-menu=store_doc]');
 await click('[data-page-command=store]');
 await click('#confirm-store');
 await wait('document.querySelector("[data-unstore-page=store_doc]")');
 assert.equal(await b.evaluate('document.querySelector("[data-tree-page=store_doc]")'),null);
 assert.equal((await b.call('page.get',{pageId:'store_child'})).parentId,null);
 const release=await b.call('version.status');
 assert.equal(release.state,'local');
 assert.equal(release.readOnly,true);
 const {items}=await b.call('archive.list',{query:'开发',limit:1});
 assert.equal(items[0].id,'store_doc');
 assert.doesNotMatch(JSON.stringify(items),/原有摘要|需长期保留|vault/);
 const archived=(await b.call('project.get')).pages.find(page=>page.id==='store_doc');
 assert.ok(archived.vault.bytes<archived.vault.size);
 assert.ok(!archived.vault.data);
 await b.reload();
 await wait('document.querySelector("[data-unstore-page=store_doc]")');
 await click('[data-unstore-page=store_doc]');
 await wait('document.querySelector("[data-block=store_text]")');
 const page=await b.call('page.get',{pageId:'store_doc'});
 assert.equal(page.summary,'原有摘要');
 assert.equal(page.blocks[0].content,'需长期保留的内容'.repeat(90));
 assert.deepEqual(b.errors,[]);
});

live('author navigation targets the exact visible table and block, including inactive sheets sharing cell IDs',async t=>{
 const b=await browser(t);
 const workbook=createWorkbook();
 workbook.sheets[0].cells.A1={value:'第一工作表'};
 workbook.sheets.push({...workbook.sheets[0],id:'sheet2',name:'工作表2',cells:{A1:{value:'第二工作表'}}});
 const other=createWorkbook();
 other.sheets[0].cells.A1={value:'其他组件'};
 const smartTable=await b.evaluate(`import('/core/smart-document.js').then(({createSmartDocument})=>{
   const doc=createSmartDocument(),table=doc.tables[0];
   table.records=[{id:'record',values:{field_1:'第一数据表'}}];
   doc.tables.push({...table,id:'other',title:'另一张表',records:[{id:'record',values:{field_1:'第二数据表'}}]});
   return doc;
 })`);
 await b.mutate('page.create',{id:'table_sources',title:'表格定位',blocks:[
   {id:'book',type:'spreadsheet',workbook},
   {id:'another',type:'spreadsheet',workbook:other},
   {id:'smart',type:'smartTable',smartTable},
 ]});
 await b.call('ui.navigate',{route:'page',pageId:'table_sources'});
 await b.call('ui.mode.set',{mode:'read'});
 await b.click('#topbar .author-toggle');
 const states=()=>b.evaluate(`Object.fromEntries([...document.querySelectorAll('.author-row')].map(el=>[el.querySelector('.author-excerpt').textContent,el.tagName]))`);
 const locate=text=>b.evaluate(`(()=>{
   const row=[...document.querySelectorAll('button.author-row')].find(el=>el.querySelector('.author-excerpt').textContent===${JSON.stringify(text)});
   row?.click();
   const target=document.querySelector('td.author-located');
   return [target?.closest('.wiki-block').dataset.block,target?.textContent.trim()];
 })()`);
 const initial=await states();
 assert.equal(initial['第二工作表'],'DIV');
 assert.equal(initial['第二数据表'],'DIV');
 assert.deepEqual(await locate('第一工作表'),['book','第一工作表']);
 assert.deepEqual(await locate('其他组件'),['another','其他组件']);
 assert.deepEqual(await locate('第一数据表'),['smart','第一数据表']);
 await b.evaluate(`(()=>{
   document.querySelector('[data-block=book] [data-sheet-id=sheet2]').click();
   const select=document.querySelector('[data-block=smart] [data-reader-table]');
   select.value='other';select.dispatchEvent(new Event('change',{bubbles:true}));
 })()`);
 await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
 const switched=await states();
 assert.equal(switched['第一工作表'],'DIV');
 assert.equal(switched['第一数据表'],'DIV');
 assert.deepEqual(await locate('第二工作表'),['book','第二工作表']);
 assert.deepEqual(await locate('第二数据表'),['smart','第二数据表']);
 assert.deepEqual(b.errors,[]);
});

live('local article bylines stay outside the draft, keyboard shortcuts and saved Markdown',async t=>{
 const b=await browser(t);
 await b.call('ui.mode.set',{mode:'edit'});
 await b.click('.author-toggle');
 const wait=condition=>b.evaluate(`new Promise((resolve,reject)=>{const started=Date.now();function check(){
  if(${condition})resolve();else if(Date.now()-started>6000)reject(Error(document.body.innerText.slice(-1000)));else setTimeout(check,30);
 }check();})`);
 await wait('document.querySelector(".author-panel")');
 const text='正文第一段。\n\n细节复核。';
 await b.editBlock('preview_markdown');
 await b.evaluate(`(()=>{const input=document.querySelector('[data-smart-text]');input.focus();input.value=${JSON.stringify(text)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await b.evaluate('new Promise(resolve=>requestAnimationFrame(()=>resolve()))');
 assert.equal(await b.evaluate('document.querySelector(".author-saved-note").hidden'),false);
 assert.equal(await b.evaluate('document.querySelectorAll("[data-block=preview_markdown] [data-paragraph-author]").length'),0);
 await b.evaluate('document.querySelector(".author-search").focus()');
 await b.saved();
 await wait('document.querySelector(".author-saved-note").hidden&&document.querySelector(".author-list").textContent.includes("细节复核")');
 await b.evaluate('document.querySelector(".author-panel button.author-row").focus()');
 await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Delete',code:'Delete'});
 await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Delete',code:'Delete'});
 assert.equal(await b.evaluate('document.querySelector("[data-block=preview_markdown]")!==null'),true);
 await b.call('ui.mode.set',{mode:'read'});
 await wait('document.querySelectorAll("[data-block=preview_markdown] p[data-paragraph-author]").length===2');
 const page=(await b.call('project.get')).pages.find(p=>p.id==='preview_page');
 assert.equal(page.blocks.find(block=>block.id==='preview_markdown').content,text);
 assert.deepEqual(page.paragraphAuthors['block:preview_markdown:content'],['测试','测试']);
 await b.click('.author-toggle');
 assert.equal(await b.evaluate('document.querySelectorAll("[data-paragraph-author]").length'),0);
 assert.deepEqual(b.errors,[]);
});

live('long documents keep connected previews, outline and controls when toggling modes',async t=>{
 const b=await browser(t);
 const pageId='long_mode_page';
 const content='**正文和公式**。内联 $x^2+2x+1$。\n\n$$\\frac{1}{1+x}$$\n\n|部件|状态|\n|-|-|\n|预览|可查看|';
 const blocks=Array.from({length:48},(_,i)=>[
  {type:'heading',id:'head_'+i,level:2,content:'小节 '+i},
  {type:'markdown',id:'text_'+i,content},
  {type:'diagram',id:'graph_'+i,docId:'preview_graph',caption:'流程图 '+i},
 ]).flat();
 blocks.unshift({type:'spreadsheet',id:'long_sheet',workbook:createWorkbook()},
  {type:'image',id:'long_image',url:'/assets/knowledge-overview.png',caption:'图片说明'});
 await b.mutate('page.create',{id:pageId,title:'组件较多的文档',blocks});
 await b.call('ui.navigate',{route:'page',pageId});
 const selectors=['[data-block="long_sheet"] [data-spreadsheet-view]','[data-block="long_image"] img',
  '[data-block="text_0"] .katex','[data-block="graph_0"] .embedded-graph svg',
  '[data-block="text_47"] table','[data-block="graph_47"] .embedded-graph svg'];
 await b.evaluate(`{
  window.originalPreviews=${JSON.stringify(selectors)}.map(selector=>document.querySelector(selector));
  if(originalPreviews.some(el=>!el))throw Error('A test preview did not mount: '+originalPreviews.map(el=>!!el));
  window.originalGrid=document.querySelector('#block-grid');
  document.querySelector('[data-block="head_18"]').scrollIntoView({block:'start',behavior:'instant'});
  window.scrollAnchor=document.querySelector('[data-block="head_18"]');
  window.scrollAnchorTop=scrollAnchor.getBoundingClientRect().top;

 }`);
 const measure=async mode=>b.evaluate(`(async()=>{
  const start=performance.now();
  await window.WenShu.call('ui.mode.set',{mode:${JSON.stringify(mode)}});
  document.querySelector('#block-grid').getBoundingClientRect();
  return {elapsed:performance.now()-start,live:originalPreviews.every(node=>node.isConnected),
    sameGrid:originalGrid===document.querySelector('#block-grid'), drift:Math.abs(scrollAnchor.getBoundingClientRect().top-scrollAnchorTop)};
 })()`);
 const times=[];
 for(let i=0;i<3;i++){
  const edit=await measure('edit');times.push(edit.elapsed);
  assert.equal(edit.live&&edit.sameGrid,true);
  assert.ok(edit.drift<=2,JSON.stringify(edit));
  assert.ok(await b.evaluate('!!document.querySelector("[data-block=graph_0] [data-graph-link]")'));
  assert.ok(await b.evaluate('!!document.querySelector("[data-block=text_47] .component-resize-handles")'));
  assert.equal(await b.evaluate('document.querySelector("[data-block=long_image] figcaption").tabIndex'),0);
  const read=await measure('read');times.push(read.elapsed);
  assert.equal(read.live&&read.sameGrid,true);
  assert.ok(read.drift<=2,JSON.stringify(read));
  assert.equal(await b.evaluate('document.querySelectorAll(".toc-list [data-scroll-heading]").length'),48);
  assert.equal(await b.evaluate('!!document.querySelector("[data-block=graph_0] [data-graph-link]")'),false);
 }
 t.diagnostic(`146 组件，模式切换和布局耗时 ${Math.min(...times).toFixed(1)}–${Math.max(...times).toFixed(1)} ms`);
 await b.evaluate('document.querySelector("[data-block=graph_0] [data-expand-diagram]").click()');
 assert.ok(await b.evaluate('!!document.querySelector(".diagram-viewer[open] svg")'));
 assert.deepEqual(b.errors,[]);
});

live('search and page settings share compact, searchable tags and keep query and authored spellings',async t=>{
 const b=await browser(t);
 const pageId='tag_doc';
 const pages=Array.from({length:12},(_,index)=>({action:'page.create',args:{
  id:index?'tag_doc_'+index:pageId,title:index?'渲染验证记录 '+index:'角色动画调试',summary:'多组标签下的可见页面 '+index,
  tags:['渲染',index?'GPU':'ＧＰＵ',index?'美术规范':'动画混合',
   ...Array.from({length:8},(_,i)=>'独立标签-'+(index*8+i))],
 }}));
 await b.mutate('project.batch',{steps:[...pages,{action:'page.create',args:{id:'no_tags',title:'未标记样例',tags:[]}}]});
 await b.call('ui.search.set',{query:'',tag:''});
 assert.deepEqual((await b.call('tag.list',{query:'标签-95'})).items,[{name:'独立标签-95',count:1}]);
 const count=selector=>b.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
 const tap=selector=>b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const fill=(selector,text)=>b.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});input.value=${JSON.stringify(text)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const modal='.tag-browser';
 const snap=async name=>{
  if(!process.env.LUOJIAN_TAG_SHOTS)return;
  const {writeFile}=await import('node:fs/promises');
  const shot=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  await writeFile(path.join(tmpdir(),'luojian-tags-'+name+'.png'),Buffer.from(shot.data,'base64'));
 };
 assert.ok(await count('#search-tags .tag')<=5);
 assert.ok(await b.evaluate("Number(document.querySelector('#search-tags .browse-tags .tag-count').textContent)>=100"));
 assert.equal(await b.evaluate("document.querySelector('#search-tags .tag-filter-bar').offsetHeight<=40"),true);
 await snap('search');
 await fill('#page-search-input','渲染验证');
 await tap('[data-browse-tags]');
 assert.equal(await count('.tag-options .tag'),60);
 await snap('browser');
 await tap('.tag-options [data-more]');
 assert.ok(await count('.tag-options .tag')>=100);
 await fill(modal+' input','标签-95');
 assert.equal(await count('.tag-options .tag'),1);
 await tap('.tag-options .tag');
 assert.equal(await b.evaluate("document.querySelector('#page-search-input').value"),'渲染验证');
 assert.equal(await count('#search-results .search-result'),1);
 assert.equal(await b.evaluate("document.querySelector('#search-tags .tag-current .tag-name').textContent"),'独立标签-95');
 await tap('[data-action=clear-search]');
 assert.equal(await count('#search-results .search-result'),1);
 await tap('.tag-current');
 assert.ok(await count('#search-results .search-result')>12);
 await b.viewport(390,810);
 await tap('[data-browse-tags]');
 await snap('mobile');
 assert.equal(await b.evaluate("document.querySelector('.tag-browser').scrollWidth<=document.querySelector('.tag-browser').clientWidth+1"),true);
 await tap('[data-untagged]');
 assert.equal(await count('#search-results [data-open-page=no_tags]'),1);
 assert.equal(await count('#search-results [data-open-page=tag_doc]'),0);
 await b.call('ui.search.set',{query:'',tag:'gpu'});
 assert.equal(await count('#search-results .search-result'),12);
 await b.call('ui.navigate',{route:'page',pageId});
 assert.equal(await b.evaluate("[...document.querySelectorAll('.article-tags .tag')].filter(t=>t.offsetWidth).length"),3);
 await tap('[data-more-tags]');
 assert.equal(await b.evaluate("[...document.querySelectorAll('.article-tags .tag')].filter(t=>t.offsetWidth).length"),11);
 await b.viewport(1340);
 await b.call('ui.mode.set',{mode:'edit'});
 await tap('[data-action=page-settings]');
 await tap('[data-remove-tag="10"]');
 await fill('#edit-page-tag','美术');
 await snap('settings');
 await tap('[data-add-tag="美术规范"]');
 await fill('#edit-page-tag','gpu，图形管线');
 await tap('#page-settings-form button[type=submit]');
 await b.saved();
 const saved=await b.call('page.get',{pageId});
 assert.equal(saved.tags.length,12);
 assert.ok(saved.tags.includes('ＧＰＵ')&&!saved.tags.includes('gpu'));
 assert.deepEqual(saved.tags.slice(-2),['美术规范','图形管线']);
 assert.deepEqual(b.errors,[]);
});
