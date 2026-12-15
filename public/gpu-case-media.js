const officialMedia=/^(?:https:\/\/(?:www\.)?shadertoy\.com)?\/media\/a\/([A-Za-z0-9_-]{1,120}\.(?:png|jpe?g|gif|webp|avif|bin|mp4|webm|ogg|mp3|wav))$/i;
const mediaKinds=new Set(['texture','cubemap','volume','video','music']);

function cubemapFaces(src){
 const ext=src.lastIndexOf('.');
 if(ext<0)throw Error('立方纹理需要六个面，或引用 ShaderToy 立方纹理的第一面');
 const prefix=src.slice(0,ext).replace(/_0$/,'');
 return [src,...[1,2,3,4,5].map(face=>prefix+'_'+face+src.slice(ext))];
}

export async function prepareGpuMedia(model,signal){
 const cached=new Map();
 const get=src=>{
  if(/^data:(?:image|video|audio)\/[a-z0-9.+-]+;base64,/i.test(src)||/^data:application\/octet-stream;base64,/i.test(src))return src;
  const asset=officialMedia.exec(src)?.[1];
  if(!asset)throw Error('通道需要内嵌内容或 ShaderToy 官方资料：'+src.slice(0,180));
  if(!cached.has(asset))cached.set(asset,(async()=>{
   const response=await fetch('/api/gpu/shadertoy-media/'+asset,{credentials:'omit',signal});
   if(!response.ok)throw Error('ShaderToy 资料无法读取：'+asset);
   return response.blob();
  })());
  return cached.get(asset);
 };
 const passes=[];
 for(const pass of model.passes){
  const channels=await Promise.all(pass.channels.map(async channel=>{
   if(!mediaKinds.has(channel?.type))return channel;
   if(channel.type==='cubemap')return {...channel,faces:await Promise.all((channel.faces??cubemapFaces(channel.src)).map(get))};
   return {...channel,src:await get(channel.src)};
  }));
  passes.push({...pass,channels});
 }
 return {...model,passes};
}
