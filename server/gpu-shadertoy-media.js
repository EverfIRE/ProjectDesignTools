export const shaderToyMediaPath=/^\/api\/gpu\/shadertoy-media\/([A-Za-z0-9_-]{1,120}\.(?:png|jpe?g|gif|webp|avif|bin|mp4|webm|ogg|mp3|wav))$/i;
const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',bin:'application/octet-stream',mp4:'video/mp4',webm:'video/webm',ogg:'audio/ogg',mp3:'audio/mpeg',wav:'audio/wav'};
const maxBytes=24*1024*1024;
const inflight=new Map();

export async function shaderToyMedia(asset,{request=fetch}={}){
 if(request!==fetch)return readMedia(asset,request);
 if(inflight.has(asset))return inflight.get(asset);
 if(inflight.size>=6)throw Error('ShaderToy 资料请求繁忙，请稍后重试');
 const pending=readMedia(asset,request).finally(()=>inflight.delete(asset));
 inflight.set(asset,pending);return pending;
}
async function readMedia(asset,request){
 if(typeof asset!=='string'||!shaderToyMediaPath.test('/api/gpu/shadertoy-media/'+asset))throw Error('无效的 ShaderToy 资料文件名');
 const type=mime[asset.split('.').at(-1).toLowerCase()];
 const badMedia=()=>Error('ShaderToy 资料无法读取或格式不受支持');
 try{
  const response=await request('https://www.shadertoy.com/media/a/'+asset,{redirect:'error',signal:AbortSignal.timeout(12000)});
  const contentType=response.headers.get('content-type')?.split(';')[0];
  const validType=contentType===type||contentType==='application/octet-stream'||type==='audio/ogg'&&contentType==='application/ogg';
  if(!response.ok||!validType||!response.body||Number(response.headers.get('content-length'))>maxBytes){
   await response.body?.cancel();throw badMedia();
  }
  let bytes=0;
  const chunks=[],reader=response.body.getReader();
  try{
   while(true){
    const {value,done}=await reader.read();
    if(done)break;
    bytes+=value.byteLength;
    if(bytes>maxBytes){await reader.cancel();throw badMedia();}
    chunks.push(value);
   }
  }finally{reader.releaseLock();}
  return {type,body:Buffer.concat(chunks,bytes)};
 }catch{throw badMedia();}
}
