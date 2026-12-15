import {detectGpuSourceLanguage,normalizeGpuCase,unwrapGpuCode} from './core/gpu-case.js';
export const shaderLanguages=['shadertoy','glsl','wgsl','hlsl'];
export const blankPass=name=>({name,source:'',scale:1,channels:[],entry:'main',kind:'image'});

export function readWebGLDraft({content='',language,caption=''}){
 const format=detectGpuSourceLanguage(content,language);
 const {code}=unwrapGpuCode(content);
 if(!shaderLanguages.includes(format)&&format!=='cpp')return {language:format,caption,code};
 if(/^\s*[\[{]/.test(code)){
  try{
   const shader=normalizeGpuCase(code,format);
   return {language:format,caption,common:shader.common,passes:shader.passes,output:shader.output,
    ...(format==='cpp'?{cpp:shader.cpp,shaderLanguage:shader.language}:{})};
  }catch{
   // Keep a damaged or partially edited import recoverable as raw source.
   return {language:format,caption,code};
  }
 }
 return {language:format,caption,common:'',passes:[{...blankPass('Image'),source:format==='cpp'?'':code}],output:'Image',
  ...(format==='cpp'?{cpp:code,shaderLanguage:'glsl'}:{})};
}

export function writeWebGLDraft(draft){
 const {language,caption,code,passes,common,output}=draft;
 if(!passes)return {language,caption,content:code};
 const [only]=passes;
 if(language!=='cpp'&&passes.length===1&&!common&&only.name==='Image'&&only.kind==='image'&&only.entry==='main'&&only.scale===1&&!only.channels.some(Boolean)){
  return {language,caption,content:only.source};
 }
 const caseData={language,common:common||undefined,output:output==='Image'?undefined:output,passes:passes.map(pass=>({
  name:pass.name,source:pass.source,channels:pass.channels.some(Boolean)?pass.channels:undefined,
  kind:pass.kind==='image'?undefined:pass.kind,entry:pass.entry==='main'?undefined:pass.entry,scale:pass.scale===1?undefined:pass.scale,
 }))};
 if(language==='cpp')Object.assign(caseData,{cpp:draft.cpp,shaderLanguage:draft.shaderLanguage});
 return {language,caption,content:JSON.stringify(caseData,null,2)};
}

export function renameWebGLPass(draft,index,name){
 const next=draft.passes[index],previous=next.name;
 if(!name||name===previous||draft.passes.some(pass=>pass.name===name))return false;
 next.name=name;
 if(draft.output===previous)draft.output=name;
 for(const pass of draft.passes)for(const channel of pass.channels){
  if(channel?.type==='buffer'&&channel.pass===previous)channel.pass=name;
 }
 return true;
}

export function removeWebGLPass(draft,index){
 const pass=draft.passes[index];
 if(!pass||pass.name===draft.output)return false;
 draft.passes.splice(index,1);
 for(const item of draft.passes)item.channels=item.channels.map(channel=>channel?.pass===pass.name?null:channel);
 return true;
}
