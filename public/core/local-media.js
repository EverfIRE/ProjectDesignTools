/** Same-origin document URLs for media belonging to the active local project. */
const urls=new Map();let owner='',generation=0;
const placeholder='about:blank#wenshu-local-media=';
let lazy;
export function renderedMediaURL(url){
 if(!/^local-asset:/.test(url||''))return url;
 const base=url.split(/[?#]/,1)[0],stored=urls.get(base),hash=url.includes('#')?url.slice(url.indexOf('#')):'';
 if(stored)return stored+hash;
 return lazy&&/^local-asset:a_[a-f0-9]{32}$/.test(base)?placeholder+encodeURIComponent(base+hash):'';
}
export function clearLocalMedia(){generation++;lazy?.dispose();lazy=null;for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();owner='';}
export function forgetLocalMedia(localId,ids){
 if(localId!==owner)return;
 for(const id of ids){const key='local-asset:'+id,url=urls.get(key);if(url){URL.revokeObjectURL(url);urls.delete(key);}}
}
export function registerLocalMedia(localId,asset){if(owner!==localId)clearLocalMedia();owner=localId;const key='local-asset:'+asset.id,prior=urls.get(key);if(prior)URL.revokeObjectURL(prior);urls.set(key,URL.createObjectURL(asset.blob));generation++;return urls.get(key);}
export async function activateLocalMedia(repository,id,{lazy:loadOnDemand=false}={}){
 clearLocalMedia();if(!repository||!id)return;
 owner=id;
 if(loadOnDemand&&globalThis.document){lazy=observeDirectoryMedia(repository,id);return;}
 const own=generation,assets=await repository.listPreviewAssets(id);
 if(own!==generation)return;
 for(const asset of assets)registerLocalMedia(id,asset);
}
function observeDirectoryMedia(repository,id){
 const target='[src^="'+placeholder+'"]', pending=new Map(), events=new AbortController();
 let disposed=false;
 async function load(value){
  if(!value?.startsWith(placeholder))return value;
  const reference=decodeURIComponent(value.slice(placeholder.length)), base=reference.split('#',1)[0];
  if(!/^local-asset:a_[a-f0-9]{32}$/.test(base))return '';
  if(!urls.has(base)){
   if(!pending.has(base))pending.set(base,repository.readAssetBlob(id,base).then(asset=>{
    if(!disposed)registerLocalMedia(id,asset);
   }).finally(()=>pending.delete(base)));
   await pending.get(base);
  }
  return disposed?'':renderedMediaURL(reference);
 }
 async function fill(node){
  const value=node.getAttribute('src');
  try{const loaded=await load(value);if(loaded&&!disposed&&node.getAttribute('src')===value)node.setAttribute('src',loaded);}
  catch{
   if(!disposed&&node.getAttribute('src')===value){
    node.removeAttribute('src');
    if(node.tagName==='IMG')node.alt=(node.alt?node.alt+' · ':'')+'媒体文件无法读取';
   }
  }
 }
 const visible=new IntersectionObserver(items=>{
  for(const {target:element,isIntersecting} of items)if(isIntersecting){visible.unobserve(element);void fill(element);}
 },{rootMargin:'200px'});
 const scan=node=>{
  if(node.nodeType!==1)return;
  if(node.matches(target))visible.observe(node);
  for(const item of node.querySelectorAll(target))visible.observe(item);
 };
 const changes=new MutationObserver(entries=>{
  for(const entry of entries){
   if(entry.type==='attributes')scan(entry.target);
   else for(const node of entry.addedNodes)scan(node);
  }
 });
 changes.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
 scan(document.body);
 document.addEventListener('click',event=>{
  const link=event.target.closest?.('a[href^="'+placeholder+'"]');
  if(!link)return;
  const value=link.getAttribute('href');
  event.preventDefault();
  void load(value).then(url=>{
   if(!url||disposed||link.getAttribute('href')!==value)return;
   link.href=url;link.click();
  }).catch(()=>{link.title='媒体文件无法读取';});
 },{capture:true,signal:events.signal});
 return {dispose(){disposed=true;events.abort();changes.disconnect();visible.disconnect();pending.clear();}};
}
export function localMediaOwner(){return owner;}

export function localMediaCacheKey(){return owner+':'+generation;}
