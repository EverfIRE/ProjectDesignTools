import {DEPTH_FORMAT,HDR_FORMAT,PRESENT_SHADER,SCENE_SHADER,VERTEX_LAYOUT,frameUniforms,isBlended,materialShader,meshGeometry} from './material-preview-scene.js';

let sharedDevice;
function getGpu() {
  if (sharedDevice) return sharedDevice;
  sharedDevice = (async () => {
    const gpu = globalThis.navigator?.gpu;
    if (!gpu) throw Error('当前浏览器或网络地址未启用 WebGPU，请使用支持 WebGPU 的浏览器并通过 HTTPS 访问');
    const adapter = await gpu.requestAdapter();
    if (!adapter) throw Error('找不到可用的 WebGPU 图形适配器');
    const device = await adapter.requestDevice();
    const format = gpu.getPreferredCanvasFormat();
    device.lost.then(() => { sharedDevice = undefined; });
    return {device,format};
  })().catch(error => { sharedDevice = undefined; throw error; });
  return sharedDevice;
}

const vertexState = module => ({module,entryPoint:'meshVertex',buffers:[VERTEX_LAYOUT]});
const fullscreenState = module => ({module,entryPoint:'fullscreen'});
const frameSize = 112;
const depthState = depthWriteEnabled => ({format:DEPTH_FORMAT,depthCompare:'less',depthWriteEnabled});
const depthAttachment = (view,depthLoadOp = 'clear') => ({view,depthLoadOp,depthClearValue:1,depthStoreOp:'store'});
const colorAttachment = (view,loadOp = 'clear') => ({view,loadOp,clearValue:{r:0,g:0,b:0,a:1},storeOp:'store'});
const rawBuffer = (device,data,usage) => {
  const buffer = device.createBuffer({size:Math.ceil(data.byteLength/4)*4,usage,mappedAtCreation:true});
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
  buffer.unmap();
  return buffer;
};

function gpuGeometry(device,name) {
  const {vertices,indices} = meshGeometry(name);
  return {vertex:rawBuffer(device,vertices,GPUBufferUsage.VERTEX),
    index:rawBuffer(device,indices,GPUBufferUsage.INDEX),count:indices.length};
}

function drawGeometry(pass,geometry) {
  pass.setVertexBuffer(0,geometry.vertex);
  pass.setIndexBuffer(geometry.index,'uint16');
  pass.drawIndexed(geometry.count);
}

function bufferLayout(binding, type, visibility, size) {
  return {binding,visibility,buffer:{type,minBindingSize:size}};
}

const pipelines = new WeakMap();
function scenePipelines(device,format) {
  if (pipelines.has(device)) return pipelines.get(device);
  const initialize = (async () => {
    const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const frame = bufferLayout(0,'uniform',both,frameSize);
    const frameLayout = device.createBindGroupLayout({entries:[frame]});
    const materialFrameLayout = device.createBindGroupLayout({entries:[frame,
      {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'depth'}}]});
    const presentLayout = device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'unfilterable-float'}}]});
    const scene = device.createShaderModule({label:'Material preview scene',code:SCENE_SHADER});
    const presentation = device.createShaderModule({label:'Material preview display',code:PRESENT_SHADER});
    const sceneLayout = device.createPipelineLayout({bindGroupLayouts:[frameLayout]});
    const [sky,floor,present] = await Promise.all([
      device.createRenderPipelineAsync({label:'Preview sky',layout:sceneLayout,vertex:fullscreenState(scene),
        fragment:{module:scene,entryPoint:'sky',targets:[{format:HDR_FORMAT}]},depthStencil:depthState(false)}),
      device.createRenderPipelineAsync({label:'Preview ground',layout:sceneLayout,vertex:vertexState(scene),
        fragment:{module:scene,entryPoint:'floorColor',targets:[{format:HDR_FORMAT}]},depthStencil:depthState(true)}),
      device.createRenderPipelineAsync({label:'Preview tone mapping',layout:device.createPipelineLayout({bindGroupLayouts:[presentLayout]}),
        vertex:fullscreenState(presentation),fragment:{module:presentation,entryPoint:'present',targets:[{format}]}})
    ]);
    return {sky,floor,present,frameLayout,materialFrameLayout,presentLayout,materials:new Map(),geometry:new Map()};
  })();
  pipelines.set(device,initialize);
  return initialize;
}

function blendState(mode) {
  if (!isBlended(mode)) return undefined;
  return {color:{srcFactor:'src-alpha',dstFactor:mode === 'additive' ? 'one' : 'one-minus-src-alpha',operation:'add'},
    alpha:{srcFactor:'zero',dstFactor:'one',operation:'add'}};
}

function materialPipelines(device,scene,artifact,shader) {
  const key = `${artifact.blend}:${artifact.doubleSided}\n${shader.source}`;
  if (scene.materials.has(key)) return scene.materials.get(key);
  const entry = (async () => {
    const module = device.createShaderModule({label:'Material graph',code:shader.source});
    const info = await module.getCompilationInfo();
    const issue = info.messages.find(item => item.type === 'error');
    if (issue) throw Object.assign(Error(issue.message),shader.diagnostics.get(issue.lineNum));
    const fragment = GPUShaderStage.FRAGMENT;
    const entries = [bufferLayout(0,'uniform',fragment,Math.max(16,artifact.parameters.length*16))];
    artifact.textures.forEach((_,i) => {
      entries.push({binding:i*2+1,visibility:fragment,texture:{sampleType:'float'}},
        {binding:i*2+2,visibility:fragment,sampler:{type:'filtering'}});
    });
    const layout = device.createBindGroupLayout({entries});
    const pipelineLayout = device.createPipelineLayout({bindGroupLayouts:[scene.materialFrameLayout,layout]});
    const blended = isBlended(artifact.blend);
    const create = cullMode => device.createRenderPipelineAsync({label:`${artifact.blend} material`,layout:pipelineLayout,
      vertex:vertexState(module),primitive:{cullMode},depthStencil:depthState(!blended),
      fragment:{module,entryPoint:'materialColor',targets:[{format:HDR_FORMAT,blend:blendState(artifact.blend)}]}});
    const [main,back] = await Promise.all([create(artifact.doubleSided && !blended ? 'none' : 'back'),
      blended && artifact.doubleSided ? create('front') : null]);
    return {layout,main,back};
  })();
  scene.materials.set(key,entry);
  entry.catch(() => { if (scene.materials.get(key) === entry) scene.materials.delete(key); });
  if (scene.materials.size > 24) scene.materials.delete(scene.materials.keys().next().value);
  return entry;
}

function compiledArtifact(value) {
  if (value?.version !== 1 || typeof value.source !== 'string' || value.source.length > 512_000 ||
      !Array.isArray(value.parameters) || value.parameters.length > 128 || !Array.isArray(value.textures) || value.textures.length > 15 ||
      !['opaque','masked','translucent','additive'].includes(value.blend) || !['lit','unlit'].includes(value.shading) ||
      !Number.isFinite(value.maskThreshold) || value.maskThreshold < 0 || value.maskThreshold > 1 ||
      value.helpers && (!Array.isArray(value.helpers) || value.helpers.length > 256 || value.helpers.some(item => typeof item.source !== 'string' || item.source.length > 32768)) ||
      value.wasm && (typeof value.wasm !== 'string' || value.wasm.length > 1_500_000)) {
    throw Error('材质的编译数据格式无效');
  }
  const mesh = value.preview?.mesh;
  return {...value,preview:{...value.preview,mesh:['sphere','plane','cube'].includes(mesh) ? mesh : 'sphere'}};
}

async function loadImage(loadAsset,assetId) {
  const source = await loadAsset?.(assetId);
  if (source instanceof ImageBitmap) return {image:source,owned:false};
  let blob = source;
  if (typeof source === 'string') {
    const url = new URL(source,location.href);
    if (url.origin !== location.origin && url.protocol !== 'blob:') throw Error('纹理需要使用本项目中的图片');
    const response = await fetch(url);
    if (!response.ok) throw Error('无法读取纹理文件');
    blob = await response.blob();
  }
  if (!(blob instanceof Blob)) throw Error('找不到可供预览的纹理文件');
  return {image:await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'}),owned:true};
}

async function gpuTexture(device,slot,loadAsset) {
  const format = slot.colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
  let image, owned, texture;
  try {
    if (slot.assetId) ({image,owned} = await loadImage(loadAsset,slot.assetId));
    const size = image ? [image.width,image.height] : [1,1];
    if (size.some(n => n > Math.min(device.limits.maxTextureDimension2D,8192))) throw Error('纹理超过预览尺寸上限');
    texture = device.createTexture({label:slot.name || slot.assetId || 'Default material texture',size,format,
      usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT});
    if (image) device.queue.copyExternalImageToTexture({source:image},{texture,colorSpace:'srgb'},size);
    else {
      const pixel = slot.colorSpace === 'normal' ? [128,128,255,255] : [255,255,255,255];
      device.queue.writeTexture({texture},new Uint8Array(pixel),{},size);
    }
    const address = {repeat:'repeat',clamp:'clamp-to-edge',mirror:'mirror-repeat'}[slot.wrap] ?? 'repeat';
    const filter = slot.filter === 'nearest' ? 'nearest' : 'linear';
    const sampler = device.createSampler({addressModeU:address,addressModeV:address,magFilter:filter,minFilter:filter});
    return {texture,sampler};
  } catch(error) {
    texture?.destroy();
    throw Object.assign(Error(`纹理 ${slot.name || slot.assetId}：${error.message}`),{nodeId:slot.nodeId});
  } finally {
    if (owned) image.close();
  }
}

function parameterWorker(binary) {
  if (!binary) return null;
  const worker = new Worker(new URL('./material-parameter-worker.js',import.meta.url));
  let pending;
  const settle = (error,value) => {
    if (!pending) return;
    const {resolve,reject,timer} = pending;
    pending = null;
    clearTimeout(timer);
    if (error) reject(error); else resolve(value);
  };
  worker.onmessage = ({data}) => settle(data.error ? Error(data.error) : null,data.values);
  worker.onerror = event => settle(Error(event.message || '材质 C++ 参数进程执行失败'));
  function request(message,transfer,timeout) {
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {
        worker.terminate();
        settle(Error('材质 C++ 参数进程执行超时'));
      },timeout);
      pending = {resolve,reject,timer};
      worker.postMessage(message,transfer);
    });
  }
  const buffer = Uint8Array.from(atob(binary),char => char.charCodeAt(0)).buffer;
  return {ready:request({binary:buffer},[buffer],4000), update:(values,time,frame) => request({values,time,frame},[values.buffer],1200),
    dispose() { worker.terminate(); settle(new DOMException('预览已释放','AbortError')); }};
}

function parameterValues(artifact,overrides) {
  const data = new Float32Array(Math.max(4,artifact.parameters.length*4));
  artifact.parameters.forEach(({value,name,type},i) => {
    const selected = overrides.get(name) ?? value;
    const size = {float:1,vec2:2,vec3:3,vec4:4}[type] ?? 1;
    for (let axis = 0; axis < size; axis++) {
      const component = Array.isArray(selected) ? selected[axis] : selected;
      data[i*4+axis] = Number.isFinite(component) ? component : 0;
    }
  });
  return data;
}

export function createMaterialPreview(canvas,{loadAsset,onError} = {}) {
  let context, device, format, scene, uniform, frameBind, targets, initialized, current, graph, graphOptions, originalArtifact;
  let generation = 0, disposed = false, visible = true, paused = false, raf = 0, elapsed = 0, last = 0, frame = 0;
  let overrides = new Map(), pointer, yaw = 0.34, pitch = 0.14, distance = 3.25;
  const events = new AbortController();
  const eventOptions = {signal:events.signal};
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) requestFrame(); else last = 0;
  }) : null;
  observer?.observe(canvas);
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(requestFrame) : null;
  resize?.observe(canvas);
  canvas.addEventListener('pointerdown',event => {
    if (event.button !== 0) return;
    pointer = {id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
  },eventOptions);
  canvas.addEventListener('pointermove',event => {
    if (pointer?.id !== event.pointerId) return;
    yaw -= (event.clientX-pointer.x)*0.008;
    pitch = Math.min(1.48,Math.max(-0.45,pitch+(event.clientY-pointer.y)*0.008));
    pointer = {id:pointer.id,x:event.clientX,y:event.clientY};
    requestFrame();
  },eventOptions);
  canvas.addEventListener('lostpointercapture',() => { pointer = null; },eventOptions);
  canvas.addEventListener('wheel',event => {
    if (!event.ctrlKey && !event.altKey) return;
    event.preventDefault();
    distance = Math.min(8,Math.max(2.2,distance*Math.exp(event.deltaY*0.001)));
    requestFrame();
  },{...eventOptions,passive:false});

  async function initialize() {
    if (!initialized) initialized = (async () => {
      ({device,format} = await getGpu());
      scene = await scenePipelines(device,format);
      if (disposed) return;
      context = canvas.getContext('webgpu');
      if (!context) throw Error('当前浏览器无法创建 WebGPU 画布');
      context.configure({device,format,alphaMode:'opaque'});
      uniform = device.createBuffer({size:frameSize,usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
      frameBind = device.createBindGroup({layout:scene.frameLayout,entries:[{binding:0,resource:{buffer:uniform}}]});
      device.lost.then(info => {
        if (!disposed) {
          initialized = null;
          disposeCandidate(current);
          current = null;
          destroyTargets();
          uniform?.destroy();
          onError?.(Error(`WebGPU 设备丢失：${info.message || info.reason}`));
        }
      });
    })().catch(error => { initialized = null; throw error; });
    await initialized;
  }

  function destroyTargets() {
    if (!targets) return;
    for (const texture of targets.textures) texture.destroy();
    targets = null;
  }

  function resizeTargets() {
    const scale = Math.min(globalThis.devicePixelRatio || 1,2);
    const width = Math.max(1,Math.min(2048,Math.round((canvas.clientWidth || canvas.width)*scale)));
    const height = Math.max(1,Math.min(2048,Math.round((canvas.clientHeight || canvas.height)*scale)));
    if (targets?.width === width && targets.height === height) return;
    destroyTargets();
    canvas.width = width;
    canvas.height = height;
    const size = [width,height];
    const make = (label,format,read) => device.createTexture({label,size,format,
      usage:GPUTextureUsage.RENDER_ATTACHMENT | (read ? GPUTextureUsage.TEXTURE_BINDING : 0)});
    const hdr = make('Material preview linear color',HDR_FORMAT,true);
    const ground = make('Preview scene depth',DEPTH_FORMAT,true);
    const depth = make('Preview material depth',DEPTH_FORMAT,false);
    const color = hdr.createView(), groundView = ground.createView(), depthView = depth.createView();
    const materialFrame = device.createBindGroup({layout:scene.materialFrameLayout,entries:[
      {binding:0,resource:{buffer:uniform}}, {binding:1,resource:groundView}]});
    const display = device.createBindGroup({layout:scene.presentLayout,entries:[{binding:0,resource:color}]});
    targets = {width,height,textures:[hdr,ground,depth],color,groundView,depthView,materialFrame,display};
  }

  function geometry(mesh) {
    if (!scene.geometry.has(mesh)) scene.geometry.set(mesh,gpuGeometry(device,mesh));
    return scene.geometry.get(mesh);
  }

  function encode(candidate, present = true) {
    resizeTargets();
    const {width,height,color,groundView,depthView,materialFrame,display} = targets;
    const {artifact,render,bind} = candidate;
    device.queue.writeBuffer(uniform,0,frameUniforms({yaw,pitch,distance,time:elapsed,width,height,background:artifact.preview.background}));
    const commands = device.createCommandEncoder({label:'Material preview frame'});
    const backdrop = commands.beginRenderPass({label:'Preview environment',colorAttachments:[colorAttachment(color)],depthStencilAttachment:depthAttachment(groundView)});
    backdrop.setBindGroup(0,frameBind);
    backdrop.setPipeline(scene.sky);
    backdrop.draw(3);
    backdrop.setPipeline(scene.floor);
    drawGeometry(backdrop,geometry('floor'));
    backdrop.end();

    const pass = commands.beginRenderPass({label:'Preview material mesh',colorAttachments:[colorAttachment(color,'load')],depthStencilAttachment:depthAttachment(depthView)});
    pass.setBindGroup(0,materialFrame);
    pass.setBindGroup(1,bind);
    const mesh = geometry(artifact.preview.mesh);
    if (render.back) {
      pass.setPipeline(render.back);
      drawGeometry(pass,mesh);
    }
    pass.setPipeline(render.main);
    drawGeometry(pass,mesh);
    pass.end();

    if (present) {
      const displayPass = commands.beginRenderPass({label:'Display preview',colorAttachments:[colorAttachment(context.getCurrentTexture().createView())]});
      displayPass.setPipeline(scene.present);
      displayPass.setBindGroup(0,display);
      displayPass.draw(3);
      displayPass.end();
    }
    device.queue.submit([commands.finish()]);
  }

  function upload(candidate,data) {
    device.queue.writeBuffer(candidate.uniform,0,data);
  }

  function disposeCandidate(candidate) {
    if (!candidate) return;
    candidate.worker?.dispose();
    candidate.uniform?.destroy();
    candidate.textures?.forEach(item => item.texture.destroy());
  }

  function update(candidate) {
    if (candidate.pending || !candidate.dirty && (!candidate.artifact.cppDriver || paused)) return;
    candidate.dirty = false;
    const values = parameterValues(candidate.artifact,overrides);
    if (!candidate.worker) { upload(candidate,values); return; }
    candidate.pending = candidate.worker.update(values,elapsed,frame).then(data => {
      if (candidate !== current || disposed) return;
      upload(candidate,data);
      requestFrame();
    }).catch(error => {
      if (candidate !== current || disposed) return;
      candidate.worker.dispose();
      candidate.worker = null;
      onError?.(error);
    }).finally(() => { candidate.pending = null; });
  }

  function requestFrame() {
    if (!raf && !disposed && current && visible) raf = requestAnimationFrame(tick);
  }

  function tick(now) {
    raf = 0;
    if (!current || disposed || !visible) return;
    if (!paused && last) elapsed += Math.min((now-last)/1000,0.1);
    last = now;
    try {
      update(current);
      encode(current);
      frame++;
      if (!paused) requestFrame();
    } catch(error) {
      onError?.(error);
    }
  }

  async function install(compiled,revision,parameterOverrides = new Map()) {
    if (disposed || revision !== generation) return null;
    const artifact = compiledArtifact(compiled);
    const shader = materialShader(artifact);
    const candidate = {artifact,textures:[],dirty:false};
    try {
      await initialize();
      if (disposed || revision !== generation) return null;
      candidate.render = await materialPipelines(device,scene,artifact,shader);
      if (disposed || revision !== generation) return null;
      const textures = await Promise.allSettled(artifact.textures.map(slot => gpuTexture(device,slot,loadAsset)));
      candidate.textures = textures.filter(item => item.status === 'fulfilled').map(item => item.value);
      const badTexture = textures.find(item => item.status === 'rejected');
      if (badTexture) throw badTexture.reason;
      if (disposed || revision !== generation) return null;
      const values = parameterValues(artifact,parameterOverrides);
      candidate.uniform = device.createBuffer({size:values.byteLength,usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
      candidate.worker = parameterWorker(artifact.wasm);
      if (candidate.worker) await candidate.worker.ready;
      upload(candidate,candidate.worker ? await candidate.worker.update(values,elapsed,frame) : values);
      const entries = [{binding:0,resource:{buffer:candidate.uniform}}];
      candidate.textures.forEach((item,i) => entries.push({binding:i*2+1,resource:item.texture.createView()}, {binding:i*2+2,resource:item.sampler}));
      device.pushErrorScope('validation');
      let validation;
      try {
        candidate.bind = device.createBindGroup({layout:candidate.render.layout,entries});
        encode(candidate,false);
      } finally {
        validation = await device.popErrorScope();
      }
      if (validation) throw Error(validation.message);
      await device.queue.onSubmittedWorkDone();
      if (disposed || revision !== generation) return null;
      encode(candidate);
      disposeCandidate(current);
      current = candidate;
      overrides = parameterOverrides;
      requestFrame();
      return {...artifact,shader:shader.source};
    } catch(error) {
      if (disposed || revision !== generation) return null;
      throw error;
    } finally {
      if (current !== candidate) disposeCandidate(candidate);
    }
  }

  async function setGraph(next,options = {}) {
    const revision = ++generation;
    try {
      const {compileMaterialPreview} = await import('./material-compiler.js');
      const compiled = await compileMaterialPreview(next,options);
      const result = await install(compiled,revision,new Map(Object.entries(options.parameters ?? {})));
      if (result) { graph = next; graphOptions = options; }
      return result;
    } catch(error) {
      if (disposed || revision !== generation) return null;
      throw error;
    }
  }

  return {
    setGraph,
    cancelPending() { generation++; },
    async setCompiled(artifact) {
      const result = await install(artifact,++generation);
      if (result) { graph = null; graphOptions = null; originalArtifact = artifact; }
      return result;
    },
    setParameters(values) {
      if (!current) return Promise.resolve(null);
      const change = Object.entries(values ?? {});
      const previous = new Map(overrides);
      if (!change.length) overrides.clear();
      for (const [name,value] of change) {
        if (value === undefined) overrides.delete(name); else overrides.set(name,value);
      }
      function changesBinding([name,value], map) {
        return ['string','boolean'].includes(typeof value) && value !== map.get(name);
      }
      if ([...overrides].some(pair => changesBinding(pair,previous)) || [...previous].some(pair => changesBinding(pair,overrides))) {
        if (graph) return setGraph(graph,{...graphOptions,parameters:Object.fromEntries(overrides)});
        const revision = ++generation;
        const adjusted = {...originalArtifact,textures:originalArtifact.textures.map(slot => {
          const id = overrides.get(slot.name);
          return typeof id === 'string' ? {...slot,assetId:id} : slot;
        })};
        return install(adjusted,revision,new Map(overrides));
      }
      current.dirty = true;
      requestFrame();
      return Promise.resolve(null);
    },
    pause(value = true) { paused = Boolean(value); last = 0; requestFrame(); },
    setTime(seconds) {
      elapsed = Number.isFinite(seconds) ? Math.max(0,seconds) : 0;
      if (current) current.dirty = true;
      requestFrame();
    },
    async captureCover() {
      if (!current || disposed) throw Error('需要先编译并绘制材质，才能保存封面');
      encode(current);
      return new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('无法读取材质封面')),'image/png'));
    },
    dispose() {
      disposed = true;
      generation++;
      events.abort();
      observer?.disconnect();
      resize?.disconnect();
      if (raf) cancelAnimationFrame(raf);
      disposeCandidate(current);
      destroyTargets();
      uniform?.destroy();
      context?.unconfigure();
    }
  };
}
