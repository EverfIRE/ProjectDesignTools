// Scene parsing is expensive, so keep it off the collaboration/UI thread and
// cancel immediately on navigation, permission changes or a hidden preview.
const failures={
  MAYA_LIMIT:'模型超出预览容量，请在 Maya 中减面后导出 FBX 或 OBJ。',
  MAYA_EMPTY:'没有可显示的静态网格。可在 Maya 中导出 FBX 或 OBJ 用于标注。',
  MAYA_INVALID:'无法解析 Maya 几何。请检查源文件或使用导出的 FBX 或 OBJ。'
};

function readInWorker(buffer,signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./maya-worker.js',import.meta.url),{type:'module'});
    const timer=setTimeout(()=>finish(Error('Maya 预览耗时过长，请简化模型后重试。')),20000);
    const abort=()=>finish(signal.reason);
    function finish(error,result){
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      worker.terminate();
      if(error)reject(error);
      else resolve(result);
    }
    signal.addEventListener('abort',abort,{once:true});
    worker.onerror=()=>finish(Error('Maya 预览组件加载失败，请刷新后重试。'));
    worker.onmessageerror=()=>finish(Error(failures.MAYA_INVALID));
    worker.onmessage=({data})=>finish(data.error?Error(failures[data.error]):null,data);
    // The original buffer remains available to compute the annotation digest.
    try{worker.postMessage(buffer);}catch(error){finish(error);}
  });
}

export async function mayaPreview(T,bytes,signal){
  const {parts,bindPose,omitted,space}=await readInWorker(bytes,signal);
  signal.throwIfAborted();
  const group=new T.Group();
  group.userData.mayaSpace=space;
  const materials=new Map();
  for(const {name,rgb,positions,normals,min,max,center,radius} of parts){
    const key=rgb?.join(',')||'default';
    if(!materials.has(key)){
      const color=rgb?new T.Color(...rgb):new T.Color(0xc4cdd5);
      materials.set(key,new T.MeshStandardMaterial({color,roughness:.78,metalness:.04,side:T.DoubleSide}));
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(positions,3));
    geometry.setAttribute('normal',new T.BufferAttribute(normals,3));
    geometry.boundingBox=new T.Box3(new T.Vector3(...min),new T.Vector3(...max));
    geometry.boundingSphere=new T.Sphere(new T.Vector3(...center),radius);
    const mesh=new T.Mesh(geometry,materials.get(key));
    mesh.name=name;
    group.add(mesh);
  }
  group.userData.mayaStatus=bindPose?'基础网格 · 未应用变形':omitted?'部分网格 · 已忽略不支持的内容':'静态网格';
  return group;
}
