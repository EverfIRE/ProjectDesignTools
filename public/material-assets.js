import {isMaterialAssetId} from './core/material-resource.js';
import {renderedMediaURL} from './local-media.js';

let capabilityRequest;
export async function materialAvailable() {
  capabilityRequest ??= fetch('/api/rendering/plugins',{cache:'no-store'}).then(async response => {
    if (!response.ok) throw Error('无法读取材质插件状态');
    return (await response.json()).plugins?.some(plugin=>plugin.id==='material' && plugin.status==='ready');
  }).finally(()=>{capabilityRequest=null;});
  return capabilityRequest;
}

export function materialAssets(getSession) {
  function session() {
    const value = getSession?.();
    if (!value) throw Error('请在已打开的工程中访问材质资料');
    return value;
  }
  async function checked(url,options={}) {
    const access=session(), headers=new Headers(options.headers);
    if (access.sessionToken) headers.set('Authorization','Bearer '+access.sessionToken);
    const result=await fetch(url,{...options,headers});
    session();
    if (!result.ok) throw Error((await result.json().catch(()=>({}))).message || '材质请求失败（'+result.status+'）');
    return result;
  }
  async function loadAsset(id,{signal}={}) {
    if (!isMaterialAssetId(id)) throw Error('材质附件引用无效');
    const access=session();
    if (access.readAsset) {
      const asset=await access.readAsset(id);
      if (asset?.blob) return asset.blob;
    }
    if (access.sessionToken) return (await checked('/api/projects/'+encodeURIComponent(access.projectId)+'/assets/'+id,{signal})).blob();
    const local=renderedMediaURL('local-asset:'+id);
    if (local) return (await fetch(local,{signal})).blob();
    throw Error('工程中缺少材质附件 '+id);
  }
  async function storeBlob(blob,ext,mime,{signal}={}) {
    signal?.throwIfAborted();
    const {digestBlob}=await import('./core/portable-archive.js');
    const {sha256}=await digestBlob(blob,{signal});
    const access=session(), id='a_'+sha256.slice(0,32), name=sha256.slice(0,24)+'.'+ext;
    if (access.storeAsset) {
      await access.storeAsset({id,name,mime,blob:blob.slice(0,blob.size,mime)});
      return id;
    }
    const response=await checked('/api/projects/'+encodeURIComponent(access.projectId)+'/assets?name='+encodeURIComponent(name),{
      method:'POST',headers:{'Content-Type':mime,'X-Asset-SHA256':sha256,'X-Asset-Size':String(blob.size)},body:blob,signal});
    return (await response.json()).asset.id;
  }
  async function listTextures() {
    const access=session();
    const all=access.listAssets?await access.listAssets():access.sessionToken?
      (await (await checked('/api/projects/'+encodeURIComponent(access.projectId)+'/assets')).json()).assets:[];
    return all.filter(item=>['image/jpeg','image/png','image/webp'].includes(item.mime));
  }
  return {loadAsset,storeBlob,listTextures};
}

export function downloadMaterialFile(blob,name) {
  const url=URL.createObjectURL(blob), anchor=document.createElement('a');
  anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
}
