import {PAGE_ICON_LIMITS,validatePageIcon,pageIconImage,pageIconText,fitPageIconSize} from './core/page-icon.js';
import {esc} from './wiki-ui.js';

export function renderPageIcon(value){const image=pageIconImage(value);return image?`<img class="page-icon-image" src="${image}" alt="" draggable="false" decoding="async">`:esc(pageIconText(value));}
export {pageIconText};
export function renderPageIconInput(value,{name='icon',pageField=false}={}){
  const image=pageIconImage(value),text=image?'':typeof value==='string'?value:'';
  return `<label class="field page-icon-control" data-page-icon-control><span>图标</span><span class="page-icon-input-row"><span class="page-icon-input-preview" data-page-icon-preview aria-hidden="true">${renderPageIcon(value)}</span><input ${pageField?'data-page-field="icon" ':''}data-page-icon-input${image?' data-icon-image="true"':''} name="${esc(name)}" aria-label="页面图标" value="${esc(text)}" maxlength="16" placeholder="文字或粘贴图片"><button class="button quiet page-icon-clear" type="button" data-clear-page-icon aria-label="清除页面图标">清除</button></span><small>可粘贴文字、emoji 或图片；图片自动缩小至 128px。</small><small data-page-icon-status role="status" aria-live="polite"></small></label>`;
}

const controls=new WeakMap();
function controlState(input){
  let state=controls.get(input);if(state)return state;
  const root=input.closest('[data-page-icon-control]');
  state={root,preview:root?.querySelector('[data-page-icon-preview]'),status:root?.querySelector('[data-page-icon-status]'),image:input.dataset.iconImage==='true'?root?.querySelector('[data-page-icon-preview]')?.querySelector('img')?.getAttribute('src')||'':'',generation:0,pending:false};
  controls.set(input,state);return state;
}
export function readPageIconInput(input,{requireReady=false}={}){
  const state=controlState(input);if(requireReady&&state.pending)throw new Error('图片正在处理，请稍候再保存');
  return state.image||input.value;
}
function sourceSize(bytes){
  const be=(offset)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(offset);
  const le=(offset)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint16(offset,true);
  const tag=(offset,length)=>String.fromCharCode(...bytes.subarray(offset,offset+length));
  if(bytes.length>=24&&tag(0,8)==='\x89PNG\r\n\x1a\n'&&tag(12,4)==='IHDR')return [be(16),be(20),'image/png'];
  if(bytes.length>=10&&['GIF87a','GIF89a'].includes(tag(0,6)))return [le(6),le(8),'image/gif'];
  if(bytes.length>=30&&tag(0,4)==='RIFF'&&tag(8,4)==='WEBP'){
    const type=tag(12,4);
    if(type==='VP8X')return [1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16),1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16),'image/webp'];
    if(type==='VP8 '&&tag(23,3)==='\x9d\x01\x2a')return [le(26)&0x3fff,le(28)&0x3fff,'image/webp'];
    if(type==='VP8L'&&bytes[20]===0x2f)return [1+bytes[21]+((bytes[22]&0x3f)<<8),1+(bytes[22]>>6)+(bytes[23]<<2)+((bytes[24]&0x0f)<<10),'image/webp'];
  }
  if(bytes.length>4&&bytes[0]===0xff&&bytes[1]===0xd8){
    let offset=2;
    while(offset+4<=bytes.length){
      if(bytes[offset++]!==0xff)break;while(bytes[offset]===0xff)offset++;
      const marker=bytes[offset++];if(marker===0xd9||marker===0xda)break;if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      const length=(bytes[offset]<<8)+bytes[offset+1];if(length<2||offset+length>bytes.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&length>=8)return [(bytes[offset+5]<<8)+bytes[offset+6],(bytes[offset+3]<<8)+bytes[offset+4],'image/jpeg'];
      offset+=length;
    }
  }
  throw new Error('图片格式无效，请粘贴 PNG、JPEG、GIF 或 WebP 图片');
}
async function decodeImage(blob){
  if(typeof createImageBitmap==='function')return createImageBitmap(blob);
  const url=URL.createObjectURL(blob),image=new Image();
  try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('图片无法解码'));image.src=url;});return image;}finally{URL.revokeObjectURL(url);}
}
function createCanvas(width,height){const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;return canvas;}
export async function normalizePageIconImage(blob,options={}){
  if(!blob||!Number.isFinite(blob.size)||blob.size<1||blob.size>PAGE_ICON_LIMITS.sourceBytes)throw new Error('图片不能为空或超过 10 MiB');
  if(blob.type&&!['image/png','image/jpeg','image/gif','image/webp'].includes(blob.type.toLowerCase()))throw new Error('图片格式不支持，请粘贴 PNG、JPEG、GIF 或 WebP 图片');
  let image;
  try{
    const bytes=new Uint8Array(await blob.arrayBuffer()),[width,height,type]=sourceSize(bytes);fitPageIconSize(width,height);
    image=await (options.decodeImage||decodeImage)(blob.type?blob:new Blob([bytes],{type}));
    const originalWidth=image.naturalWidth||image.width,originalHeight=image.naturalHeight||image.height;
    let size=fitPageIconSize(originalWidth,originalHeight);
    for(;;){
      const canvas=(options.createCanvas||createCanvas)(size.width,size.height),context=canvas.getContext('2d',{alpha:true});
      if(!context)throw new Error('图片处理不可用，请重试');
      context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.clearRect(0,0,size.width,size.height);context.drawImage(image,0,0,size.width,size.height);
      const result=canvas.toDataURL('image/png');
      const encoded=result.slice('data:image/png;base64,'.length),bytes=encoded.length/4*3-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);
      if(bytes<=PAGE_ICON_LIMITS.maxBytes)return validatePageIcon(result);
      const side=Math.floor(Math.max(size.width,size.height)*0.75);if(side<1)throw new Error('图片无法压缩到图标大小');
      size=fitPageIconSize(originalWidth,originalHeight,side);
    }
  }catch(error){throw new Error(error?.message?.includes('图片')?error.message:'图片处理失败，请重新复制图片后重试');}
  finally{image?.close?.();}
}
function clipboardImage(data){
  for(const item of Array.from(data?.items||[]))if(item.kind==='file'){const file=item.getAsFile();if(file)return file;}
  return Array.from(data?.files||[])[0]||null;
}
function dataImage(text){
  const match=/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(text);
  if(!match||text.length>4*Math.ceil(PAGE_ICON_LIMITS.sourceBytes/3)+64)throw new Error('图片格式无效，请复制图片本身，或使用 PNG、JPEG、GIF、WebP 数据');
  let bytes;try{const decoded=atob(match[2]);bytes=Uint8Array.from(decoded,char=>char.charCodeAt(0));}catch{throw new Error('图片数据无效，请重新复制图片');}
  return new Blob([bytes],{type:match[1]});
}

/** Bind only icon fields. Native text edits cancel previous asynchronous image pastes. */
export function bindPageIconInput(input,{captureContext=()=>()=>true,onChange=()=>{},normalize=normalizePageIconImage}={}){
  const state=controlState(input);if(state.bound)return;state.bound=true;
  const status=text=>{if(state.status)state.status.textContent=text;};
  const pending=value=>{state.pending=value;if(value){input.dataset.iconPending='true';state.root?.setAttribute('aria-busy','true');}else{delete input.dataset.iconPending;state.root?.removeAttribute('aria-busy');}};
  const preview=()=>{if(state.preview)state.preview.innerHTML=renderPageIcon(readPageIconInput(input));};
  const write=value=>{state.image=pageIconImage(value);input.value=state.image?'':value;if(state.image)input.dataset.iconImage='true';else delete input.dataset.iconImage;preview();};
  const available=()=>input.isConnected&&!input.disabled&&!input.readOnly;
  input.addEventListener('input',()=>{state.generation++;state.image='';delete input.dataset.iconImage;pending(false);status('');preview();});
  state.root?.querySelector('[data-clear-page-icon]')?.addEventListener('click',()=>{if(!available()||!captureContext()())return;state.generation++;pending(false);status('');write('');onChange('');});
  input.addEventListener('paste',event=>{
    if(!available())return;
    const data=event.clipboardData;if(!data)return;
    let file=clipboardImage(data),text=data.getData('text/plain');if(!file&&!text)return;
    event.preventDefault();const generation=++state.generation,isContextCurrent=captureContext(),before=readPageIconInput(input);
    const current=()=>available()&&generation===state.generation&&isContextCurrent()&&readPageIconInput(input)===before;
    pending(false);status('');
    try{
      if(!file&&/^data:/i.test(text))file=dataImage(text);
      if(!file){validatePageIcon(text);if(current()){write(text);onChange(text);}return;}
      pending(true);status('正在处理图片…');
      Promise.resolve(normalize(file)).then(value=>{validatePageIcon(value);if(current()){write(value);status('');onChange(value);}},error=>{if(current())status(error.message||'图片处理失败，请重试');}).catch(error=>{if(current())status(error.message||'图片处理失败，请重试');}).finally(()=>{if(generation===state.generation){pending(false);if(!isContextCurrent())status('');}});
    }catch(error){if(generation===state.generation)pending(false);if(current())status(error.message);}
  });
}
