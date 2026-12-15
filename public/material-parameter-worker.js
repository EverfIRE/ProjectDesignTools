let update;

function driver(exports) {
  if (typeof exports.wenshu_material_parameters === 'function') {
    if (!(exports.memory instanceof WebAssembly.Memory) || typeof exports.wenshu_material_update !== 'function') {
      throw new Error('C++ 材质缺少类型化参数绑定');
    }
    const pointer = exports.wenshu_material_parameters();
    const view = size => new Float32Array(exports.memory.buffer,pointer,size);
    return (values,time,frame) => {
      view(values.length).set(values);
      exports.wenshu_material_update(time,frame);
      values.set(view(values.length));
    };
  }
  const uniform = exports.wenshu_uniform;
  if (typeof uniform !== 'function') throw new Error('C++ 材质驱动缺少 wenshu_uniform 导出');
  return (values,time,frame) => {
    for (let index = 0; index < values.length; index++) values[index] = uniform(index,time,frame,values[index]);
  };
}

self.onmessage = async ({data}) => {
  try {
    if (data.binary) {
      const {instance} = await WebAssembly.instantiate(data.binary,{});
      instance.exports.__wasm_call_ctors?.();
      update = driver(instance.exports);
      self.postMessage({ready:true});
      return;
    }
    const {values,time,frame} = data;
    update(values,time,frame);
    for (let index = 0; index < values.length; index++) if (!Number.isFinite(values[index])) values[index] = 0;
    self.postMessage({values},[values.buffer]);
  } catch(error) {
    self.postMessage({error:error.message});
  }
};
