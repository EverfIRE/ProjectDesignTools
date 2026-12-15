const vectorSize = {float:1, vec2:2, vec3:3, vec4:4};
const constructor = {float:'f32', vec2:'vec2f', vec3:'vec3f', vec4:'vec4f'};
const typesBySize = Object.keys(vectorSize);
const swizzles = {r:'x', g:'y', b:'z', a:'w'};
const pin = (type, value) => ({type, value});
const numeric = (value = 0) => pin('number', value);
const float = (value = 0) => pin('float', value);
const nodeType = (label, output, inputs = {}) => ({label, output, inputs});

export const MATERIAL_NODES = Object.freeze({
  scalar:nodeType('常量', 'float'), vec2:nodeType('二维向量', 'vec2'),
  vec3:nodeType('三维向量', 'vec3'), vec4:nodeType('四维向量', 'vec4'),
  scalarParameter:nodeType('标量参数', 'float'), vectorParameter:nodeType('向量参数', 'vec4'),
  textureParameter:nodeType('纹理参数', 'texture'),
  textureObject:nodeType('纹理对象', 'texture'),
  sampledTextureParameter:nodeType('纹理采样参数', 'vec4', {uv:pin('vec2','uv')}),
  textureSample:nodeType('纹理采样', 'vec4', {texture:pin('texture'), uv:pin('vec2', 'uv')}),
  uv:nodeType('纹理坐标', 'vec2'), time:nodeType('时间', 'float'),
  panner:nodeType('UV 平移', 'vec2', {uv:pin('vec2','uv'), time:float('time'), speed:pin('vec2',[0.25,0])}),
  add:nodeType('加', 'number', {a:numeric(), b:numeric()}),
  subtract:nodeType('减', 'number', {a:numeric(), b:numeric()}),
  multiply:nodeType('乘', 'number', {a:numeric(), b:numeric(1)}),
  divide:nodeType('除', 'number', {a:numeric(), b:numeric(1)}),
  lerp:nodeType('线性插值', 'number', {a:numeric(), b:numeric(1), alpha:numeric(0.5)}),
  clamp:nodeType('范围限制', 'number', {value:numeric(), min:numeric(), max:numeric(1)}),
  channel:nodeType('提取通道', 'float', {value:numeric()}),
  combine:nodeType('合并通道', 'vec4', {x:float(), y:float(), z:float(), w:float(1)}),
  append:nodeType('拼接向量', 'number', {a:numeric(), b:numeric()}),
  fresnel:nodeType('菲涅耳', 'float', {exponent:float(5), base:float(0.04), normal:pin('vec3')}),
  depthFade:nodeType('深度淡出', 'float', {opacity:float(1), distance:float(0.45)}),
  staticSwitch:nodeType('静态开关', 'number', {condition:float(), a:numeric(1), b:numeric()}),
  custom:nodeType('自定义着色器', 'number'), functionInput:nodeType('函数输入','number'),
  functionCall:nodeType('材质函数','number')
});

export const MATERIAL_OUTPUTS = Object.freeze({
  baseColor:{label:'基础色', ...pin('vec3',[0,0,0])},
  metallic:{label:'金属度', ...float()}, roughness:{label:'粗糙度', ...float(0.5)},
  normal:{label:'法线', ...pin('vec3',[0,0,1])}, emissive:{label:'自发光', ...pin('vec3',[0,0,0])},
  opacity:{label:'透明度', ...float(1)}, opacityMask:{label:'遮罩', ...float(1)}
});

const own = (target, key) => Object.hasOwn(target, key) ? target[key] : undefined;
const text = (value, size = 160) => typeof value === 'string' ? value.slice(0,size) : '';
const number = (value, fallback = 0) => Number.isFinite(value) && Math.abs(value) <= 1e15 ? value : fallback;
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const list = value => Array.isArray(value) ? value : [];
const oneOf = (value, choices, fallback) => choices.includes(value) ? value : fallback;
const valueOf = value => Array.isArray(value) ? value.slice(0,4).map(item => number(item)) : number(value);
const reference = value => {
  if (typeof value === 'string') return {node:text(value)};
  if (!text(value?.node)) return undefined;
  return {node:text(value.node), ...(value.output ? {output:text(value.output,32)} : {})};
};
const entries = value => Object.entries(object(value));
const record = pairs => Object.fromEntries(pairs);
const overrides = source => record(entries(source).slice(0,128).flatMap(([name, value]) => {
  if (value === undefined || value === null) return [];
  return [[text(name), typeof value === 'boolean' || typeof value === 'string' ? value : valueOf(value)]];
}));

function fail(message, nodeId = '', line = 0) {
  const error = new Error(message);
  Object.assign(error, {nodeId, line});
  return error;
}

function normalizeNodes(nodes) {
  if (list(nodes).length > 512) throw fail('单张材质图最多支持 512 个节点');
  return list(nodes).map((raw,index) => {
    const node = object(raw);
    return {...node, id:text(node.id) || `node-${index+1}`, type:text(node.type,64), x:number(node.x), y:number(node.y),
      inputs:record(entries(node.inputs).slice(0,32).flatMap(([name, value]) => {
        const link = reference(value);
        return link ? [[text(name,64),link]] : [];
      })),
      ...(node.value === undefined ? {} : {value:node.type === 'staticSwitch' ? Boolean(node.value) : valueOf(node.value)}),
      ...(node.code === undefined ? {} : {code:text(node.code,12000)}),
      ...(node.assetId === undefined ? {} : {assetId:text(node.assetId,512)})};
  });
}

export function normalizeMaterialGraph(raw = {}) {
  const graph = object(raw);
  const blend = oneOf(graph.blend,['opaque','masked','translucent','additive'],'opaque');
  return {...graph, version:1, title:text(graph.title) || '未命名材质', shading:graph.shading === 'unlit' ? 'unlit' : 'lit',
    blend, doubleSided:Boolean(graph.doubleSided), maskThreshold:Math.min(1,Math.max(0,number(graph.maskThreshold,0.333))),
    nodes:normalizeNodes(graph.nodes), outputs:record(Object.keys(MATERIAL_OUTPUTS).flatMap(name => {
      const link = reference(graph.outputs?.[name]);
      return link ? [[name,link]] : [];
    })),
    preview:{...object(graph.preview), mesh:oneOf(graph.preview?.mesh,['sphere','plane','cube'],
      /translucent|additive/.test(blend) ? 'plane' : 'sphere'), background:graph.preview?.background === 'light' ? 'light' : 'dark'},
    cppMode:oneOf(graph.cppMode,['typed','legacy'],graph.cpp ? 'legacy' : 'typed'),
    ...(graph.cpp === undefined ? {} : {cpp:text(graph.cpp,16000)}),
    ...(graph.functions === undefined ? {} : {functions:list(graph.functions).slice(0,64).map(item => ({...item,
      id:text(item?.id), nodes:normalizeNodes(item?.nodes), parameters:object(item?.parameters), output:reference(item?.output)}))}),
    ...(graph.instances === undefined ? {} : {instances:list(graph.instances).slice(0,128).map(item => ({...item,
      id:text(item?.id), parameters:overrides(item?.parameters)}))})};
}

function allNodes(graph) {
  return [...graph.nodes, ...list(graph.functions).flatMap(fn => fn.nodes)];
}

export function materialAssetIds(raw) {
  const graph = normalizeMaterialGraph(raw);
  const assets = new Set(allNodes(graph).map(node => node.assetId).filter(Boolean));
  for (const instance of list(graph.instances)) {
    for (const value of Object.values(instance.parameters)) if (typeof value === 'string' && value) assets.add(value);
  }
  return [...assets];
}

export function rewriteMaterialAssetIds(raw, mapping) {
  const graph = normalizeMaterialGraph(raw);
  const rewrite = id => (typeof mapping === 'function' ? mapping(id) : mapping instanceof Map ? mapping.get(id) : own(object(mapping),id)) ?? id;
  for (const node of allNodes(graph)) if (node.assetId) node.assetId = rewrite(node.assetId);
  for (const instance of list(graph.instances)) {
    instance.parameters = record(entries(instance.parameters).map(([name,value]) => [name,typeof value === 'string' && value ? rewrite(value) : value]));
  }
  return graph;
}

export function materialInstanceOverrides(graph, id) {
  const instances = new Map(list(graph.instances).map(item => [item.id,item]));
  const visiting = new Set();
  function read(key) {
    if (!key) return {};
    if (visiting.has(key)) throw fail(`材质实例继承形成循环：${key}`);
    const instance = instances.get(key);
    if (!instance) throw fail(`找不到材质实例 ${key}`);
    visiting.add(key);
    return {...read(instance.parentId), ...overrides(instance.parameters)};
  }
  return read(id);
}

const f32 = value => `${number(value)}f`;
function literal(type, value) {
  if (type === 'float') return {type, code:f32(Array.isArray(value) ? value[0] : value)};
  const values = Array.isArray(value) ? Array.from({length:vectorSize[type]},(_,i) => f32(value[i])) : [f32(value)];
  return {type, code:`${constructor[type]}(${values.join(', ')})`};
}

function cast(value, type, nodeId) {
  if (value.type === type || type === 'number' && own(vectorSize,value.type)) return value;
  const size = own(vectorSize,value.type), length = own(vectorSize,type);
  if (!size || !length) throw fail(`不能将 ${value.type} 连接到 ${type}`,nodeId);
  if (size === 1) return {type,code:`${constructor[type]}(${value.code})`};
  if (size > length) return {type,code:`${value.code}.${'xyzw'.slice(0,length)}`};
  throw fail(`不能将 ${value.type} 扩展成 ${type}，请使用合并通道节点`,nodeId);
}

function selectChannel(value, output, nodeId) {
  if (!output || output === 'value') return value;
  const channels = /^[rgba]{1,4}$/.test(output) ? [...output].map(channel => swizzles[channel]).join('') :
    /^[xyzw]{1,4}$/.test(output) ? output : '';
  const size = own(vectorSize,value.type);
  if (!channels || !size || [...channels].some(channel => 'xyzw'.indexOf(channel) >= size)) {
    throw fail(`输出 ${output} 不存在于 ${value.type}`,nodeId);
  }
  return {type:typesBySize[channels.length-1], code:size === 1 ? value.code : `${value.code}.${channels}`};
}

const cppComment = name => text(name).replace(/[\r\n\\\u2028\u2029]/g,' ');

function legacyMaterialCpp(parameters, driver) {
  const names = parameters.map((item,i) => {
    const name = item.name.replace(/[^a-zA-Z0-9_]+/g,'_');
    return `  Param_${i}_${name} = ${i*4}, // ${cppComment(item.name)}`;
  }).join('\n');
  return `// 每个参数占用一个 16 字节的 WebGPU vec4 槽。\nenum MaterialOffset {\n${names}\n};\n${driver || `extern "C" float wenshu_uniform(int index, float time, int frame, float value) {\n  return value;\n}`}`;
}

function typedMaterialCpp(parameters, driver) {
  const used = new Set();
  const fields = parameters.map(({name,type,offset}) => {
    const stem = `p_${name.replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_|_$/g,'') || 'parameter'}`;
    let field = stem;
    for (let i = 2; used.has(field); i++) field = `${stem}_${i}`;
    used.add(field);
    return {name,type,field,offset};
  });
  const vectors = [...new Set(fields.map(field => vectorSize[field.type]).filter(size => size > 1))];
  return [
    '#include <stddef.h>',
    '',
    ...vectors.map(size => `struct MaterialFloat${size} { float ${[...'xyzw'].slice(0,size).join(', ')}; };`),
    '// 每个字段与 WGSL uniform 中的一个 16 字节槽对齐。',
    'struct alignas(16) MaterialParameters {',
    ...(fields.length ? fields.map(({name,type,field}) => {
      const cppType = type === 'float' ? 'float' : `MaterialFloat${vectorSize[type]}`;
      return `  alignas(16) ${cppType} ${field}; // ${cppComment(name)}`;
    }) : ['  float reserved;']),
    '};',
    'static_assert(sizeof(float) == 4, "Material parameters require 32-bit floats");',
    `static_assert(sizeof(MaterialParameters) == ${Math.max(1,fields.length)*16}, "Invalid material uniform size");`,
    ...fields.map(({field,offset}) => `static_assert(offsetof(MaterialParameters, ${field}) == ${offset}, "Invalid ${field} offset");`),
    '',
    '#line 1 "material-driver.cpp"',
    driver || 'void updateMaterial(MaterialParameters& parameters, float time, int frame) {\n}',
    '',
    '#line 1 "material-binding.cpp"',
    'static MaterialParameters materialParameters{};',
    'extern "C" MaterialParameters* wenshu_material_parameters() {',
    '  return &materialParameters;',
    '}',
    'extern "C" void wenshu_material_update(float time, int frame) {',
    '  updateMaterial(materialParameters, time, frame);',
    '}'
  ].join('\n');
}

export function compileMaterialGraph(raw, {parameters: supplied, instanceId} = {}) {
  const graph = normalizeMaterialGraph(raw);
  const values = {...materialInstanceOverrides(graph,instanceId ?? graph.preview.instanceId ?? graph.instanceId), ...overrides(supplied)};
  const parameters = [], textureSlots = [], custom = [], statements = [], registered = new Map();
  const functions = new Map(list(graph.functions).map(fn => [fn.id,fn]));
  const shaderLines = {};
  const functionStack = new Set();
  let nodeIndex = 0;
  let usesDepth = false;

  function addParameter(node, type) {
    const name = text(node.name) || node.id;
    if (registered.has(name)) {
      const parameter = registered.get(name);
      if (parameter.type !== type) throw fail(`参数「${name}」的类型不一致`,node.id);
      return parameter;
    }
    const fallback = type === 'float' ? number(node.value) : valueOf(node.value);
    const value = own(values,name);
    const parameter = {name, type, value:typeof value === 'number' || Array.isArray(value) ? value : fallback,
      offset:parameters.length*16, nodeId:node.id};
    if (parameters.length >= 128) throw fail('材质图最多支持 128 个活动参数',node.id);
    parameters.push(parameter);
    registered.set(name,parameter);
    return parameter;
  }

  function texture(node) {
    const name = ['textureParameter','sampledTextureParameter'].includes(node.type) ? text(node.name) || node.id : '';
    const override = own(values,name);
    return {type:'texture', assetId:typeof override === 'string' ? override : node.assetId || '', name,
      colorSpace:oneOf(node.colorSpace,['srgb','linear','normal'],'srgb'),
      wrap:oneOf(node.wrap,['repeat','clamp','mirror'],'repeat'), filter:node.filter === 'nearest' ? 'nearest' : 'linear'};
  }

  function scope(nodes, bindings = {}) {
    const indexed = new Map(), resolved = new Map(), visiting = new Set();
    for (const node of nodes) {
      if (indexed.has(node.id)) throw fail(`重复节点 ID ${node.id}`,node.id);
      indexed.set(node.id,node);
    }

    function evaluate(link, owner) {
      const node = indexed.get(link.node);
      if (!node) throw fail(`找不到连接的节点 ${link.node}`,owner);
      if (visiting.has(node.id)) throw fail(`节点「${node.name || node.id}」存在循环连接`,node.id);
      if (resolved.has(node.id)) return selectChannel(resolved.get(node.id),link.output,node.id);
      if (nodeIndex >= 2048) throw fail('展开后的材质图最多使用 2048 个节点',node.id);
      const index = nodeIndex++;
      visiting.add(node.id);
      const spec = own(MATERIAL_NODES,node.type);
      if (!spec) throw fail(`暂不支持节点 ${node.name || node.type}`,node.id);
      const input = (name, type, fallback) => {
        const def = own(spec.inputs,name);
        type ??= def?.type;
        fallback ??= own(object(node.defaults),name) ?? def?.value;
        const connected = own(node.inputs,name);
        if (connected) return cast(evaluate(connected,node.id),type,node.id);
        if (fallback === 'uv') return {type:'vec2',code:'input.uv'};
        if (fallback === 'time') return {type:'float',code:'frame.cameraTime.w'};
        return literal(type === 'number' ? 'float' : type,fallback);
      };
      const expression = (type, code) => ({type,code});
      const arithmetic = (a,b,operation) => {
        const type = typesBySize[Math.max(vectorSize[a.type],vectorSize[b.type])-1];
        return expression(type,`${cast(a,type,node.id).code} ${operation} ${cast(b,type,node.id).code}`);
      };
      let result;
      switch (node.type) {
        case 'scalar': case 'vec2': case 'vec3': case 'vec4':
          result = literal(spec.output,node.value); break;
        case 'scalarParameter': case 'vectorParameter': {
          const type = node.type === 'scalarParameter' ? 'float' : oneOf(node.outputType,['vec2','vec3','vec4'],'vec4');
          const item = addParameter(node,type);
          result = selectChannel(expression('vec4',`materialParameters.values[${item.offset/16}]`),{float:'x',vec2:'xy',vec3:'xyz',vec4:'xyzw'}[type],node.id);
          break;
        }
        case 'textureObject': case 'textureParameter': result = texture(node); break;
        case 'sampledTextureParameter': case 'textureSample': {
          const reference = node.inputs.texture ? evaluate(node.inputs.texture,node.id) : texture(node);
          cast(reference,'texture',node.id);
          const {type,...slot} = reference;
          if (node.colorSpace) slot.colorSpace = oneOf(node.colorSpace,['srgb','linear','normal'],slot.colorSpace);
          const key = JSON.stringify(slot);
          let binding = textureSlots.findIndex(item => item.key === key);
          if (binding < 0) {
            if (textureSlots.length >= 15) throw fail('材质预览最多支持 15 组纹理采样',node.id);
            binding = textureSlots.push({...slot,key,nodeId:node.id})-1;
          }
          const sample = `textureSample(materialTexture${binding}, materialSampler${binding}, ${input('uv').code})`;
          result = expression('vec4',slot.colorSpace === 'normal' ? `decodeNormalTexture(${sample})` : sample);
          break;
        }
        case 'uv': result = expression('vec2','input.uv'); break;
        case 'time': result = expression('float','frame.cameraTime.w'); break;
        case 'panner': {
          const speed = node.speed ?? (node.value === undefined ? undefined : node.value);
          result = expression('vec2',`${input('uv').code} + ${input('time').code} * ${input('speed','vec2',speed).code}`);
          if (node.fractional) result.code = `fract(${result.code})`;
          break;
        }
        case 'add': case 'subtract': case 'multiply': case 'divide':
          result = arithmetic(input('a'),input('b'),{add:'+',subtract:'-',multiply:'*',divide:'/'}[node.type]); break;
        case 'lerp': case 'clamp': {
          const names = node.type === 'lerp' ? ['a','b','alpha'] : ['value','min','max'];
          const args = names.map(name => input(name));
          const type = typesBySize[Math.max(...args.map(item => vectorSize[item.type]))-1];
          const fn = node.type === 'lerp' ? 'mix' : 'clamp';
          result = expression(type,`${fn}(${args.map(item => cast(item,type,node.id).code).join(', ')})`);
          break;
        }
        case 'channel': result = selectChannel(input('value'),node.channel || 'r',node.id); break;
        case 'combine': {
          const type = oneOf(node.outputType,['vec2','vec3','vec4'],'vec4');
          result = expression(type,`${constructor[type]}(${[...'xyzw'].slice(0,vectorSize[type]).map(name => input(name).code).join(', ')})`);
          break;
        }
        case 'append': {
          const a = input('a'), b = input('b');
          const type = typesBySize[vectorSize[a.type]+vectorSize[b.type]-1];
          if (!type) throw fail('向量拼接最多支持四个通道',node.id);
          result = expression(type,`${constructor[type]}(${a.code}, ${b.code})`);
          break;
        }
        case 'fresnel': {
          const worldSpace = Boolean(node.inputs.normal) && node.normalSpace === 'world';
          let direction = 'baseNormal(input, frontFace)';
          if (node.inputs.normal) {
            const normal = input('normal').code;
            direction = worldSpace ? normal : `surfaceNormal(input, ${normal}, frontFace)`;
          }
          const dot = `dot(viewDirection(input), ${direction})`;
          const edge = worldSpace
            ? `max(abs(1.0f - max(${dot}, 0.0f)), 0.0001f)`
            : `1.0f - clamp(${dot}, 0.0f, 1.0f)`;
          const base = input('base','float',node.base).code;
          const exponent = input('exponent','float',node.exponent).code;
          result = expression('float',`mix(${base}, 1.0f, pow(${edge}, ${worldSpace ? exponent : `max(${exponent}, 0.01f)`}))`);
          break;
        }
        case 'depthFade':
          usesDepth = true;
          result = expression('float',`depthFade(input, ${input('opacity').code}, ${input('distance','float',node.distance).code}${node.distanceUnit === 'cm' ? ' * 0.01f' : ''})`); break;
        case 'staticSwitch': {
          const value = own(values,text(node.name));
          if (node.inputs.condition) {
            const a = input('a'), b = input('b');
            const type = typesBySize[Math.max(vectorSize[a.type],vectorSize[b.type])-1];
            result = expression(type,`select(${cast(b,type,node.id).code}, ${cast(a,type,node.id).code}, ${input('condition').code} > 0.0)`);
          } else {
            result = input((value ?? node.value) ? 'a' : 'b');
          }
          break;
        }
        case 'custom': {
          if (custom.length >= 64) throw fail('材质预览最多支持 64 个活动的自定义函数',node.id);
          const type = oneOf(node.outputType,typesBySize,'float');
          const args = entries(node.inputTypes).slice(0,16).map(([name,decl]) => {
            if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) throw fail(`自定义输入名无效：${name}`,node.id);
            const type = oneOf(decl?.type ?? decl,typesBySize,'float');
            return {name,type,code:input(name,type,decl?.value).code};
          });
          const name = `materialCustom${index}`;
          custom.push({name,nodeId:node.id,type,args,language:node.language === 'wgsl' ? 'wgsl' : 'hlsl',code:node.code || 'return 0.0;'});
          result = expression(type,`${name}(${args.map(arg => arg.code).join(', ')})`);
          break;
        }
        case 'functionInput': {
          const name = text(node.name);
          result = own(bindings,name) ?? literal(oneOf(node.outputType,typesBySize,'float'),node.value);
          break;
        }
        case 'functionCall': {
          const fn = functions.get(node.functionId);
          if (!fn?.output) throw fail(`找不到材质函数 ${node.functionId || node.name || ''}`,node.id);
          if (functionStack.has(fn.id)) throw fail(`材质函数 ${fn.title || fn.id} 存在循环调用`,node.id);
          const args = entries(fn.parameters).map(([name,decl]) => {
            if (decl?.required && !own(node.inputs,name)) throw fail(`材质函数缺少输入 ${name}`,node.id);
            return [name,input(name,oneOf(decl?.type ?? decl,typesBySize,'float'),decl?.value)];
          });
          functionStack.add(fn.id);
          result = scope(fn.nodes,record(args))(fn.output,node.id);
          functionStack.delete(fn.id);
          break;
        }
      }
      if (result.type !== 'texture') {
        shaderLines[statements.length+1] = node.id;
        statements.push(`  let node_${index} = ${result.code};`);
        result = {...result, code:`node_${index}`};
      }
      visiting.delete(node.id);
      resolved.set(node.id,result);
      return selectChannel(result,link.output,node.id);
    }
    return evaluate;
  }

  const evaluate = scope(graph.nodes);
  const outputs = Object.entries(MATERIAL_OUTPUTS).map(([name,def]) => {
    const link = graph.outputs[name];
    const expression = link ? cast(evaluate(link,link.node),def.type,link.node) : literal(def.type,def.value);
    return `  material.${name} = ${expression.code};`;
  });
  const source = ['fn evaluateMaterial(input: VertexOutput, frontFace: bool) -> Material {',...statements,
    '  var material: Material;',...outputs,'  return material;','}'].join('\n');
  return {version:1,surfaceModel:'emissive-unlit',source,shaderLines,parameters,textures:textureSlots.map(({key,...slot}) => slot),custom,usesDepth,
    blend:graph.blend,shading:graph.shading,doubleSided:graph.doubleSided,maskThreshold:graph.maskThreshold,preview:graph.preview,
    cpp:graph.cppMode === 'typed' ? typedMaterialCpp(parameters,graph.cpp) : legacyMaterialCpp(parameters,graph.cpp),
    cppMode:graph.cppMode,cppDriver:Boolean(graph.cpp)};
}

const link = node => ({node});
function sampleNode(id,type,x,y,fields) { return {id,type,x,y,...fields}; }

export function materialSamples() {
  const metal = {id:'brushed-metal',title:'金属表面',nodes:[
    sampleNode('base','vectorParameter',30,32,{name:'BaseColor',value:[0.23,0.52,0.72,1]}),
    sampleNode('metal','scalarParameter',30,186,{name:'Metallic',value:1}),
    sampleNode('rough','scalarParameter',30,324,{name:'Roughness',value:0.28})],
    outputs:{baseColor:link('base'),metallic:link('metal'),roughness:link('rough')}};
  return [metal,
    {...metal,id:'animated-metal',title:'C++ 动态金属',cppMode:'typed',cpp:[
      'void updateMaterial(MaterialParameters& parameters, float time, int frame) {',
      '  const float phase = time - 4.0f * static_cast<int>(time / 4.0f);',
      '  const float sweep = (phase < 2.0f ? phase : 4.0f - phase) * 0.5f;',
      '  parameters.p_Roughness *= 0.4f + 1.4f * sweep;',
      '  parameters.p_BaseColor.z += 0.12f * sweep;',
      '}'
    ].join('\n')},
    {id:'perforated',title:'遮罩网格',blend:'masked',doubleSided:true,preview:{mesh:'plane'},nodes:[
      sampleNode('uv','uv',20,20),
      sampleNode('mask','custom',240,20,{language:'hlsl',inputTypes:{uv:'vec2'},inputs:{uv:link('uv')},
        code:'float2 cell = frac(uv * 12.0) - 0.5;\nreturn step(0.34, length(cell));'}),
      sampleNode('base','vec3',100,280,{value:[0.44,0.66,0.17]})],
      outputs:{baseColor:link('base'),opacityMask:link('mask')}},
    {id:'flow-glow',title:'半透明流光',shading:'unlit',blend:'translucent',doubleSided:true,nodes:[
      sampleNode('speed','scalarParameter',20,20,{name:'FlowSpeed',value:0.35}),
      sampleNode('pan','panner',250,20,{inputs:{speed:link('speed')}}),
      sampleNode('bands','custom',465,20,{language:'hlsl',inputTypes:{uv:'vec2'},inputs:{uv:link('pan')},
        code:'float waves = 0.5 + 0.5 * sin((uv.x + 0.22 * sin(uv.y * 14.0)) * 32.0);\nreturn 0.20 + 0.72 * pow(waves, 4.0);'}),
      sampleNode('color','vectorParameter',30,250,{name:'GlowColor',value:[0.03,0.6,0.9,1]}),
      sampleNode('glow','multiply',680,20,{inputs:{a:link('bands'),b:link('color')}}),
      sampleNode('fade','depthFade',680,250,{inputs:{opacity:link('bands')}})],
      outputs:{emissive:link('glow'),opacity:link('fade')}},
    {id:'energy-edge',title:'加法能量边缘',shading:'unlit',blend:'additive',preview:{mesh:'sphere'},nodes:[
      sampleNode('rim','fresnel',50,30,{exponent:2.2,base:0.05}),
      sampleNode('color','vec3',50,200,{value:[0.6,0.04,0.75]}),
      sampleNode('glow','multiply',290,30,{inputs:{a:link('rim'),b:link('color')}})],
      outputs:{emissive:link('glow'),opacity:link('rim')}}
  ].map(normalizeMaterialGraph);
}
