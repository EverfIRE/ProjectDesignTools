import {compileMaterialGraph} from './core/material-graph.js';
import {compileGpuCase} from './gpu-case-compiler.js';

const wgslTypes = {float:'f32',vec2:'vec2f',vec3:'vec3f',vec4:'vec4f'};
const hlslTypes = {float:'float',vec2:'float2',vec3:'float3',vec4:'float4'};
const shaderCache = new Map(), cppCache = new Map();
const queue = [];
let active = 0;

function processQueue() {
  if (active >= 3 || !queue.length) return;
  const {start,resolve,reject} = queue.shift();
  active++;
  void start().then(resolve,reject).finally(() => { active--; processQueue(); });
}

function cached(cache,key,start) {
  if (cache.has(key)) return cache.get(key);
  const work = new Promise((resolve,reject) => {
    queue.push({start,resolve,reject});
    processQueue();
  }).catch(error => {
    if (cache.get(key) === work) cache.delete(key);
    throw error;
  });
  cache.set(key,work);
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return work;
}

function nodeError(node,message,line) {
  return Object.assign(new Error(message),{nodeId:node.nodeId,line:line || 0});
}

function validateCustom(node) {
  // Track braces after stripping comments to keep the generated function boundary intact.
  const code = node.code.replace(/\/\*[\s\S]*?\*\//g,' ').replace(/\/\/[^\n]*/g,' ');
  let braces = 0;
  for (const char of code) {
    if (char === '{') braces++;
    if (char === '}' && --braces < 0) break;
  }
  if (braces || /[#@]|\b(?:enable|discard|loop|while|for|do|wenshu|channel[0-3]|sampler[0-3])\b/.test(code)) {
    throw nodeError(node,'自定义代码仅支持函数内的运算、条件与 return');
  }
}

function hlslSource(node) {
  const signature = node.args.map(arg => `${hlslTypes[arg.type]} ${arg.name}`).join(', ');
  const inputs = node.args.map((arg,i) => `${hlslTypes[arg.type]} ${arg.name} : TEXCOORD${i}`).join(', ');
  const args = node.args.map(arg => arg.name).join(', ');
  const call = `${node.name}(${args})`;
  const pad = {float:', 0.0, 0.0, 0.0',vec2:', 0.0, 0.0',vec3:', 0.0',vec4:''}[node.type];
  return `[noinline] ${hlslTypes[node.type]} ${node.name}(${signature}) {\n#line 1 "custom-node.hlsl"\n${node.code}\n}\n`
    + `float4 material_entry(${inputs}) : SV_Target { return float4(${call}${pad}); }`;
}

function extractHelper(node, source) {
  const wrappers = source.search(/\bstruct pixel(?:Output|Input)_\d+\b/);
  const helper = source.slice(0,wrappers).trim();
  const exported = new RegExp(`\\bfn (${node.name}_\\d+)\\s*\\(`).exec(helper)?.[1];
  if (wrappers < 0 || !exported || /@(?:binding|group)\b/.test(helper)) {
    throw nodeError(node,'Slang 没有生成可嵌入材质的自定义函数');
  }
  const names = new Map([...helper.matchAll(/\b(?:fn|struct) ([A-Za-z_][\w]*)/g)]
    .map(([,name]) => [name,name === exported ? node.name : `${node.name}_${name}`]));
  return helper.replace(/\b[A-Za-z_]\w*\b/g,name => names.get(name) ?? name);
}

async function compileHlsl(node) {
  const source = hlslSource(node);
  try {
    const artifact = await cached(shaderCache,source,() => compileGpuCase({language:'hlsl', common:'',
      passes:[{name:'Custom HLSL',entry:'material_entry',source}]}));
    return extractHelper(node,artifact.passes[0].source);
  } catch(error) {
    const line = /custom-node\.hlsl\((\d+)\)/.exec(error.message)?.[1];
    throw nodeError(node,error.message,Number(line));
  }
}

async function compileCustom(node) {
  validateCustom(node);
  if (node.language === 'hlsl') return compileHlsl(node);
  const args = node.args.map(arg => `${arg.name}: ${wgslTypes[arg.type]}`).join(', ');
  return `fn ${node.name}(${args}) -> ${wgslTypes[node.type]} {\n${node.code}\n}`;
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const parts = [];
  for (let index = 0; index < bytes.length; index += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(index,index+8192)));
  }
  return btoa(parts.join(''));
}

export async function compileMaterialPreview(graph, options) {
  const {custom, ...compiled} = compileMaterialGraph(graph,options);
  const helpers = Promise.all(custom.map(compileCustom));
  const cppAbi = compiled.cppMode === 'typed' ? 'material' : 'uniform';
  const cpp = compiled.cppDriver || compiled.parameters.length
    ? cached(cppCache,`${cppAbi}\n${compiled.cpp}`,async () => bytesToBase64((await compileGpuCase({cpp:compiled.cpp,cppAbi})).cppBinary))
    : undefined;
  const [functions,wasm] = await Promise.all([helpers,cpp]);
  return {...compiled, helpers:functions.map((source,index) => ({source,nodeId:custom[index].nodeId})),
    ...(wasm ? {wasm} : {})};
}
