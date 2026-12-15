import {MATERIAL_NODES,MATERIAL_OUTPUTS,materialSamples,normalizeMaterialGraph,materialInstanceOverrides} from './core/material-graph.js';
import {createMaterialPreview} from './material-preview.js';
import {esc,fileName} from './wiki-ui.js';

const outputId='$output';
const meshes={sphere:'材质球',plane:'平面',cube:'立方体'};
const blends={opaque:'不透明',masked:'遮罩',translucent:'半透明',additive:'加法混合'};
const types={float:'标量',vec2:'二维向量',vec3:'三维向量',vec4:'四维向量'};
const channels={r:'R',g:'G',b:'B',a:'A',rg:'RG',rgb:'RGB',rgba:'RGBA'};
const textureTypes=['textureParameter','textureObject','sampledTextureParameter','textureSample'];
const labels={...Object.fromEntries(Object.entries(MATERIAL_OUTPUTS).map(([key,val])=>[key,val.label])),
 value:'值',texture:'贴图',time:'时间',speed:'速度',alpha:'比例',min:'下限',max:'上限',
 exponent:'指数',base:'基础值',distance:'距离',condition:'开关'};

const title=node=>node.name||MATERIAL_NODES[node.type]?.label||node.type;
const signature=state=>JSON.stringify(state);
const own=(value,key)=>value&&Object.hasOwn(value,key);
const option=(value,label,selected='')=>`<option value="${esc(value)}"${value===selected?' selected':''}>${esc(label)}</option>`;
const options=(map,value)=>Object.entries(map).map(([id,label])=>option(id,label,value)).join('');
const button=(name,label,classes='quiet')=>`<button type="button" class="button ${classes} small" data-material-${name}>${label}</button>`;
const field=(label,control)=>`<label class="field"><span>${label}</span>${control}</label>`;
const number=(attribute,value)=>`<input type="number" step="any" ${attribute} value="${esc(value??0)}">`;
const message=error=>error?.message||String(error);

function markup(edit,saveAs){
 return `<header class="material-editor-header">
  <h2>材质编辑器</h2>
  <div class="material-editor-actions">
   ${edit?button('undo','撤销')+button('redo','重做'):''}
   ${button('original','下载原件')}
   ${saveAs?button('save-as','另存为'):''}
   ${edit?button('save','保存草稿','outline')+button('publish','发布材质','primary'):''}
   ${button('close','关闭')}
  </div>
  ${saveAs?`<form class="material-copy-form" data-material-copy hidden>
   ${field('新资料名称','<input name="name" required maxlength="120" data-material-copy-name>')}
   <button type="submit" class="button primary small" data-material-copy-save>另存新资料</button>
   ${button('copy-cancel','取消')}
  </form>`:''}
 </header>
 <section class="material-editor-workspace">
  <div class="material-editor-graph">
   <div class="material-graph-tools">
    <select data-material-function aria-label="材质图或函数" hidden></select>
    ${edit?`<select data-material-palette aria-label="节点类型"></select>${button('add','添加节点','outline')}
     <select data-material-samples aria-label="材质示例"></select>`:''}
    ${button('zoom-out','−')}${button('fit','适应图表')}${button('zoom-in','＋')}
    <output data-material-zoom>100%</output>
   </div>
   <div class="material-graph-scroll" data-material-scroll tabindex="0" aria-label="材质节点画布">
    <div class="material-graph-sheet" data-material-sheet>
     <div class="material-graph-surface" data-material-surface>
      <svg class="material-graph-wires" data-material-wires aria-hidden="true"></svg>
      <div data-material-nodes></div>
     </div>
    </div>
   </div>
   <div class="material-inspector" data-material-inspector></div>
  </div>
  <section class="material-preview-pane" aria-label="材质实时预览">
   <div class="material-preview-stage">
    <canvas data-material-canvas aria-label="拖动旋转预览，滚轮缩放"></canvas>
    <img data-material-cover alt="已发布材质封面" hidden>
   </div>
   <div class="material-preview-controls">
    ${button('pause','暂停')}
    ${field('时间','<input type="range" min="0" max="20" step="0.05" value="0" data-material-time>')}
    ${button('reset-time','回到起点')}
   </div>
   <p class="material-editor-status" data-material-preview-status role="status"></p>
   <div data-material-settings></div>
   <div data-material-instances></div>
   <details data-material-generated hidden><summary>已编译源码</summary><div data-material-code></div></details>
  </section>
 </section>
 <footer class="material-editor-footer">
  <span data-material-state role="status"></span><span data-material-feedback role="status"></span>
 </footer>`;
}

function pins(node,functions){
 if(node.type==='custom')return Object.keys(node.inputTypes||{});
 if(node.type==='functionCall')return Object.keys(functions?.find(fn=>fn.id===node.functionId)?.parameters||{});
 return Object.keys(MATERIAL_NODES[node.type]?.inputs||{});
}

function graphCard(node,{selected,nodeError,pending,editable,inputNames,left,top}){
 const isOutput=node.id===outputId;
 const inputs=inputNames.map(port=>`<button type="button" class="material-port material-port-in"
  data-material-in="${esc(port)}" data-connected="${Boolean(own(node.inputs,port))}"${editable?'':' disabled'}
  aria-label="${esc((labels[port]||port)+' · '+title(node))}">${esc(labels[port]||port)}</button>`).join('');
 return `<article class="material-node" data-material-node="${esc(node.id)}" data-selected="${node.id===selected}"
  data-error="${node.id===nodeError}" style="left:${left}px;top:${top}px">
  <button type="button" class="material-node-title" data-material-select aria-pressed="${node.id===selected}">${esc(title(node))}</button>
  ${isOutput?'':`<button type="button" class="material-port material-port-out" data-material-out data-armed="${pending?.node===node.id}"
  ${editable?'':' disabled'} aria-label="${esc(title(node)+'输出')}">输出</button>`}
  ${inputs}
 </article>`;
}

function download(blob,name){
 const url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=fileName(name);
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30_000);
}

export function mountMaterialEditor(root,{
 entry={},canEdit=true,loadAsset,saveDraft,publish,saveAs,
 uploadTexture,textures,openSaveAs=false,onClose,previewFactory=createMaterialPreview
}={}){
 const lifetime=new AbortController(),{signal}=lifetime;
 const read=name=>root.querySelector(`[data-material-${name}]`);
 const on=(target,event,handler)=>target?.addEventListener(event,handler,{signal});
 const graph=normalizeMaterialGraph(entry.graph||entry.published?.graph||{title:entry.title||'新材质'});
 let state={graph,source:entry.source??null,report:entry.report??null};
 let saved=entry.unsaved?'':signature(state);
 let published=entry.publishedCurrent?signature(graph):entry.published?.graph?signature(normalizeMaterialGraph(entry.published.graph)):'';
 let selected=outputId,scope='',instance='',pending=null,pointer=null,nodeError='';
 let operation=null,revision=0,compiledRevision=-1,artifact=null,paused=false,zoom=1,origin={x:0,y:0};
 let compileTimer=0,coverUrl;
 let mergeKey='',mergeTime=0;
 const undo=[],redo=[];

 root.classList.add('material-editor');
 root.innerHTML=markup(canEdit,canEdit&&!!saveAs);
 const surface=read('surface'),sheet=read('sheet'),scroll=read('scroll'),wires=read('wires');
 const preview=previewFactory(read('canvas'),{loadAsset,onError:error=>{
  if(signal.aborted)return;
  status('preview-status',message(error),true);showCover(compiledRevision<0);
 }});
 const resize=typeof ResizeObserver==='function'?new ResizeObserver(()=>{
  if(scroll.clientWidth>0){fit();resize.disconnect();}
 }):null;
 if(!scroll.clientWidth)resize?.observe(scroll);
 const samples=canEdit?materialSamples():[];
 if(canEdit){
  read('palette').innerHTML=Object.entries(MATERIAL_NODES).map(([id,spec])=>option(id,spec.label)).join('');
  read('samples').innerHTML=option('','材质示例')+samples.map((item,index)=>option(String(index),item.title)).join('');
 }
 if(entry.published?.coverAssetId&&loadAsset){
  void Promise.resolve().then(()=>loadAsset(entry.published.coverAssetId)).then(blob=>{
   if(signal.aborted||!(blob instanceof Blob)||!blob.type.startsWith('image/'))return;
   coverUrl=URL.createObjectURL(blob);read('cover').src=coverUrl;showCover(compiledRevision<0);
  }).catch(()=>{});
 }

 function status(name,text,error=false){
  if(signal.aborted)return;
  const item=read(name);item.textContent=text;item.dataset.error=String(error);
 }
 function showCover(show){read('cover').hidden=!show||!coverUrl;}
 function dirty(){return signature(state)!==saved;}
 function controls(){
  if(signal.aborted)return;
  const set=(name,disabled)=>{const element=read(name);if(element)element.disabled=disabled;};
  const current=signature(state.graph)===published;
  status('state',!canEdit?'只读':dirty()?'有未保存改动':current?'当前草稿已发布':published||entry.published?'草稿已保存 · 已发布版本保持不变':'草稿已保存 · 尚未发布');
  set('undo',!undo.length);set('redo',!redo.length);
  set('save',!!operation||!saveDraft||!dirty());
  set('publish',!!operation||!publish||compiledRevision!==revision||!artifact||current);
  for(const key of ['save-as','original','copy-save','copy-cancel','copy-name'])set(key,!!operation);
  read('original').hidden=!(state.source?.archiveAssetId||state.report?.pendingImport?.original?.archiveAssetId)||!loadAsset;
 }
 const scoped=()=>state.graph.functions?.find(item=>item.id===scope);
 const nodes=()=>scoped()?.nodes||state.graph.nodes;
 const find=id=>nodes().find(node=>node.id===id);
 function outputNode(){
  const fn=scoped();
  const inputs=fn?(fn.output?{value:fn.output}:{}):state.graph.outputs;
  return {id:outputId,type:'output',name:fn?'函数输出':'材质输出',x:Math.max(430,...nodes().map(node=>node.x+210)),y:54,inputs};
 }
 const inputNames=node=>node.id===outputId?(scoped()?['value']:Object.keys(MATERIAL_OUTPUTS)):pins(node,state.graph.functions);
 const card=id=>root.querySelector(`[data-material-node="${CSS.escape(id)}"]`);
 function endpoint(id,port){
  const pin=card(id)?.querySelector(port?`[data-material-in="${CSS.escape(port)}"]`:'[data-material-out]');
  if(!pin)return null;
  const box=pin.getBoundingClientRect(),base=surface.getBoundingClientRect();
  return {x:((port?box.left:box.right)-base.left)/zoom,y:(box.top+box.height/2-base.top)/zoom};
 }
 function drawWires(cursor){
  const paths=[];
  const add=(a,b,draft=false)=>{
   if(!a||!b)return;
   const bend=Math.max(36,Math.abs(b.x-a.x)*.48);
   paths.push(`<path${draft?' class="is-pending"':''} d="M ${a.x} ${a.y} C ${a.x+bend} ${a.y} ${b.x-bend} ${b.y} ${b.x} ${b.y}"/>`);
  };
  for(const node of [...nodes(),outputNode()]){
   for(const [port,value] of Object.entries(node.inputs||{}))add(endpoint(value.node),endpoint(node.id,port));
  }
  if(pending&&cursor)add(endpoint(pending.node),cursor,true);
  wires.innerHTML=paths.join('');
 }
 function applyZoom(next){
  zoom=Math.min(1.6,Math.max(.25,next));
  const width=outputNode().x+origin.x+220;
  const height=Math.max(390,...nodes().map(node=>node.y+origin.y+Math.max(205,inputNames(node).length*26+108)));
  surface.style.width=width+'px';surface.style.height=height+'px';surface.style.transform=`scale(${zoom})`;
  sheet.style.width=width*zoom+'px';sheet.style.height=height*zoom+'px';
  read('zoom').value=Math.round(zoom*100)+'%';drawWires();
 }
 function fit(){applyZoom(Math.min(1,(scroll.clientWidth-16)/surface.offsetWidth));scroll.scrollTo(0,0);}
 function selection(){
  for(const item of read('nodes').children){
   const active=item.dataset.materialNode===selected;
   item.dataset.selected=String(active);
   item.querySelector('[data-material-select]').setAttribute('aria-pressed',String(active));
   item.querySelector('[data-material-out]')?.setAttribute('data-armed',String(item.dataset.materialNode===pending?.node));
  }
 }
 function renderNodes(){
  origin={x:Math.max(0,...nodes().map(node=>18-node.x)),y:Math.max(0,...nodes().map(node=>18-node.y))};
  read('nodes').innerHTML=[...nodes(),outputNode()].map(node=>graphCard(node,{selected,nodeError,pending,editable:canEdit,
   inputNames:inputNames(node),left:node.x+origin.x,top:node.y+origin.y})).join('');
  applyZoom(zoom);
 }
 function select(id,locate=false){
  selected=id===outputId||find(id)?id:outputId;selection();renderInspector();
  if(locate)card(selected)?.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 function textureChoices(value){
  const list=typeof textures==='function'?textures():textures;
  const names=new Map((Array.isArray(list)?list:[]).map(item=>[item.id,item.name||item.title||item.id]));
  if(value&&!names.has(value))names.set(value,value);
  return option('','选择项目贴图')+[...names].map(([id,label])=>option(id,label,value)).join('');
 }
 function vectorFields(values,key,size){
  return `<div class="material-vector">${Array.from({length:size},(_,i)=>field('XYZW'[i],
   number(`${key}="${i}"${canEdit?'':' disabled'}`,values?.[i]))).join('')}</div>`;
 }
 function renderInspector(){
  const node=selected===outputId?outputNode():find(selected);
  if(!node){read('inspector').replaceChildren();return;}
  const fields=[],disabled=canEdit?'':' disabled',isOutput=node.id===outputId;
  const key=name=>`data-material-node-field="${name}"${disabled}`;
  const selectField=(label,name,map,value)=>field(label,`<select ${key(name)}>${options(map,value)}</select>`);
  const toggle=(label,name)=>field(label,`<input type="checkbox" ${key(name)}${node[name]?' checked':''}>`);
  if(isOutput&&scoped())fields.push(field('函数名称',`<input data-material-function-name value="${esc(scoped().title||scoped().id)}"${disabled}>`));
  if(/Parameter$/.test(node.type)||['staticSwitch','functionInput'].includes(node.type)){
   fields.push(field('参数名',`<input ${key('name')} value="${esc(node.name)}">`));
  }
  if(['scalar','scalarParameter'].includes(node.type)||node.type==='functionInput'&&(!node.outputType||node.outputType==='float')){
   fields.push(field('数值',number(key('value'),node.value)));
  }
  if(node.type==='scalarParameter'&&canEdit){
   const value=Number(node.value)||0,min=Math.min(0,Math.floor(value)),max=Math.max(1,Math.ceil(value));
   fields.push(field('调整数值',`<input type="range" min="${min}" max="${max}" step="any" value="${value}" ${key('value')}>`));
  }
  const typedVector=node.type==='vectorParameter'||node.type==='functionInput'&&/^vec[234]$/.test(node.outputType);
  if(/^vec[234]$/.test(node.type)||typedVector){
   const size=Number((node.outputType||node.type).at(-1))||4;
   fields.push(vectorFields(Array.isArray(node.value)?node.value:[],'data-material-vector',size));
  }
  if(node.type==='staticSwitch')fields.push(toggle('默认开启','value'));
  if(node.type==='channel')fields.push(selectField('通道','channel',channels,node.channel||'r'));
  if(['combine','vectorParameter','custom','functionInput'].includes(node.type)){
   const vectorOnly=['combine','vectorParameter'].includes(node.type);
   fields.push(selectField('输出类型','outputType',vectorOnly?{vec2:types.vec2,vec3:types.vec3,vec4:types.vec4}:types,node.outputType||(vectorOnly?'vec4':'float')));
  }
  if(node.type==='panner'){
   const speed=node.speed||node.value||[.25,0];
   fields.push(field('U 速度（未连线时）',number(key('speedU'),speed[0])),field('V 速度（未连线时）',number(key('speedV'),speed[1])),toggle('循环 UV','fractional'));
  }
  if(node.type==='fresnel'){
   fields.push(field('默认指数',number(key('exponent'),node.exponent??5)),field('默认基础值',number(key('base'),node.base??.04)));
  }
  if(node.type==='depthFade')fields.push(field('默认淡出距离',number(key('distance'),node.distance??.45)));
  if(textureTypes.includes(node.type)){
   fields.push(field('贴图',`<select ${key('assetId')}>${textureChoices(node.assetId)}</select>`));
   if(uploadTexture&&canEdit)fields.push(field('上传贴图','<input type="file" accept="image/png,image/jpeg,image/webp" data-material-upload>'));
   fields.push(
    selectField('颜色空间','colorSpace',{srgb:'sRGB',linear:'线性',normal:'法线'},node.colorSpace||'srgb'),
    selectField('边界采样','wrap',{repeat:'重复',clamp:'钳制',mirror:'镜像'},node.wrap||'repeat'),
    selectField('过滤','filter',{linear:'线性',nearest:'最近邻'},node.filter||'linear'));
  }
  if(node.type==='custom'){
   const inputText=Object.entries(node.inputTypes||{}).map(([name,type])=>name+': '+(type?.type||type)).join('\n');
   fields.push(selectField('语言','language',{hlsl:'HLSL',wgsl:'WGSL'},node.language||'hlsl'),
    field('输入定义（每行一个，例如 UV: vec2）',`<textarea rows="2" ${key('inputTypes')}>${esc(inputText)}</textarea>`),
    field('着色器函数体',`<textarea class="material-source-field" rows="4" spellcheck="false" ${key('code')}>${esc(node.code)}</textarea>`));
  }
  if(node.type==='functionCall'){
   const choices=(state.graph.functions||[]).filter(fn=>fn.id!==scope).map(fn=>option(fn.id,fn.title||fn.id,node.functionId)).join('');
   fields.push(field('调用函数',`<select ${key('functionId')}>${option('','选择材质函数')}${choices}</select>`));
  }
  const links=inputNames(node).filter(port=>own(node.inputs,port)).map(port=>{
   const link=node.inputs[port],upstream=find(link.node);
   return `<li><span>${esc(labels[port]||port)} ← ${esc(upstream?title(upstream):link.node)}</span>
    ${canEdit?`<select aria-label="${esc((labels[port]||port)+'输出分量')}" data-material-swizzle="${esc(port)}">
     ${option('value','全部',link.output||'value')}${options(channels,link.output)}</select>
     <button type="button" class="button quiet small" data-material-disconnect="${esc(port)}">断开</button>`:''}</li>`;
  }).join('');
  read('inspector').innerHTML=`<div class="material-inspector-heading"><strong>${esc(title(node))}</strong>
   ${!isOutput&&canEdit?button('remove','删除节点'):isOutput&&scoped()&&canEdit?button('remove-function','删除材质函数'):''}</div>
   ${fields.length?`<div class="material-field-grid">${fields.join('')}</div>`:''}
   ${links?`<ul class="material-inspector-links">${links}</ul>`:''}
   ${!fields.length&&!links&&canEdit?'<p>从节点输出拖到要连接的引脚，或依次点击两个引脚。</p>':''}`;
 }

 function renderSettings(){
  const graph=state.graph,disabled=canEdit?'':' disabled';
  const key=name=>`data-material-graph-field="${name}"${disabled}`;
  const previewKey=name=>`data-material-preview-field="${name}"${disabled}`;
  const wasOpen=read('settings').querySelector('details')?.open;
  read('settings').innerHTML=`<details${wasOpen?' open':''}><summary>材质和预览设置</summary>
   <div class="material-field-grid">
    ${field('名称',`<input ${key('title')} value="${esc(graph.title)}">`)}
    ${field('光照',`<select ${key('shading')}>${options({lit:'Default Lit',unlit:'Unlit'},graph.shading)}</select>`)}
    ${field('混合',`<select ${key('blend')}>${options(blends,graph.blend)}</select>`)}
    ${field('遮罩阈值',`<input type="number" min="0" max="1" step="0.01" ${key('maskThreshold')} value="${graph.maskThreshold}"${canEdit&&graph.blend!=='masked'?' disabled':''}>`)}
    ${field('双面',`<input type="checkbox" ${key('doubleSided')}${graph.doubleSided?' checked':''}>`)}
    ${field('预览模型',`<select ${previewKey('mesh')}>${options(meshes,graph.preview.mesh)}</select>`)}
    ${field('预览背景',`<select ${previewKey('background')}>${options({dark:'深色',light:'浅色'},graph.preview.background)}</select>`)}
    ${field('C++ 参数接口',`<select ${key('cppMode')}>${options({typed:'命名参数结构',legacy:'原有索引接口'},graph.cppMode)}</select>`)}
    ${field('C++ 预览驱动',`<textarea class="material-source-field" rows="4" spellcheck="false" ${key('cpp')}>${esc(graph.cpp)}</textarea>`)}
   </div></details>`;
 }

 function renderScopes(){
  const funcs=state.graph.functions||[], selectScope=read('function');
  selectScope.hidden=!canEdit&&!funcs.length;
  selectScope.innerHTML=option('','主材质图',scope)+funcs.map(fn=>option(fn.id,fn.title||fn.id,scope)).join('')+
   (canEdit?option('$new','＋ 新建材质函数'):'');
  if(canEdit){
   const functionPin=[...read('palette').options].find(item=>item.value==='functionInput');
   functionPin.disabled=!scope;
   if(functionPin.selected&&functionPin.disabled)read('palette').value='scalar';
   const functionCall=[...read('palette').options].find(item=>item.value==='functionCall');
   functionCall.disabled=!funcs.some(fn=>fn.id!==scope);
   if(functionCall.selected&&functionCall.disabled)read('palette').value='scalar';
  }
 }

 function renderInstances(){
  const graph=state.graph,items=graph.instances||[],active=items.find(item=>item.id===instance);
  const vars=new Map([...graph.nodes,...(graph.functions||[]).flatMap(fn=>fn.nodes)]
   .filter(node=>node.name&&(/Parameter$/.test(node.type)||node.type==='staticSwitch')).map(node=>[node.name,node]));
  const disabled=canEdit?'':' disabled';
  if(!items.length&&!canEdit){read('instances').replaceChildren();return;}
  let inherited={},inheritError='';
  if(active){
   try{inherited=materialInstanceOverrides(graph,active.parentId);}
   catch(error){inheritError=message(error);}
  }
  const params=active?[...vars].map(([name,node])=>{
   const custom=own(active.parameters,name),key=`data-material-instance-value="${esc(name)}"${disabled}`;
   const current=active.parameters[name]??inherited[name]??node.value??node.assetId;
   let input;
   if(textureTypes.includes(node.type))input=`<select ${key}>${textureChoices(current)}</select>`;
   else if(node.type==='staticSwitch')input=`<input type="checkbox" ${key}${current?' checked':''}>`;
   else if(node.type==='vectorParameter'){
    const count=Number((node.outputType||'vec4').at(-1));
    input=`<div class="material-vector">${Array.from({length:count},(_,index)=>number(`${key} data-material-component="${index}" aria-label="${'XYZW'[index]}"`,current?.[index])).join('')}</div>`;
   }else input=number(key,current);
   return `<div class="material-instance-param">${field(esc(name),input)}
    ${custom&&canEdit?`<button type="button" class="button quiet small" data-material-inherit="${esc(name)}">恢复继承</button>`:''}</div>`;
  }).join(''):'';
  const wasOpen=read('instances').querySelector('details')?.open;
  const parentChoices=items.filter(item=>item.id!==instance).map(item=>option(item.id,item.title||item.id,active?.parentId)).join('');
  read('instances').innerHTML=`<details${wasOpen?' open':''}><summary>材质实例</summary>
   <div class="material-editor-actions">
    <select data-material-instance aria-label="预览实例">${option('','主材质',instance)}${items.map(item=>option(item.id,item.title||item.id,instance)).join('')}</select>
    ${canEdit?button('add-instance','新建实例'):''}
    ${canEdit&&active?button('use-instance','设为文档预览'):''}
    ${canEdit&&active?button('remove-instance','删除实例'):''}
    ${canEdit&&!active&&graph.preview.instanceId?button('use-instance','文档预览使用主材质'):''}
   </div>
   ${active?`<div class="material-field-grid">
    ${field('实例名称',`<input data-material-instance-field="title" value="${esc(active.title||active.id)}"${disabled}>`)}
    ${field('父级',`<select data-material-instance-field="parentId"${disabled}>${option('','主材质')}${parentChoices}</select>`)}
    </div>`:''}
   ${inheritError?`<p data-error="true">${esc(inheritError)}</p>`:''}
   ${params?`<div class="material-instance-params">${params}</div>`:''}
  </details>`;
 }

 function renderCode(){
  const code=[['WGSL',artifact?.shader||artifact?.source],['C++',artifact?.cpp]].filter(([,value])=>typeof value==='string'&&value);
  read('generated').hidden=!code.length;
  read('code').innerHTML=code.map(([label,value])=>field(label,`<textarea class="material-source-field" spellcheck="false" rows="7" readonly>${esc(value)}</textarea>`)).join('');
 }

 function queueCompile(){
  const version=++revision,candidate=state.graph,active=instance;
  clearTimeout(compileTimer);preview.cancelPending?.();status('preview-status','正在更新预览…');
  compileTimer=setTimeout(async()=>{
   try{
    const result=await preview.setGraph(candidate,{instanceId:active});
    if(signal.aborted||version!==revision||!result)return;
    artifact=result;compiledRevision=version;nodeError='';
    status('preview-status','预览已更新');showCover(false);renderCode();
   }catch(error){
    if(signal.aborted||version!==revision)return;
    nodeError=error.nodeId||'';
    status('preview-status',message(error)+(error.line?`（第 ${error.line} 行）`:''),true);
    showCover(compiledRevision<0);
   }
   for(const item of read('nodes').children)item.dataset.error=String(item.dataset.materialNode===nodeError);
   controls();
  },120);
 }
 function refresh({inspector=true,compile=true,full=true}={}){
  renderNodes();
  if(inspector)renderInspector();
  if(full){renderScopes();renderSettings();renderInstances();}
  if(compile)queueCompile();
  controls();
 }
 function commit(next,{key='',...refreshOptions}={}){
  if(!canEdit)return;
  try{next={...next,graph:normalizeMaterialGraph(next.graph)};}
  catch(error){status('feedback',message(error),true);return;}
  if(signature(next)===signature(state))return;
  const now=performance.now();
  if(!key||key!==mergeKey||now-mergeTime>700){undo.push(state);if(undo.length>60)undo.shift();}
  mergeKey=key;mergeTime=now;redo.length=0;state=next;refresh(refreshOptions);
 }
 function alter(patch,options){commit({...state,graph:{...state.graph,...patch}},options);}
 function replaceScoped(patch,options){
  if(!scoped()){alter(patch,options);return;}
  alter({functions:state.graph.functions.map(fn=>fn.id===scope?{...fn,...patch}:fn)},options);
 }
 function replaceNode(id,patch,options){
  const nextNodes=nodes().map(node=>node.id===id?{...node,...patch}:node);
  if(scoped()&&find(id)?.type==='functionInput'){
   const previous=find(id),next=nextNodes.find(node=>node.id===id);
   const parameters={...scoped().parameters};
   if(previous.name!==next.name){
    if(!next.name||own(parameters,next.name)){status('feedback','函数输入需要使用唯一名称',true);return;}
    delete parameters[previous.name];
   }
   parameters[next.name]={type:next.outputType||'float',value:next.value??0};
   replaceScoped({nodes:nextNodes,parameters},options);return;
  }
  replaceScoped({nodes:nextNodes},options);
 }
 function history(from,to){
  if(!canEdit||!from.length)return;
  to.push(state);state=from.pop();mergeKey='';pending=null;
  if(!scoped())scope='';
  if(!state.graph.instances?.some(item=>item.id===instance))instance='';
  if(!find(selected))selected=outputId;
  refresh();
 }
 function newId(){return 'item_'+crypto.randomUUID().replace(/-/g,'');}
 function addNode(){
  const type=read('palette').value;
  if(!MATERIAL_NODES[type]||!canEdit||type==='functionInput'&&!scoped())return;
  const id=newId(),x=Math.round(scroll.scrollLeft/zoom)-origin.x+36+nodes().length%4*30;
  const y=Math.round(scroll.scrollTop/zoom)-origin.y+46+nodes().length%5*34;
  const node={id,type,x,y,inputs:{}};
  if(/Parameter$/.test(type)||['staticSwitch','functionInput'].includes(type))node.name=type+'_'+(nodes().length+1);
  if(type==='custom')Object.assign(node,{language:'hlsl',code:'return 0.0;',inputTypes:{},outputType:'float'});
  if(type==='functionCall')node.functionId=state.graph.functions?.find(fn=>fn.id!==scope)?.id||'';
  if(type==='functionInput'){
   replaceScoped({nodes:[...nodes(),node],parameters:{...scoped().parameters,[node.name]:{type:'float',value:0}}});
  }else replaceScoped({nodes:[...nodes(),node]});
  pending=null;select(id,true);card(id)?.querySelector('[data-material-select]').focus({preventScroll:true});
 }
 function removeNode(){
  if(!canEdit||selected===outputId)return;
  const id=selected,removed=find(id);
  const exclude=inputs=>Object.fromEntries(Object.entries(inputs||{}).filter(([,pin])=>pin.node!==id));
  const remaining=nodes().filter(node=>node.id!==id).map(node=>({...node,inputs:exclude(node.inputs)}));
  selected=outputId;pending=null;
  const fn=scoped();
  if(fn){
   const parameters={...fn.parameters};
   if(removed?.type==='functionInput')delete parameters[removed.name];
   replaceScoped({nodes:remaining,output:fn.output?.node===id?undefined:fn.output,parameters});
  }else alter({nodes:remaining,outputs:exclude(state.graph.outputs)});
  status('feedback','节点已删除，可撤销');
 }
 function changeLink(id,port,link){
  const node=id===outputId?outputNode():find(id);
  if(!canEdit||!node||!inputNames(node).includes(port))return;
  const inputs={...node.inputs};
  if(link)inputs[port]=link;else delete inputs[port];
  if(node.id!==outputId)replaceNode(id,{inputs});
  else if(scoped())replaceScoped({output:inputs.value});
  else alter({outputs:inputs});
 }
 function connect(id,port){
  if(!pending||!canEdit)return;
  if(id===pending.node){status('feedback','节点无法连接到自己的输入',true);return;}
  const source=pending;pending=null;selected=id;changeLink(id,port,{node:source.node});
  selection();drawWires();
 }
 function setScope(next){
  pending=null;selected=outputId;
  if(next==='$new'){
   const functions=state.graph.functions||[];
   scope=newId();
   alter({functions:[...functions,{id:scope,title:'材质函数 '+(functions.length+1),nodes:[],parameters:{}}]});
  }else{scope=next;renderScopes();renderNodes();renderInspector();}
  fit();
 }
 function changeInstance(patch){
  const instances=state.graph.instances.map(item=>item.id===instance?{...item,...patch}:item);
  try{materialInstanceOverrides({...state.graph,instances},instance);}
  catch(error){status('feedback',message(error),true);renderInstances();return;}
  alter({instances});
 }
 function addInstance(){
  const items=state.graph.instances||[],parentId=instance;
  instance=newId();
  alter({instances:[...items,{id:instance,title:'材质实例 '+(items.length+1),...(parentId&&{parentId}),parameters:{}}]});
 }
 function removeInstance(){
  const active=state.graph.instances?.find(item=>item.id===instance);
  if(!active)return;
  const instances=state.graph.instances.filter(item=>item.id!==instance).map(item=>item.parentId===instance?
   {...item,parentId:active.parentId||'',parameters:{...active.parameters,...item.parameters}}:item);
  const preview={...state.graph.preview};
  if(preview.instanceId===instance)preview.instanceId=active.parentId||'';
  instance=preview.instanceId||'';alter({instances,preview});
  status('feedback','已删除实例，可撤销');
 }
 function removeFunction(){
  const funcs=state.graph.functions||[];
  if([state.graph,...funcs].some(item=>item.id!==scope&&item.nodes.some(node=>node.type==='functionCall'&&node.functionId===scope))){
   status('feedback','先移除此函数的调用节点，再删除函数',true);return;
  }
  const functions=funcs.filter(fn=>fn.id!==scope);
  scope='';pending=null;selected=outputId;alter({functions});fit();
  status('feedback','已删除材质函数，可撤销');
 }
 function instanceValue(input){
  const active=state.graph.instances?.find(item=>item.id===instance);
  if(!active)return;
  const name=input.dataset.materialInstanceValue,parameters={...active.parameters};
  let value=readValue(input);
  if(input.type==='number'&&!Number.isFinite(value))return;
  if(input.dataset.materialComponent!==undefined){
   const parent=materialInstanceOverrides(state.graph,active.parentId);
   const defaults=[...state.graph.nodes,...(state.graph.functions||[]).flatMap(fn=>fn.nodes)].find(node=>node.name===name)?.value;
   const old=parameters[name]??parent[name]??defaults??[];
   const count=input.parentNode.querySelectorAll('[data-material-component]').length;
   const next=Array.from({length:count},(_,index)=>old[index]??0);
   next[Number(input.dataset.materialComponent)]=value;value=next;
  }
  parameters[name]=value;
  changeInstance({parameters});
 }
 function readValue(field){
  if(field.type==='checkbox')return field.checked;
  if(['number','range'].includes(field.type))return field.valueAsNumber;
  return field.value;
 }
 function nodeValue(input,live=false){
  const id=selected,node=find(id);
  if(!node||!canEdit)return;
  const property=input.dataset.materialNodeField??'value';
  let value=readValue(input);
  if(node.type==='staticSwitch'&&property==='value')value=Number(value);
  if(input.type==='number'&&!Number.isFinite(value))return;
  if(input.dataset.materialVector!==undefined){
   const previous=Array.isArray(node.value)?node.value:[];
   const count=input.closest('.material-vector').querySelectorAll('[data-material-vector]').length;
   const next=Array.from({length:count},(_,index)=>previous[index]??0);
   next[Number(input.dataset.materialVector)]=value;value=next;
  }
  const patch={[property]:value};
  if(property==='speedU'||property==='speedV'){
   const speed=[...(node.speed||node.value||[.25,0])];
   speed[property==='speedU'?0:1]=value;patch.speed=speed;delete patch[property];
  }
  if(property==='inputTypes'){
   const rows=value.split(/\r?\n/).map(text=>text.trim()).filter(Boolean);
   if(rows.some(text=>!/^([A-Za-z][A-Za-z0-9_]*)\s*:\s*(float|vec[234])$/.test(text))){
    status('feedback','每行输入定义应使用“名称: float / vec2 / vec3 / vec4”格式',true);return;
   }
   patch.inputTypes=Object.fromEntries(rows.map(text=>text.split(':').map(part=>part.trim())).map(([name,type])=>
    [name,node.inputTypes?.[name]?.type===type?node.inputTypes[name]:type]));
   patch.inputs=Object.fromEntries(Object.entries(node.inputs||{}).filter(([port])=>own(patch.inputTypes,port)));
  }
  if(property==='functionId'){
   const params=state.graph.functions?.find(fn=>fn.id===value)?.parameters;
   patch.inputs=Object.fromEntries(Object.entries(node.inputs||{}).filter(([port])=>own(params,port)));
  }
  if(property==='value'&&node.name&&['scalarParameter','vectorParameter'].includes(node.type)){
   let inherited={};
   try{inherited=materialInstanceOverrides(state.graph,instance);}catch{}
   if(!own(inherited,node.name))preview.setParameters({[node.name]:value});
  }
  replaceNode(id,patch,{key:live?id+property:'',inspector:!live,full:!live});
  if(live&&node.type==='scalarParameter'&&property==='value'){
   const other=Array.from(read('inspector').querySelectorAll('[data-material-node-field=value]')).find(field=>field!==input);
   if(other){
    if(other.type==='range'){
     other.min=String(Math.min(Number(other.min),Math.floor(value)));
     other.max=String(Math.max(Number(other.max),Math.ceil(value)));
    }
    other.value=String(value);
   }
  }
 }

 async function run(action,callback){
  if(signal.aborted||operation)return;
  operation=action;controls();status('feedback',action+'…');
  try{await callback();}catch(error){status('feedback',message(error),true);}
  finally{operation=null;controls();}
 }
 function showSaveAs(){
  const form=read('copy');
  if(!form||operation)return;
  form.hidden=false;
  const name=read('copy-name');name.value=state.graph.title.slice(0,116)+'（副本）';name.focus();name.select();
 }
 function closeSaveAs(){
  read('copy').hidden=true;read('save-as').focus();
 }
 async function save(copyName){
  const copy=copyName!==undefined,callback=copy?saveAs:saveDraft,target=structuredClone(state);
  if(!callback||!canEdit||!copy&&!dirty())return;
  const name=copy?copyName.trim():target.graph.title;
  if(!name){status('feedback','请输入新资料名称',true);return;}
  if(copy)target.graph.title=name;
  await run(copy?'正在另存':'正在保存草稿',async()=>{
   const result=await callback(target.graph,{source:target.source,report:target.report,name,signal});
   if(signal.aborted)return;
   if(!copy)saved=signature(target);
   if(copy)read('copy').hidden=true;
   status('feedback',copy?(result?.status==='pending'?'另存已提交，正在等待确认。':`已另存为「${name}」`):'草稿已保存');
  });
  if(copy&&!signal.aborted&&read('copy').hidden)read('save-as').focus();
 }
 async function publishDraft(){
  if(!publish||!canEdit||revision!==compiledRevision||!artifact)return;
  const target=structuredClone(state),version=revision;
  const publicationInstance=target.graph.preview.instanceId||'';
  const useDisplayed=instance===publicationInstance;
  await run('正在发布',async()=>{
   const compiled=useDisplayed?artifact:await preview.setGraph(target.graph,{instanceId:publicationInstance});
   if(!compiled||version!==revision||signature(target)!==signature(state))throw Error('材质已更改，请等待预览更新后重新发布');
   const cover=await preview.captureCover();
   signal.throwIfAborted();
   if(version!==revision||signature(target)!==signature(state))throw Error('材质已更改，请等待预览更新后重新发布');
   await publish(target.graph,{source:target.source,report:target.report,artifact:compiled,cover,signal});
   if(signal.aborted)return;
   saved=signature(target);published=signature(target.graph);
   status('feedback','已发布，引用此资料的文档将使用该版本');
  });
  if(!signal.aborted&&!useDisplayed&&version===revision)queueCompile();
 }
 async function original(source){
  if(!source?.archiveAssetId||!loadAsset)return;
  await run('正在读取导入原件',async()=>{
   const blob=await loadAsset(source.archiveAssetId);
   if(signal.aborted)return;
   if(!(blob instanceof Blob)||!blob.size)throw Error('找不到已保存的导入原件');
  const name=source.archiveName||source.filename||source.path?.split('/').at(-1)||state.graph.title;
   download(blob,/\.zip$/i.test(name)?name:name+'.zip');
   status('feedback','已下载导入原件');
  });
 }

 const actions={
  add:addNode,remove:removeNode,undo:()=>history(undo,redo),redo:()=>history(redo,undo),
  save:()=>void save(),'save-as':showSaveAs,'copy-cancel':closeSaveAs,publish:()=>void publishDraft(),
  original:()=>original(state.source?.archiveAssetId?state.source:state.report?.pendingImport?.original),close:()=>onClose?.(),
  'zoom-out':()=>applyZoom(zoom/1.2),'zoom-in':()=>applyZoom(zoom*1.2),fit,
  pause:()=>{paused=!paused;preview.pause(paused);read('pause').textContent=paused?'播放':'暂停';},
  'reset-time':()=>{read('time').value='0';preview.setTime(0);},
  'add-instance':addInstance,'remove-instance':removeInstance,'remove-function':removeFunction,
  'use-instance':()=>alter({preview:{...state.graph.preview,instanceId:instance}})
 };
 on(root,'click',event=>{
  const target=event.target.closest('button');
  if(!target)return;
  const card=target.closest('[data-material-node]');
  if(card){
   const id=card.dataset.materialNode;
   if(target.hasAttribute('data-material-select'))select(id);
   if(canEdit&&target.hasAttribute('data-material-out')){pending={node:id};select(id);drawWires();}
   if(target.dataset.materialIn!==undefined){
    if(pending)connect(id,target.dataset.materialIn);else select(id);
   }
   return;
  }
  const {materialDisconnect,materialInherit}=target.dataset;
  if(materialDisconnect!==undefined)changeLink(selected,materialDisconnect,null);
  if(materialInherit!==undefined){
   const params={...state.graph.instances?.find(item=>item.id===instance)?.parameters};
   delete params[materialInherit];changeInstance({parameters:params});
  }
  for(const [name,action] of Object.entries(actions))if(target===read(name)){action();break;}
 });
 on(read('copy'),'submit',event=>{
  event.preventDefault();void save(read('copy-name').value);
 });
 on(root,'change',event=>{
  const input=event.target;
  if(input===read('function')){setScope(input.value);return;}
  if(input===read('instance')){instance=input.value;renderInstances();queueCompile();controls();return;}
  if(!canEdit)return;
  if(input===read('samples')&&input.value!==''){
   const graph=samples[Number(input.value)];input.value='';
   scope='';instance='';selected=outputId;pending=null;commit({graph,source:null,report:null});fit();return;
  }
  if(input.dataset.materialGraphField!==undefined){
   const value=readValue(input);
   if(input.type==='number'&&!Number.isFinite(value))return;
   const field=input.dataset.materialGraphField;
   const patch={[field]:value};
   if(field==='blend'&&/translucent|additive/.test(value)&&!/translucent|additive/.test(state.graph.blend))patch.preview={...state.graph.preview,mesh:'plane'};
   alter(patch);return;
  }
  if(input.dataset.materialPreviewField!==undefined){alter({preview:{...state.graph.preview,[input.dataset.materialPreviewField]:input.value}});return;}
  if(input.dataset.materialFunctionName!==undefined){replaceScoped({title:input.value.trim()||'材质函数'});return;}
  if(input.dataset.materialNodeField!==undefined||input.dataset.materialVector!==undefined){nodeValue(input);return;}
  if(input.dataset.materialInstanceField!==undefined){changeInstance({[input.dataset.materialInstanceField]:input.value});return;}
  if(input.dataset.materialInstanceValue!==undefined){
   try{instanceValue(input);}catch(error){status('feedback',message(error),true);}
   return;
  }
  if(input.dataset.materialSwizzle!==undefined){
   const port=input.dataset.materialSwizzle,link=(selected===outputId?outputNode():find(selected))?.inputs?.[port];
   if(link)changeLink(selected,port,{node:link.node,...(input.value!=='value'&&{output:input.value})});
   return;
  }
  if(input.dataset.materialUpload!==undefined&&input.files[0]){
   const file=input.files[0],id=selected,uploadScope=scope;
   void run('正在上传贴图',async()=>{
    const result=await uploadTexture(file,{signal});
    if(signal.aborted)return;
    const assetId=typeof result==='string'?result:result?.id||result?.assetId;
    if(!assetId)throw Error('贴图上传未返回资料标识');
    if(uploadScope===scope&&find(id))replaceNode(id,{assetId});
    else if(!uploadScope)alter({nodes:state.graph.nodes.map(node=>node.id===id?{...node,assetId}:node)});
    else alter({functions:state.graph.functions.map(fn=>fn.id===uploadScope?{...fn,nodes:fn.nodes.map(node=>node.id===id?{...node,assetId}:node)}:fn)});
    status('feedback','贴图已加入项目');
   });
  }
 });
 on(root,'input',event=>{
  const input=event.target;
  if(input===read('time')){
   paused=true;preview.pause(true);read('pause').textContent='播放';preview.setTime(Number(input.value));return;
  }
  if(['code','value'].includes(input.dataset.materialNodeField)&&input.type!=='checkbox'||input.dataset.materialVector!==undefined)nodeValue(input,true);
 });
 on(root,'keydown',event=>{
  if(event.isComposing)return;
  const writing=event.target.matches('input,textarea,select,[contenteditable]');
  const modifier=event.ctrlKey||event.metaKey,key=event.key.toLowerCase();
  if(modifier&&key==='s'&&canEdit){
   event.preventDefault();event.stopPropagation();
   const copy=read('copy');
   void save(copy&&!copy.hidden?read('copy-name').value:undefined);return;
  }
  if(!writing&&modifier&&['z','y'].includes(key)&&canEdit){
   event.preventDefault();event.stopPropagation();
   if(event.shiftKey||key==='y')history(redo,undo);else history(undo,redo);
  }
  if(!writing&&(key==='delete'||key==='backspace')&&canEdit&&selected!==outputId){
   event.preventDefault();event.stopPropagation();removeNode();
  }
  if(key==='escape'){
   if(read('copy')&&!read('copy').hidden&&!operation){event.preventDefault();event.stopPropagation();closeSaveAs();return;}
   if(pending){event.preventDefault();event.stopPropagation();pending=null;selection();drawWires();}
  }
 });

 function graphPoint(event){
  const box=surface.getBoundingClientRect();
  return {x:(event.clientX-box.left)/zoom,y:(event.clientY-box.top)/zoom};
 }
 on(scroll,'pointerdown',event=>{
  if(event.button!==0||!canEdit||pointer)return;
  const pin=event.target.closest('[data-material-out]');
  const hit=pin||event.target.closest('[data-material-select]');
  if(!hit)return;
  const node=find(hit.closest('[data-material-node]').dataset.materialNode);
  if(node)pointer={id:event.pointerId,node,source:!!pin,start:graphPoint(event),moved:false};
 });
 on(root,'pointermove',event=>{
  if(!pointer||pointer.id!==event.pointerId)return;
  const current=graphPoint(event),dx=current.x-pointer.start.x,dy=current.y-pointer.start.y;
  if(!pointer.moved&&Math.hypot(dx,dy)<4)return;
  if(!pointer.moved){
   pointer.moved=true;scroll.setPointerCapture(event.pointerId);
   if(pointer.source){pending={node:pointer.node.id};select(pointer.node.id);}
  }
  if(pointer.source){drawWires(current);return;}
  const element=card(pointer.node.id);
  pointer.x=Math.round(pointer.node.x+dx);pointer.y=Math.round(pointer.node.y+dy);
  element.style.left=(pointer.x+origin.x)+'px';element.style.top=(pointer.y+origin.y)+'px';drawWires();
 });
 function endDrag(event,cancelled){
  if(!pointer||pointer.id!==event.pointerId)return;
  const action=pointer;pointer=null;
  if(scroll.hasPointerCapture(event.pointerId))scroll.releasePointerCapture(event.pointerId);
  if(!action.moved)return;
  if(action.source){
   const input=!cancelled&&document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-material-in]');
   if(input&&root.contains(input))connect(input.closest('[data-material-node]').dataset.materialNode,input.dataset.materialIn);
   else{pending=null;selection();drawWires();}
  }else if(cancelled)renderNodes();
  else{selected=action.node.id;replaceNode(selected,{x:action.x,y:action.y},{compile:false});}
 }
 on(root,'pointerup',event=>endDrag(event,false));
 on(root,'pointercancel',event=>endDrag(event,true));
 on(scroll,'lostpointercapture',event=>endDrag(event,true));
 on(scroll,'wheel',event=>{
  if(!event.ctrlKey&&!event.metaKey)return;
  event.preventDefault();applyZoom(zoom*(event.deltaY<0?1.12:1/1.12));
 });
 instance=state.graph.preview.instanceId||'';
 refresh();fit();
 if(openSaveAs)showSaveAs();
 return {
  hasUnsavedChanges:dirty,
  isBusy:()=>!!operation,
  dispose(){
   if(signal.aborted)return;
   lifetime.abort();resize?.disconnect();clearTimeout(compileTimer);preview.dispose();
   if(coverUrl)URL.revokeObjectURL(coverUrl);
   root.classList.remove('material-editor');root.replaceChildren();
  }
 };
}
