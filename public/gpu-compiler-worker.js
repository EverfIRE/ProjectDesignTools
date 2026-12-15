/* Only compiler inputs and their artifacts cross this worker boundary. */
const tools='/vendor/gpu-toolchains/';
async function unpack(name){
 const response=await fetch(tools+name,{credentials:'omit'});
 if(!response.ok)throw Error('无法加载编译器文件：'+name);
 return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function compileCpp(code,abi){
 importScripts(tools+'clang-host.js');
 let diagnostics='';
 const host=new API({
  clang:'clang',lld:'lld',memfs:'memfs',readBuffer:async()=>unpack('sysroot.tar.gz'),
  compileStreaming:async name=>WebAssembly.compile(await unpack(name+'.wasm.gz')),
  hostWrite:text=>{diagnostics=(diagnostics+text).slice(-12000);},
 });
 try{
  await host.ready;
  host.memfs.addFile('case.cpp',code);
  const clang=await host.getModule('clang');
  await host.run(clang,'clang','-cc1','-triple','wasm32-wasi','-emit-obj','-std=c++17','-ffreestanding',
   '-isysroot','/','-internal-isystem','/include/c++/v1','-internal-isystem','/include',
   '-internal-isystem','/lib/clang/8.0.1/include','-O2','-x','c++','-o','case.o','case.cpp');
  const linker=await host.getModule('lld');
  const symbols=abi==='material'?['--export=wenshu_material_parameters','--export=wenshu_material_update']:['--export=wenshu_uniform'];
  await host.run(linker,'wasm-ld','--no-threads','--no-entry',...symbols,'-o','case.wasm','case.o',
   '-L/lib/wasm32-wasi','-lc++','-lc++abi','-lc','-lm','/lib/clang/8.0.1/lib/wasi/libclang_rt.builtins-wasm32.a');
  const binary=host.memfs.getFileContents('case.wasm').slice().buffer;
  const module=await WebAssembly.compile(binary);
  if(WebAssembly.Module.imports(module).length)throw Error('C++ 案例不能导入外部运行函数');
  return binary;
 }catch(error){
  throw Error('C++ 编译失败：'+(diagnostics.replace(/\x1b\[[0-9;]*m/g,'').trim()||error.message).slice(-5000));
 }
}

const hlslPrelude=`
struct WenshuFrame {
 float3 resolution; float time;
 float4 mouse; float4 date;
 float delta; float rate; uint frame; float sampleRate;
 float4 channelTimes; float4 channelResolution[4]; float4 cpp;
};
[[vk::binding(0,0)]] ConstantBuffer<WenshuFrame> wenshu;
`+[0,1,2,3].map(i=>`[[vk::binding(${i+1},0)]] Texture2D<float4> channel${i};
[[vk::binding(${i+5},0)]] SamplerState sampler${i};`).join('\n');

async function compileShaders(model){
 const {default:createSlang}=await import(tools+'slang-wasm.js');
 const api=await createSlang({wasmBinary:await unpack('slang-wasm.gz')});
 const root=api.createGlobalSession(),target=api.getCompileTargets().find(item=>item.name==='WGSL').value;
 const diagnostic=()=>api.getLastError()?.message||'编译器没有返回输出';
 try{
  const passes=model.passes.map(pass=>{
   const session=root.createSession(target),handles=[];
   const hold=value=>{if(!value)throw Error(diagnostic());handles.push(value);return value;};
   try{
    const code=[hlslPrelude,'#line 1 "case.hlsl"',model.common,pass.source].filter(Boolean).join('\n');
    const module=hold(session.loadModuleFromSource(code,'effect','effect.hlsl'));
    const entry=hold(module.findAndCheckEntryPoint(pass.entry,5)); // SLANG_STAGE_FRAGMENT
    const program=hold(session.createCompositeComponentType([module,entry]));
    const linked=hold(program.link());
    const source=linked.getEntryPointCode(0,0);
    if(!source)throw Error(diagnostic());
    return {...pass,source};
   }catch(error){throw Error(pass.name+'：'+error.message);}
   finally{for(const handle of handles.reverse())handle.delete?.();session.delete();}
  });
  return {...model,language:'wgsl',common:'',passes,compiled:true};
 }finally{root.delete();}
}

self.onmessage=async({data:model})=>{
 try{
  const cppBinary=model.cpp?await compileCpp(model.cpp,model.cppAbi):null;
  const shaders=model.language==='hlsl'?await compileShaders(model):model;
  const {cpp,cppAbi,...result}=shaders;
  if(cppBinary)result.cppBinary=cppBinary;
  self.postMessage({model:result},cppBinary?[cppBinary]:[]);
 }catch(error){self.postMessage({error:String(error.message).slice(0,6000)});}
};
