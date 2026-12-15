import {GPU_CASE_LABELS,GPU_CASE_EXTENSIONS,detectGpuSourceLanguage,gpuSourceLanguage,normalizeGpuCase,unwrapGpuCode} from './core/gpu-case.js';
import {esc,downloadFile} from './wiki-ui.js';
import {renderWebGL,mountWebGLViews} from './webgl-view.js';
import {WEBGL_GALAXY_EXAMPLE,GPU_FEEDBACK_EXAMPLE,GPU_BASIC_EXAMPLES} from './webgl-examples.js';
import {createDraftUndo,undoShortcut,nativeTextUndo} from './draft-undo.js';
import {blankPass,readWebGLDraft,writeWebGLDraft,renameWebGLPass,removeWebGLPass,shaderLanguages} from './webgl-draft.js';
import {mountWebGLCode} from './webgl-code.js';
import {mountWebGLSplit} from './webgl-split.js';
const options=(values,current)=>Object.entries(values).map(([value,label])=>`<option value="${esc(value)}"${String(current)===value?' selected':''}>${esc(label)}</option>`).join('');
const shaderLabels=Object.fromEntries(shaderLanguages.map(id=>[id,GPU_CASE_LABELS[id]]));
const channelNames={none:'无',buffer:'Pass 输出',texture:'图像',keyboard:'键盘',cubemap:'立方纹理',volume:'体纹理',video:'视频',music:'音乐',mic:'麦克风',webcam:'摄像头'};
const mediaTypes=['texture','cubemap','volume','video','music'];
const basicTitles={javascript:'交互三角形',html:'动态颜色',shadertoy:'渐变波纹',glsl:'渐变条纹',wgsl:'双 Pass 波纹',hlsl:'棋盘格',cpp:'Uniform / CBV / SRV / UAV'};

const namedExamples=Object.fromEntries(Object.entries(basicTitles).map(([id,title])=>[id,GPU_CASE_LABELS[id]+' · '+title]));

function passControls(draft,index,editable){
 const pass=draft.passes[index],output=pass.name===draft.output;
 const candidates=Object.fromEntries(draft.passes.filter(item=>item.name!==draft.output).map(item=>[item.name,item.name]));
 const channels=Array.from({length:4},(_,slot)=>{
  const input=pass.channels[slot],type=input?.type??'none';
  return `<div class="webgl-channel">
   <label><span>iChannel${slot}</span><select data-channel="type" data-slot="${slot}">${options(channelNames,type)}</select></label>
   ${type==='buffer'?`<label><span>来源 Pass</span><select data-channel="pass" data-slot="${slot}">${options({'':'请选择',...candidates},input.pass)}</select></label>`:''}
   ${mediaTypes.includes(type)?`<label><span>资料地址</span><input data-channel="src" data-slot="${slot}" value="${esc(input.src)}"></label>`:''}
   ${type!=='none'?`<label><span>过滤</span><select data-channel="filter" data-slot="${slot}">${options({linear:'线性',nearest:'最近邻',mipmap:'Mipmaps'},input.filter)}</select></label>
   <label><span>寻址</span><select data-channel="wrap" data-slot="${slot}">${options({clamp:'夹取',repeat:'重复'},input.wrap)}</select></label>`:''}
   ${mediaTypes.includes(type)?`<label class="webgl-channel-check"><input type="checkbox" data-channel="flip" data-slot="${slot}"${input.flip?' checked':''}>垂直翻转</label>`:''}
  </div>`;
 }).join('');
 const format=draft.shaderLanguage||draft.language;
 return `<fieldset class="webgl-pass-fields"${editable?'':' disabled'}>
  <div class="webgl-pass-grid">
   <label><span>名称</span><input data-pass-field="name" maxlength="70" value="${esc(pass.name)}"></label>
   ${!output?`<label><span>渲染比例</span><input data-pass-field="scale" type="number" min="0.125" max="1" step="any" value="${pass.scale}"></label>`:''}
   ${['hlsl','wgsl'].includes(format)?`<label><span>入口函数</span><input data-pass-field="entry" value="${esc(pass.entry)}"></label>`:''}
   ${!output&&['shadertoy','wgsl'].includes(format)?`<label><span>输出类型</span><select data-pass-field="kind">${options(format==='wgsl'?{image:'图像缓冲区',compute:'计算 Pass'}:{image:'图像缓冲区',cube:'立方纹理',sound:'声音'},pass.kind)}</select></label>`:''}
   ${!output?`<button type="button" class="button quiet small" data-pass-remove>移除 Pass</button>`:''}
  </div>
  ${channels}
 </fieldset>`;
}

export function openWebGLEditor({bindPeers,webgl={content:'',language:'javascript',caption:''},editable=true,onSave,onSaveAs,saveAs=false,onClose,getAssetSession}={}){
 const dialog=document.createElement('dialog');dialog.className='webgl-editor';
 let draft=readWebGLDraft(webgl),section='',busy=false,cleanup,previewed;
 let original=webgl.content??'',base=writeWebGLDraft(draft);
 dialog.innerHTML=`
  <div class="webgl-editor-header"><h2>渲染预览</h2><button class="button quiet" data-webgl-close>关闭</button></div>
  <div class="webgl-editor-layout">
   <div class="webgl-source">
    <div class="webgl-editor-fields">
     <label class="field"><span>代码格式</span><select data-webgl-language ${editable?'':'disabled'}>${options(GPU_CASE_LABELS,draft.language)}</select></label>
     <label class="field" data-webgl-shader-field hidden><span>着色器语言</span><select data-webgl-shader-language ${editable?'':'disabled'}></select></label>
     <label class="field"><span>标题</span><input data-webgl-title maxlength="2000" ${editable?'':'readonly'}></label>
    </div>
    <div class="webgl-source-tabs" role="group" aria-label="源文件" hidden></div>
    <label class="webgl-source-label" for="webgl-editor-code">实现代码</label>
    <div class="webgl-code">
      <pre class="webgl-code-highlight" aria-hidden="true"></pre>
      <textarea id="webgl-editor-code" data-webgl-source maxlength="100000" wrap="soft" spellcheck="false" autocapitalize="off" autocomplete="off" ${editable?'':'readonly'}></textarea>
    </div>
    <details class="webgl-pass-settings" hidden><summary>Pass 设置与输入通道</summary><div data-webgl-pass-fields></div></details>
    <div class="webgl-editor-actions" data-webgl-language-actions>${editable?`
     <select data-webgl-examples aria-label="渲染示例"><option value="basic">当前格式示例</option>
       <optgroup label="按代码格式">${options(namedExamples)}</optgroup>
       <optgroup label="进阶示例"><option value="galaxy">粒子星系</option><option value="feedback">ShaderToy 双 Pass</option></optgroup>
     </select>
     <button class="button quiet" data-webgl-example>载入示例</button><button class="button quiet" data-webgl-import>导入源码</button>
     <input hidden type="file" data-webgl-file accept=".js,.html,.glsl,.frag,.wgsl,.hlsl,.cpp,.shadertoy,.json">`:''}
     <button class="button quiet" data-webgl-export>导出代码</button>
    </div>
   </div>
   <div class="webgl-editor-split" data-webgl-split role="separator" aria-label="调整代码和预览宽度" aria-orientation="vertical" aria-valuemin="27" aria-valuemax="73" tabindex="0"></div>
   <div class="webgl-editor-preview"></div>
  </div>
  ${editable&&onSaveAs?`<form class="webgl-copy-form" data-webgl-copy-form hidden>
   <label class="field"><span>新资料名称</span><input name="name" required maxlength="120"></label>
   <button class="button quiet" type="button" data-webgl-copy-cancel>取消</button>
   <button class="button primary" type="submit">创建新资料</button>
  </form>`:''}
  <div class="webgl-editor-footer">
   <span data-webgl-save-state role="status">${editable?'修改后点击保存':'只读访问'}</span>
   <button class="button outline" data-webgl-preview aria-keyshortcuts="Control+Enter Meta+Enter" title="运行当前代码 (Ctrl+Enter)">运行当前代码</button>
   ${editable&&onSaveAs?'<button class="button outline" data-webgl-save-as>另存为</button>':''}
   ${editable?'<button class="button primary" data-webgl-save>保存代码</button>':''}
  </div>`;
 const get=selector=>dialog.querySelector(selector);
 const source=get('[data-webgl-source]'),language=get('[data-webgl-language]'),shaderLanguage=get('[data-webgl-shader-language]');
 const title=get('[data-webgl-title]'),status=get('[data-webgl-save-state]'),copyForm=get('[data-webgl-copy-form]');
 const tabs=get('.webgl-source-tabs'),settings=get('.webgl-pass-settings'),fields=get('[data-webgl-pass-fields]');
 const layout=get('.webgl-editor-layout'),previewPanel=get('.webgl-editor-preview');
 const finishSplit=mountWebGLSplit(layout);
 const currentIndex=()=>section.startsWith('pass:')?Number(section.slice(5)):-1;
 const currentPass=()=>draft.passes?.[currentIndex()];
 const isField=()=>section==='cpp'||section==='common';
 const value=()=>writeWebGLDraft(draft);
 const dirty=()=>JSON.stringify(value())!==JSON.stringify(base);
 const snapshot=()=>({draft:structuredClone(draft),section});
 const history=createDraftUndo();
 const setStatus=()=>{status.textContent=dirty()?'有未保存修改':editable?'已保存':'只读访问';};
 const record=(key='')=>{history.record(snapshot(),key);setStatus();};
 const paint=mountWebGLCode(source,get('.webgl-code-highlight'),()=>section==='cpp'?'cpp':draft.shaderLanguage||draft.language);
 const sourceText=()=>currentPass()?.source??(isField()?draft[section]:draft.code)??'';
 function readInput(){
  if(!editable)return;
  const pass=currentPass();
  if(pass)pass.source=source.value;
  else draft[isField()?section:'code']=source.value;
 }
 function defaultSection(){
  return draft.passes?draft.language==='cpp'?'cpp':`pass:${draft.passes.findIndex(pass=>pass.name===draft.output)}`:'source';
 }
 function renderEditor(){
  language.value=draft.language;title.value=draft.caption;
  get('[data-webgl-shader-field]').hidden=draft.language!=='cpp';
  shaderLanguage.innerHTML=options(shaderLabels,draft.shaderLanguage);
  source.placeholder=draft.language==='shadertoy'&&currentPass()?'粘贴 ShaderToy 的 mainImage 源码':'输入源码';
  source.value=sourceText();source.scrollTop=0;paint();
  tabs.hidden=!draft.passes;
  if(draft.passes){
   const labels=[...(draft.language==='cpp'?[['cpp','C++']]:[]),['common','Common'],...draft.passes.map((pass,index)=>['pass:'+index,pass.name])];
   tabs.innerHTML=labels.map(([id,label])=>`<button type="button" class="button small ${id===section?'outline':'quiet'}" data-webgl-source-tab="${id}" aria-pressed="${id===section}">${esc(label)}</button>`).join('')
    +(editable&&draft.passes.length<16?'<button type="button" class="button quiet small" data-webgl-add-pass>＋ Pass</button>':'');
  }
  renderPassControls();
 }
 function renderPassControls(){
  const pass=currentPass();
  settings.hidden=!pass;
  fields.innerHTML=pass?passControls(draft,currentIndex(),editable):'';
 }
 function preview(run=false){
  if(run)readInput();
  const data=value();previewed=JSON.stringify(data);
  cleanup?.();previewPanel.innerHTML=renderWebGL({id:'webgl-editor-preview',...data});
  cleanup=mountWebGLViews(previewPanel,{autoplay:!editable,getAssetSession});
  if(run)previewPanel.querySelector('[data-webgl-action=run]')?.click();
 }
 function replaceDraft(content,format,caption=draft.caption){
  draft=readWebGLDraft({content,language:format,caption});section=defaultSection();
  renderEditor();record();
 }
 function close(){
  if(busy)return;
  readInput();
  if(editable&&dirty()&&!confirm('渲染配置尚未保存，关闭并放弃当前修改？'))return;
  finishSplit();cleanup?.();dialog.close();dialog.remove();onClose?.();
 }
 section=defaultSection();history.reset(snapshot());
 dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 get('[data-webgl-close]').onclick=close;
 get('[data-webgl-preview]').onclick=()=>preview(true);
 previewPanel.addEventListener('click',event=>{
  if(busy||!event.target.closest('[data-webgl-action=run]'))return;
  readInput();
  if(JSON.stringify(value())===previewed)return;
  event.preventDefault();event.stopImmediatePropagation();preview(true);
 },true);
 get('[data-webgl-example]')?.addEventListener('click',()=>{
  readInput();
  if(busy||(dirty()||sourceText().trim())&&!confirm('用示例替换当前草稿？'))return;
  const selected=get('[data-webgl-examples]').value;
  if(selected==='galaxy')replaceDraft(WEBGL_GALAXY_EXAMPLE,'javascript','粒子星系');
  else if(selected==='feedback')replaceDraft(GPU_FEEDBACK_EXAMPLE,'shadertoy','反馈粒子');
  else{const format=selected==='basic'?draft.language:selected;replaceDraft(GPU_BASIC_EXAMPLES[format],format,basicTitles[format]);}
  preview(true);
 });
 get('[data-webgl-export]').onclick=()=>{
  readInput();const data=value();
  const extension=draft.passes&&data.content.trimStart().startsWith('{')?'json':GPU_CASE_EXTENSIONS[data.language];
  downloadFile('webgl-case.'+extension,data.content,'text/plain;charset=utf-8');
 };
 get('[data-webgl-import]')?.addEventListener('click',()=>get('[data-webgl-file]').click());
 get('[data-webgl-file]')?.addEventListener('change',async event=>{
  const file=event.target.files[0];event.target.value='';
  if(!file||busy)return;
  readInput();
  const started=JSON.stringify(snapshot());
  try{
   if(file.size>400000)throw Error('源码文件超过限制');
   const importedText=await file.text(),{code}=unwrapGpuCode(importedText);
   if(code.length>100000)throw Error('源码不能超过 100000 字符');
   if(!dialog.open||busy||started!==JSON.stringify(snapshot()))return;
   if((dirty()||sourceText().trim())&&!confirm('用文件更新当前草稿？'))return;
   const extension=file.name.split('.').at(-1).toLowerCase();
   const inferred=gpuSourceLanguage(file.name,extension==='json'?JSON.parse(code):undefined);
   const format=inferred?detectGpuSourceLanguage(importedText,inferred):null;
   if(extension==='cpp'){
    if(!draft.passes||draft.language!=='cpp'){
     if(!draft.passes)draft=readWebGLDraft({content:code,language:'cpp',caption:draft.caption});
     else{draft.shaderLanguage=draft.language;draft.language='cpp';}
    }
    draft.cpp=code;section='cpp';renderEditor();record();
   }else if(draft.language==='cpp'&&shaderLanguages.includes(format)){
    const next=readWebGLDraft({content:code,language:format});
    if(!next.passes)throw Error('无法读取着色器 Pass');
    Object.assign(draft,{shaderLanguage:next.language,common:next.common,passes:next.passes,output:next.output});
    section='pass:'+draft.passes.findIndex(pass=>pass.name===draft.output);renderEditor();record();
   }else replaceDraft(code,format??draft.language);
   preview();
  }catch(error){status.textContent='导入失败：'+error.message;}
 });
 tabs.addEventListener('click',event=>{
  if(busy)return;
  const tab=event.target.closest('[data-webgl-source-tab]');
  if(tab){readInput();history.separate();section=tab.dataset.webglSourceTab;renderEditor();tabs.querySelector('[aria-pressed=true]')?.focus();return;}
  if(!editable||!event.target.closest('[data-webgl-add-pass]'))return;
  let i=0,name;
  do{name=(draft.shaderLanguage||draft.language)==='shadertoy'&&i<4?'Buffer '+'ABCD'[i]:'Buffer '+(i+1);i++;}while(draft.passes.some(pass=>pass.name===name));
  readInput();
  const position=draft.passes.findIndex(pass=>pass.name===draft.output);
  draft.passes.splice(position,0,blankPass(name));section='pass:'+position;
  renderEditor();settings.open=true;source.focus();record();
 });
 fields.addEventListener('click',event=>{
  if(busy||!editable||!event.target.closest('[data-pass-remove]'))return;
  if(!!currentPass()?.source.trim()&&!confirm('移除此 Pass 和引用它的通道？'))return;
  if(removeWebGLPass(draft,currentIndex())){section='pass:'+draft.passes.findIndex(pass=>pass.name===draft.output);renderEditor();record();}
 });
 fields.addEventListener('change',event=>{
  const pass=currentPass(),el=event.target;
  if(!editable||busy||!pass)return;
  const field=el.dataset.passField;
  if(field==='name'){
   const name=el.value.trim();
   if(renameWebGLPass(draft,currentIndex(),name)){renderEditor();record();}
   else el.value=pass.name;
  }else if(field){
   if(field==='scale'&&el.value&&el.validity.valid)pass.scale=Number(el.value);
   else if(field==='kind'||field==='entry'&&/^[A-Za-z_]\w*$/.test(el.value))pass[field]=el.value;
   el.value=pass[field];record();
  }else if(el.dataset.channel){
   const slot=Number(el.dataset.slot),key=el.dataset.channel;
   while(pass.channels.length<=slot)pass.channels.push(null);
   const old=pass.channels[slot];
   if(key==='type'){
    pass.channels[slot]=el.value==='none'?null:{type:el.value,filter:'linear',wrap:'clamp',
     ...(el.value==='buffer'?{pass:draft.passes.find(item=>item.name!==draft.output)?.name??''}:{src:'',flip:false})};
    renderPassControls();fields.querySelector('[data-channel=type][data-slot="'+slot+'"]')?.focus();
   }else if(old)old[key]=el.type==='checkbox'?el.checked:el.value;
   record();
  }
 });
 language.addEventListener('change',()=>{
  if(busy||!editable)return;
  const format=language.value;if(!Object.hasOwn(GPU_CASE_LABELS,format))return;
  readInput();
  if(draft.passes&&shaderLanguages.includes(format)){
   draft.language=format;delete draft.cpp;delete draft.shaderLanguage;
  }else if(draft.passes&&format==='cpp'){
   draft.shaderLanguage=draft.language;draft.language='cpp';draft.cpp='';
  }else if(shaderLanguages.includes(format)||format==='cpp'){
   const raw=draft.code??'';
   draft=readWebGLDraft({content:'',language:format,caption:draft.caption});
   if(format==='cpp')draft.cpp=raw;else draft.passes[0].source=raw;
  }else draft={language:format,caption:draft.caption,code:sourceText()};
  section=defaultSection();renderEditor();record();
 });
 shaderLanguage.addEventListener('change',()=>{if(!busy&&editable&&draft.language==='cpp'){draft.shaderLanguage=shaderLanguage.value;paint();renderPassControls();record();}});
 title.addEventListener('input',()=>{if(!busy&&editable){draft.caption=title.value;record('title');}});
 source.addEventListener('input',()=>{if(!busy&&editable){readInput();paint();record(section);}});
 source.addEventListener('paste',event=>{
  if(!editable||busy||source.readOnly||source.selectionStart!==0||source.selectionEnd!==source.value.length)return;
  const pasted=event.clipboardData?.getData('text/plain');
  if(!pasted||pasted.length>100000)return;
  const {code,language:tag}=unwrapGpuCode(pasted);
  const current=draft.shaderLanguage||draft.language;
  const format=detectGpuSourceLanguage(pasted,current);
  if(/^\s*[\[{]/.test(code)){
   let imported;
   try{imported=gpuSourceLanguage('case.json',JSON.parse(code));}catch{}
   if(imported){
    event.preventDefault();replaceDraft(code,imported);source.focus();return;
   }
  }
  if(section==='cpp'&&format===current&&code===pasted)return;
  if(!isField()&&format!==current){
   event.preventDefault();
   if(draft.language==='cpp'&&shaderLanguages.includes(format)&&currentPass()){
    draft.shaderLanguage=format;currentPass().source=code;renderEditor();record();
   }else replaceDraft(code,format);
   source.focus();source.setSelectionRange(code.length,code.length);return;
  }
  if(code!==pasted||tag){
   event.preventDefault();source.setRangeText(code,0,source.value.length,'end');
   source.dispatchEvent(new Event('input',{bubbles:true}));
  }
 });
 dialog.addEventListener('focusout',()=>history.separate());
 dialog.addEventListener('keydown',event=>{
  if(!busy&&!event.isComposing&&event.key==='Enter'&&(event.ctrlKey||event.metaKey)){
   event.preventDefault();event.stopPropagation();preview(true);return;
  }
  const shortcut=undoShortcut(event);
  if(!editable||!shortcut||nativeTextUndo(event.target))return;
  event.preventDefault();event.stopPropagation();
  if(busy)return;
  const next=history.step(shortcut==='redo');
  if(next){draft=structuredClone(next.draft);section=next.section;renderEditor();preview();setStatus();}
 });
 source.addEventListener('keydown',event=>{
  if(event.key==='Tab'&&!event.isComposing&&editable&&!source.readOnly&&!busy&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey){
   event.preventDefault();source.setRangeText('  ',source.selectionStart,source.selectionEnd,'end');source.dispatchEvent(new Event('input',{bubbles:true}));
  }
 });
 function showCopyForm(){
  if(!copyForm||busy)return;
  const caption=draft.caption.trim()||'渲染预览';
  copyForm.elements.name.value=caption.slice(0,117)+' 副本';
  copyForm.hidden=false;
  copyForm.elements.name.focus();copyForm.elements.name.select();
 }
 function hideCopyForm(){
  copyForm.hidden=true;get('[data-webgl-save-as]').focus();
 }
 async function persist({copy=false,name}={}){
  if(busy)return false;
  readInput();let saved=value();
  const controls=[...dialog.querySelectorAll('input,select,textarea,button')].filter(control=>!control.disabled);
  busy=true;status.textContent=copy?'正在另存…':'正在保存…';for(const control of controls)control.disabled=true;
  try{
   if(copy&&!name)throw Error('请输入资料名称');
   if(!copy&&typeof onSave!=='function')throw Error('当前窗口没有保存接口，请导出代码');
   if(saved.content.length>100000)throw Error('源码不能超过 100000 字符');
   if(saved.content.trim()&&['cpp',...shaderLanguages].includes(saved.language))normalizeGpuCase(saved.content,saved.language);
   const content=saved.content===base.content?original:saved.content;
   if(copy){
    const result=await onSaveAs({...saved,content,name});
    status.textContent=result?.status==='pending'?'另存已提交，正在等待确认。':`已另存为「${name}」${dirty()?' · 当前修改待保存':''}`;
    copyForm.hidden=true;
   }else{
    await onSave({...saved,content});original=content;base=saved;status.textContent='已保存';
   }
   return true;
  }catch(error){status.textContent=(copy?'另存失败：':'保存失败：')+error.message;return false;}
  finally{
   busy=false;for(const control of controls)control.disabled=false;
    if(copy&&copyForm.hidden)get('[data-webgl-save-as]').focus();
  }
 }
 get('[data-webgl-save]')?.addEventListener('click',()=>persist());
 get('[data-webgl-save-as]')?.addEventListener('click',showCopyForm);
 get('[data-webgl-copy-cancel]')?.addEventListener('click',hideCopyForm);
 copyForm?.addEventListener('submit',event=>{event.preventDefault();void persist({copy:true,name:copyForm.elements.name.value.trim()});});
 renderEditor();document.body.append(dialog);dialog.showModal();preview();
 bindPeers?.(dialog,{isDirty:dirty,isBusy:()=>busy,draft:value,replace(next){
  if(!Object.hasOwn(GPU_CASE_LABELS,next.language))return false;
  draft=readWebGLDraft(next);original=next.content;base=writeWebGLDraft(draft);
  section=defaultSection();renderEditor();history.reset(snapshot());preview();setStatus();
 }});
 if(saveAs)showCopyForm();
 return {close};
}
