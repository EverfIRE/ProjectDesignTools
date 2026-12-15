import {readWebGLDraft,writeWebGLDraft,renameWebGLPass,removeWebGLPass} from '../public/webgl-draft.js';
import {parseStandaloneResourceFile} from '../public/resource-import.js';
import {shaderToyMedia} from '../server/gpu-shadertoy-media.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGpuCase, detectGpuSourceLanguage, unwrapGpuCode } from '../public/core/gpu-case.js';
import {GPU_BASIC_EXAMPLES} from '../public/webgl-examples.js';
import '../public/gpu-autoplay.js';
const {createFrameRateMonitor}=globalThis.WenShuFrameMonitor;

test('pasted ShaderToy source and exported renderpass JSON keep channel routing', () => {
 const code='void mainImage(out vec4 c,in vec2 p){c=vec4(1.);}'
 assert.equal(normalizeGpuCase(code,'shadertoy').passes[0].source,code);
 const shader={Shader:{renderpass:[
  {type:'image',code,inputs:[{channel:0,ctype:'buffer',id:17}],outputs:[{id:4,channel:0}]},
  {type:'common',code:'float curve(float x){return x*x;}'},
  {type:'buffer',name:'Buffer A',code,inputs:[{channel:1,ctype:'buffer',id:17}],outputs:[{id:17,channel:0}]},
 ]}};
 const model=normalizeGpuCase(JSON.stringify(shader),'shadertoy');
 assert.match(model.common,/curve/);
 assert.deepEqual(model.passes.map(p=>p.name),['Buffer A','Image']);
 assert.equal(model.passes[0].channels[1].pass,'Buffer A');
 assert.equal(model.passes[1].channels[0].pass,'Buffer A');
});

test('the pass model validates references and places the visible output last', () => {
 const wgsl='@fragment fn main() -> @location(0) vec4f { return vec4f(1); }';
 const cases={passes:[{name:'Image',source:wgsl,channels:['blur']},{name:'blur',source:wgsl,scale:0.5}]};
 const passes=normalizeGpuCase(JSON.stringify(cases),'wgsl').passes;
 assert.deepEqual(passes.map(pass=>pass.name),['blur','Image']);
 assert.equal(passes[0].scale,0.5);
 assert.deepEqual(passes[1].channels[0],{type:'buffer',pass:'blur',filter:'linear',wrap:'clamp'});
 cases.passes[0].channels=['missing'];
 assert.throws(()=>normalizeGpuCase(JSON.stringify(cases),'wgsl'),/missing/);
});

test('the C++ binding example preserves WGSL compute and display passes through editor saves', () => {
 const draft=readWebGLDraft({content:GPU_BASIC_EXAMPLES.cpp,language:'cpp'});
 const saved=writeWebGLDraft(draft);
 const model=normalizeGpuCase(saved.content,saved.language);
 const [source,compute,display]=model.passes;
 assert.equal(model.language,'wgsl');
 assert.equal(compute.kind,'compute');
 assert.equal(compute.channels[0].pass,source.name);
 assert.equal(display.channels[0].pass,compute.name);
 assert.match(model.cpp,/wenshu_uniform/);
 assert.match(compute.source,/textureLoad\(channel0/);
 assert.match(compute.source,/wenshu\.cpp/);
 assert.match(compute.source,/textureStore\(wenshuOutput/);
 const invalid=JSON.parse(saved.content);
 invalid.shaderLanguage='glsl';
 assert.throws(()=>normalizeGpuCase(JSON.stringify(invalid),'cpp'),/计算 Pass.*WGSL/);
 invalid.shaderLanguage='wgsl';
 invalid.output=compute.name;
 assert.throws(()=>normalizeGpuCase(JSON.stringify(invalid),'cpp'),/最终输出必须是图像 Pass/);
});

test('autoplay stops after two consecutive slow samples and recovers across background gaps', () => {
 const monitor=createFrameRateMonitor();
 const sample=(start,fps,count)=>Array.from({length:count},(_,i)=>monitor.frame(start+i*1000/fps));
 assert.equal(sample(0,60,180).some(value=>value?.low),false);
 assert.equal(sample(3100,12,13).some(value=>value?.low),false);
 monitor.reset(); // Browser visibility changes reset the sampling window.
 assert.equal(sample(7600,12,13).some(value=>value?.low),false);
 assert.equal(sample(8750,12,30).some(value=>value?.low),true);
});

test('project resource imports recognize original ShaderToy JSON and explicit shader languages', () => {
 const text='void mainImage(out vec4 c,in vec2 p){c=vec4(1.);}'
 const source=JSON.stringify({Shader:{renderpass:[{type:'image',code:text}]}});
 const resource=parseStandaloneResourceFile('effect.json',source);
 assert.equal(resource.language,'shadertoy');
 assert.equal(resource.content,source);
 assert.equal(parseStandaloneResourceFile('shader.wgsl','@fragment fn main()->@location(0) vec4f{return vec4f(1.);}').language,'wgsl');
 assert.equal(parseStandaloneResourceFile('shader.hlsl','float4 main():SV_Target{return 1;}').language,'hlsl');
});

test('public media only connects to the fixed ShaderToy host and rejects non-media or redirects',async()=>{
 const name='noise.webp';
 const fakeFetch=async(url,options)=>{
  assert.equal(url,'https://www.shadertoy.com/media/a/noise.webp');
  assert.equal(options.redirect,'error');
  assert.ok(options.signal instanceof AbortSignal);
  return new Response(Uint8Array.of(1,2,3),{headers:{'content-type':'image/webp'}});
 };
 const item=await shaderToyMedia(name,{request:fakeFetch});
 assert.deepEqual([...item.body],[1,2,3]);
 assert.equal(item.type,'image/webp');
 await assert.rejects(shaderToyMedia('../../host.webp',{request:fakeFetch}),/文件名/);
 await assert.rejects(shaderToyMedia(name,{request:async()=>new Response('<html>',{headers:{'content-type':'text/html'}})}),/格式/);
 await assert.rejects(shaderToyMedia(name,{request:async()=>Response.redirect('https://example.com/test.webp')}),/格式/);
});

test('the editor opens legacy case JSON as independently editable source without dropping channel settings',()=>{
 const common='vec3 helper(vec3 color) { return color; }';
 const code='void mainImage(out vec4 c,in vec2 p){c=vec4(p,0.,1.);}';
 const stored=JSON.stringify({language:'shadertoy',common,passes:[
  {name:'Buffer A',source:code,scale:.5,channels:[{type:'buffer',pass:'Buffer A',wrap:'repeat'}]},
  {name:'Image',source:code,channels:['Buffer A',{type:'texture',src:'/media/a/sample.png',srgb:true,flip:true}]}
 ]});
 const draft=readWebGLDraft({language:'hlsl',caption:'旧案例',content:stored});
 assert.equal(draft.language,'shadertoy');
 assert.equal(draft.common,common);
 assert.equal(draft.passes[0].source,code);
 assert.equal(renameWebGLPass(draft,0,'Trail'),true);
 const packed=writeWebGLDraft(draft);
 const decoded=normalizeGpuCase(packed.content,packed.language);
 assert.equal(decoded.passes[0].channels[0].pass,'Trail');
 assert.equal(decoded.passes[1].channels[0].pass,'Trail');
 assert.equal(decoded.passes[1].channels[1].srgb,true);
 assert.equal(decoded.passes[0].scale,.5);
 assert.equal(removeWebGLPass(draft,0),true);
 assert.equal(draft.passes[0].channels[0],null);
});

test('a plain ShaderToy source can be classified from a paste while existing JavaScript shaders stay JavaScript',()=>{
 const code='void mainImage(out vec4 color, in vec2 p) {\n  color=vec4(1.);\n}';
 const fenced='~~~glsl\n'+code+'\n~~~';
 assert.equal(unwrapGpuCode(fenced).code,code);
 assert.equal(detectGpuSourceLanguage(code,'javascript'),'shadertoy');
 assert.equal(detectGpuSourceLanguage('const source = '+String.fromCharCode(96)+code+String.fromCharCode(96)+';','javascript'),'javascript');
 assert.equal(writeWebGLDraft(readWebGLDraft({content:code,language:'hlsl'})).content,code);
 const damaged='{ "language": "shadertoy",';
 assert.equal(writeWebGLDraft(readWebGLDraft({content:damaged,language:'shadertoy'})).content,damaged);
});
