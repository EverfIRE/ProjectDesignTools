import {projectOwnedMediaId} from './core/embedded-media.js';
import {PROJECT_ASSET_FILE_BYTES,isModelMime,isMayaMime} from './core/project-asset-types.js';
import {modelSpace,sourceSpace} from './model-space.js';

async function readModel(url, getSession, signal) {
  const access = getSession?.();
  const id = access && projectOwnedMediaId(url, access.projectId);
  if (!id) throw Error('模型附件不属于当前项目。');
  let blob, mime;
  if (access.readAsset) {
    const asset = await access.readAsset(id);
    blob = asset?.blob;
    mime = asset?.mime || blob?.type;
  } else if (access.sessionToken) {
    const response = await fetch('/api/projects/'+encodeURIComponent(access.projectId)+'/assets/'+id+'?preview=1', {
      headers: {Authorization:'Bearer '+access.sessionToken}, redirect:'error', signal
    });
    if (!response.ok) throw Error('模型读取失败（'+response.status+'）');
    mime = response.headers.get('content-type')?.split(';')[0];
    if (isModelMime(mime) && Number(response.headers.get('content-length')) <= PROJECT_ASSET_FILE_BYTES)
      blob = await response.blob();
  }
  if (!blob || !isModelMime(mime) || blob.size > PROJECT_ASSET_FILE_BYTES)
    throw Error('请使用当前项目中的 FBX、OBJ 或 Maya 文件。');
  return {mime,blob,bytes:await blob.arrayBuffer()};
}

function releaseModel(model) {
  const resources = new Set();
  model?.traverse(child => {
    if (child.geometry) resources.add(child.geometry);
    if (child.skeleton) resources.add(child.skeleton);
    for (const material of [child.material].flat()) if (material) {
      resources.add(material);
      for (const prop of Object.values(material)) if (prop?.isTexture) resources.add(prop);
    }
  });
  for (const resource of resources) resource.dispose();
}

// OBJ/FBX loaders use Phong or Lambert. Share one converted material per
// source, including embedded texture references, and leave Maya PBR intact.
function prepareMeshes(T, model) {
  const converted = new Map();
  function surface(source) {
    if (converted.has(source)) return converted.get(source);
    source.side = T.DoubleSide;
    if (source.isMeshStandardMaterial) return source;
    const material = new T.MeshStandardMaterial({roughness:.62, metalness:0});
    for (const key of ['name','side','map','alphaMap','transparent','opacity','alphaTest','depthWrite',
      'vertexColors','flatShading','normalMap','normalMapType','bumpMap','bumpScale','emissiveMap',
      'emissiveIntensity','aoMap','aoMapIntensity','lightMap','lightMapIntensity','displacementMap',
      'displacementScale','displacementBias','wireframe','visible']) {
      if (source[key] !== undefined) material[key] = source[key];
    }
    for (const key of ['color','emissive','normalScale']) if (source[key]) material[key].copy(source[key]);
    if (!material.map && !material.vertexColors && material.color.getHex() === 0xffffff)
      material.color.setHex(0xc4c8ce);
    converted.set(source,material);
    source.dispose();
    return material;
  }
  model.traverse(child => {
    if (child.isLight) child.visible = false;
    if (!child.isMesh) return;
    if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals();
    child.material = Array.isArray(child.material) ? child.material.map(surface) : surface(child.material);
  });
}

function studioLight(T,renderer,scene,camera) {
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .9;
  const key = new T.DirectionalLight(0xfff4e6, 2.35);
  const rim = new T.DirectionalLight(0xd9eaff, 1.3);
  key.position.set(-3,6,3);
  rim.position.set(3,1,-5);
  scene.add(camera, key, rim, new T.HemisphereLight(0xe4efff,0xbdb5af,.48));
  const fill = new T.DirectionalLight(0xf4f8ff,.65);
  fill.position.set(-3,1,4);
  camera.add(fill,fill.target);
  if (!renderer.extensions.has('EXT_color_buffer_float')) return;
  const generator = new T.PMREMGenerator(renderer);
  const room = new T.RoomEnvironment();
  try {
    const environment = generator.fromScene(room,.04,.1,100,{size:128});
    scene.environment = environment.texture;
    scene.environmentIntensity = .32;
    return environment;
  } finally {
    room.dispose();
    generator.dispose();
  }
}

async function show(view, getSession, signal, resolveContext) {
  const stage = view.querySelector('.model-stage');
  const status = stage.querySelector('[role=status]');
  const reset = view.querySelector('[data-model-reset]');
  let model, renderer, environment, controls, resize, frame, review;
  const urls = new Set();
  function dispose() {
    review?.dispose();review=null;
    cancelAnimationFrame(frame);
    resize?.disconnect();
    controls?.dispose();
    environment?.dispose(); environment = null;
    releaseModel(model);
    renderer?.domElement.remove();
    renderer?.dispose();
    renderer?.forceContextLoss();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    model = renderer = controls = null;
    reset.disabled = true;
    reset.onclick = null;
    status.hidden = false;
  }
  signal.addEventListener('abort',dispose,{once:true});
  status.textContent = '正在加载模型…';
  try {
    const [T, {mime,blob,bytes}] = await Promise.all([
      import('./vendor/three/model.js'),readModel(view.dataset.modelUrl,getSession,signal)
    ]);
    if (signal.aborted || !view.isConnected || !getSession()) return;
    const manager = new T.LoadingManager();
    manager.createEmbeddedURL = blob => {
      const url = URL.createObjectURL(blob);
      urls.add(url);
      return url;
    };
    // Never request paths or network addresses supplied by an FBX file.
    const white = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    manager.setURLModifier(url => urls.has(url) || /^data:image\/(png|jpe?g|bmp|webp);base64,/i.test(url) ? url : white);
    if(isMayaMime(mime)){
      const link=document.createElement('a');
      const name=view.querySelector('.model-toolbar strong')?.textContent;
      link.className='button quiet small';
      link.textContent='下载源文件';
      link.download=name&&/\.m[ab]$/i.test(name)?name:'Maya.'+(mime==='model/x-maya-ascii'?'ma':'mb');
      link.href=URL.createObjectURL(blob);
      reset.before(link);
      signal.addEventListener('abort',()=>{URL.revokeObjectURL(link.href);link.remove();},{once:true});
      const {mayaPreview}=await import('./maya-preview.js');
      model=await mayaPreview(T,bytes,signal);
      if(signal.aborted||!view.isConnected||!getSession()){releaseModel(model);return;}
      const detail=document.createElement('small');
      detail.className='maya-detail';
      detail.textContent=model.userData.mayaStatus;
      view.querySelector('.model-name').append(detail);
      signal.addEventListener('abort',()=>detail.remove(),{once:true});
    } else {
      try {
        model = mime === 'model/obj' ? new T.OBJLoader(manager).parse(new TextDecoder().decode(bytes)) : new T.FBXLoader(manager).parse(bytes,'');
      } catch { throw Error('无法解析模型。请检查 OBJ 或 FBX 7.x 文件。'); }
    }
    prepareMeshes(T,model);
    const blockId=view.closest('[data-block]')?.dataset.block;
    const context=blockId&&resolveContext?.(blockId);
    const settingsKey=context?.session?.storageKey?.('linkweave:model-space:v1:'+context.session.project?.id+':'+view.dataset.modelUrl);
    const header=mime==='model/obj'?new TextDecoder().decode(bytes.slice(0,8192)):'';
    if(mime==='model/fbx')model.userData.fbxSpace??={};
    const space=modelSpace(T,model,sourceSpace(model.userData,header),settingsKey);
    const radius=1;
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(38,1,radius/1000,radius*200);
    scene.add(space.root);
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2',{alpha:true,antialias:true});
    if (!gl) throw Error('三维预览需要 WebGL 2，请启用浏览器硬件加速。');
    renderer = new T.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true});
    environment = studioLight(T,renderer,scene,camera);
    canvas.tabIndex = 0;
    canvas.title = '拖动旋转 · 滚轮缩放 · 右键平移';
    canvas.setAttribute('aria-label',canvas.title);
    stage.append(canvas);
    status.hidden = true;
    controls = new T.OrbitControls(camera,canvas);
    controls.minDistance = radius*0.05;
    controls.maxDistance = radius*100;
    const draw = () => {
      if (!renderer || frame) return;
      frame = requestAnimationFrame(() => { frame = null; renderer.render(scene,camera);review?.render(); });
    };
    manager.onLoad = draw;
    controls.addEventListener('change',draw);
    let distance;
    function fit() {
      const w = Math.max(1,stage.clientWidth), h = Math.max(1,stage.clientHeight);
      renderer.setPixelRatio(Math.min(devicePixelRatio,2,2048/Math.max(w,h)));
      renderer.setSize(w,h,false);
      camera.aspect = w/h;
      camera.updateProjectionMatrix();
      const half = Math.atan(Math.tan(camera.fov*Math.PI/360)*Math.min(1,camera.aspect));
      const previous = distance;
      distance = 1.08*radius/Math.sin(half);
      if (previous) camera.position.sub(controls.target).multiplyScalar(distance/previous).add(controls.target);
      controls.update();
      draw();
    }
    reset.onclick = () => {
      controls.target.set(0,0,0);
      camera.position.set(0.7,0.5,1.6).setLength(distance).add(controls.target);
      controls.update();
      draw();
    };
    fit();
    reset.disabled = false;
    reset.onclick();
    resize = new ResizeObserver(fit);
    resize.observe(stage);
    if(context?.session&&(context.pageId||context.homeModuleId)){
      const {mountReview}=await import('./model-review.js');
      if(signal.aborted||!view.isConnected||!getSession())return;
      review=mountReview({T,view,stage,canvas,camera,scene,renderer,controls,radius,draw,fit,reset,context,getSession,
        space,center:new T.Vector3()},blob,signal);
    }
  } catch (error) {
    if (signal.aborted) return;
    dispose();
    status.textContent = error.message;
  }
}

export function mountModelViews(root,getSession,resolveContext) {
  const views = root.querySelectorAll('[data-model-url]');
  if (!views.length) return () => {};
  const active = new Map();
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (isIntersecting && !active.has(target)) {
        const controller = new AbortController();
        active.set(target,controller);
        void show(target,getSession,controller.signal,resolveContext);
      } else if (!isIntersecting&&!target.querySelector('.model-review[open]')) {
        active.get(target)?.abort();
        active.delete(target);
      }
    }
  },{rootMargin:'180px'});
  for (const view of views) observer.observe(view);
  return () => {
    observer.disconnect();
    for (const controller of active.values()) controller.abort();
    active.clear();
  };
}
