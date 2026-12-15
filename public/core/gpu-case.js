import {isArchivedRendering} from './render-archive.js';

export const GPU_CASE_LANGUAGES = ['javascript','html','shadertoy','glsl','wgsl','hlsl','cpp'];
export const GPU_CASE_LABELS = {
 javascript:'JavaScript',html:'完整 HTML',shadertoy:'ShaderToy GLSL',glsl:'GLSL ES',wgsl:'WGSL · WebGPU',hlsl:'HLSL',cpp:'C++ 与着色器',
};
export const GPU_CASE_EXTENSIONS = {javascript:'js',html:'html',shadertoy:'glsl',glsl:'frag',wgsl:'wgsl',hlsl:'hlsl',cpp:'cpp'};
export const gpuCaseLanguage = value => GPU_CASE_LANGUAGES.includes(value) ? value : 'javascript';
export const gpuSourceLanguage = (filename,data) => {
 const ext=String(filename).toLowerCase().split('.').at(-1);
 if(ext==='json'){
  const shader=data?.Shader??data?.shader??data;
  if(Array.isArray(shader)?Array.isArray(shader[0]?.renderpass):Array.isArray(shader?.renderpass))return 'shadertoy';
  if(typeof data?.cpp==='string')return 'cpp';
  if(Array.isArray(data?.passes)&&['shadertoy','glsl','wgsl','hlsl'].includes(data.language))return data.language;
  return null;
 }
 const formats={shadertoy:'shadertoy',glsl:'glsl',frag:'glsl',wgsl:'wgsl',hlsl:'hlsl',js:'javascript',webgl:'javascript',htm:'html',html:'html'};
 return Object.hasOwn(formats,ext)?formats[ext]:null;
};

export function unwrapGpuCode(source) {
 const code=String(source??'');
 const match=/^\s*(\x60{3,}|~{3,})([\w+-]*)[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*\s*$/.exec(code);
 if(!match)return {code,language:null};
 const tag=match[2].toLowerCase();
 const language=tag==='javascript'?'javascript':tag==='c++'?'cpp':gpuSourceLanguage('code.'+tag);
 return {code:match[3],language};
}

export function detectGpuSourceLanguage(source,current) {
 if(current==='material'||isArchivedRendering(current))return current;
 const {code,language}=unwrapGpuCode(source),fallback=gpuCaseLanguage(current);
 if(/^\s*[\[{]/.test(code)){
  try{const detected=gpuSourceLanguage('case.json',JSON.parse(code));if(detected)return detected;}catch{}
 }
 if(language&&language!=='cpp')return language;
 if(fallback==='html'&&/^\s*<(?:!|[a-z])/i.test(code))return fallback;
 const tokens=code.replace(/\x60(?:\\[\s\S]|[^\x60\\])*\x60|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');
 if(/\bvoid\s+mainImage\s*\(\s*(?:out|inout)\s+(?:(?:lowp|mediump|highp)\s+)?vec4\b/.test(tokens)){
  return fallback==='glsl'?'glsl':'shadertoy';
 }
 return fallback;
}

function requireCase(condition,message){
 if(!condition)throw Error(message);
}
function parseJson(source){
 try{return JSON.parse(source);}catch(error){throw Error('图形案例 JSON 无法解析：'+error.message);}
}
const shaderToyInputTypes={buffer:'buffer',texture:'texture',keyboard:'keyboard',cubemap:'cubemap',volume:'volume',video:'video',music:'music',musicstream:'music',mic:'mic',webcam:'webcam'};
const shaderToyPassOrder=['Common','Buffer A','Buffer B','Buffer C','Buffer D','Cubemap A','Sound','Image'];

function shaderToyCase(model){
 const shader=model?.Shader??model?.shader??model??{};
 if(Array.isArray(shader))return shaderToyCase(shader[0]??{});
 const records=shader.renderpass;
 if(!Array.isArray(records))return model;
 const names=new Map();
 const ordered=records.map((record,index)=>{
  const type=String(record.type||'').toLowerCase();
  const name=type==='image'?'Image':type==='common'?'Common':type==='sound'?'Sound':record.name||(type==='cubemap'?'Cubemap A':'Buffer '+String.fromCharCode(65+index));
  requireCase(typeof record.code==='string','ShaderToy Pass 缺少源码：'+name);
  for(const output of record.outputs??[])names.set(String(output.id),name);
  return {name,type,record};
 }).sort((a,b)=>shaderToyPassOrder.indexOf(a.name)-shaderToyPassOrder.indexOf(b.name));
 return {
  common:ordered.filter(pass=>pass.type==='common').map(pass=>pass.record.code).join('\n'),
  passes:ordered.filter(pass=>pass.type!=='common').map(({name,type,record})=>{
   const channels=Array(4).fill(null);
   for(const input of record.inputs??[]){
    const slot=Number(input.channel),kind=shaderToyInputTypes[input.ctype??input.type];
    requireCase(Number.isInteger(slot)&&slot>=0&&slot<4&&kind,'ShaderToy 通道类型无效：'+name);
    const target=names.get(String(input.id));
    channels[slot]={type:target?'buffer':kind,pass:target,src:input.src??input.filepath,
     filter:input.sampler?.filter,wrap:input.sampler?.wrap,srgb:input.sampler?.srgb==='true'||input.sampler?.srgb===true,flip:input.sampler?.vflip==='true'||input.sampler?.vflip===true};
   }
   return {name,source:record.code,channels,kind:type==='sound'?'sound':type==='cubemap'?'cube':'image'};
  }),
 };
}

function normalizeChannel(input,name){
 if(input==null||input==='')return null;
 if(typeof input==='string')input={type:'buffer',pass:input};
 requireCase(typeof input==='object'&&!Array.isArray(input),'Pass 通道配置错误：'+name);
 const type=input.type??'buffer';
 requireCase(['buffer','texture','keyboard','cubemap','volume','video','music','mic','webcam'].includes(type),'未知的通道类型：'+type);
 const filter=input.filter==='point'?'nearest':input.filter??'linear',wrap=input.wrap??'clamp';
 requireCase(['nearest','linear','mipmap'].includes(filter)&&['clamp','repeat'].includes(wrap),'无效的纹理采样配置：'+name);
 const base={type,filter,wrap};
 if(type==='buffer'){
  requireCase(typeof input.pass==='string'&&input.pass,'找不到通道的缓冲区：'+name);
  return {...base,pass:input.pass};
 }
 if(type==='keyboard')return base;
 return {...base,src:String(input.src??''),flip:input.flip===true,...(input.srgb===true?{srgb:true}:{}),
  ...(type==='cubemap'&&Array.isArray(input.faces)&&input.faces.length===6?{faces:input.faces.map(String)}:{})};
}

export function normalizeGpuCase(source, language){
 requireCase(typeof source==='string'&&source.trim(),'请填写图形案例代码');
 language=detectGpuSourceLanguage(source,language);
 source=unwrapGpuCode(source).code;
 let model=source.trimStart().startsWith('{')||source.trimStart().startsWith('[')?parseJson(source):{passes:[{name:'Image',source}]};
 if(language==='shadertoy')model=shaderToyCase(model);
 requireCase(model&&Array.isArray(model.passes)&&model.passes.length>=1&&model.passes.length<=16,'请提供 1 至 16 个 Pass');
 requireCase(model.common===undefined||typeof model.common==='string','Common 必须是共享源码');
 const cpp=typeof model.cpp==='string'?model.cpp:'';
 const shaderLanguage=language==='cpp'?(model.shaderLanguage??'glsl'):language;
 requireCase(language!=='cpp'||cpp&&['glsl','hlsl','wgsl','shadertoy'].includes(shaderLanguage),'C++ 案例需要 cpp 源码及 shaderLanguage');
 const names=new Set();
 const passes=model.passes.map((pass,index)=>{
  const name=pass?.name??(index===model.passes.length-1?'Image':'Buffer '+(index+1));
  requireCase(typeof name==='string'&&name.trim()&&name.length<=70&&!names.has(name),'Pass 名称无效或重复：'+name);
  names.add(name);
  const content=pass.source??pass.code,scale=pass.scale??1;
  requireCase(typeof content==='string'&&content.trim(),'Pass 缺少源码：'+name);
  requireCase(typeof scale==='number'&&scale>=0.125&&scale<=1,'Pass 渲染比例必须在 0.125 至 1 内：'+name);
  requireCase(pass.channels===undefined||Array.isArray(pass.channels)&&pass.channels.length<=4,'每个 Pass 最多可配置四个输入：'+name);
  const entry=pass.entry??'main';
  requireCase(typeof entry==='string'&&/^[A-Za-z_]\w*$/.test(entry),'入口函数名错误：'+name);
  const kind=pass.kind??'image';
  requireCase(['image','cube','sound','compute'].includes(kind),'无效的 Pass 类型：'+name);
  requireCase(kind!=='compute'||shaderLanguage==='wgsl','计算 Pass 需要 WGSL：'+name);
  return {name,source:content,scale,channels:(pass.channels??[]).map((input,slot)=>normalizeChannel(input,name+' / '+slot)),entry,kind};
 });
 const output=model.output??(names.has('Image')?'Image':passes.at(-1).name);
 const outputPass=passes.find(pass=>pass.name===output);
 requireCase(outputPass,'找不到输出 Pass：'+output);
 requireCase(outputPass.kind==='image','最终输出必须是图像 Pass');
 for(const pass of passes)for(const channel of pass.channels)if(channel?.type==='buffer'){
  requireCase(names.has(channel.pass)&&channel.pass!==output,'无效的中间缓冲区引用：'+channel.pass);
 }
 return {language:shaderLanguage,common:model.common??'',passes:[...passes.filter(pass=>pass!==outputPass),outputPass],...(cpp?{cpp}:{}),output};
}
