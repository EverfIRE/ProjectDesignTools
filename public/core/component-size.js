/** Dimensions for page blocks and home modules share the same responsive grid. */
export const COMPONENT_COLUMNS=12;
export const COMPONENT_MIN_HEIGHT=32;
export const COMPONENT_MAX_HEIGHT=2400;
export const COMPONENT_RESIZE_HANDLES=Object.freeze(['n','ne','e','se','s','sw','w','nw']);
const handles=new Set(COMPONENT_RESIZE_HANDLES);
const validId=value=>typeof value==='string'&&/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value);
const validSpan=value=>Number.isInteger(value)&&value>=1&&value<=COMPONENT_COLUMNS;
const validHeight=value=>value==null||(Number.isInteger(value)&&value>=COMPONENT_MIN_HEIGHT&&value<=COMPONENT_MAX_HEIGHT);
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
export const captureResizeContext=value=>value&&typeof value==='object'?{...value}:value;
function sameContext(a,b){
 if(a===b)return true;
 return !!a&&!!b&&typeof a==='object'&&typeof b==='object'&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(key=>a[key]===b[key]);
}

/** Safe display defaults; validation of persisted data remains in the model. */
export function normalizeComponentSize(item){
 return {span:validSpan(item?.span)?item.span:COMPONENT_COLUMNS,height:validHeight(item?.height)?item.height??null:null};
}

function layoutOf(items){
 if(!Array.isArray(items)||items.length>250)return null;
 const seen=new Set(),result=[];
 for(const item of items){
  if(!item||!validId(item.id)||seen.has(item.id)||!validSpan(item.span)||!validHeight(item.height))return null;
  seen.add(item.id);result.push({id:item.id,span:item.span,height:item.height??null});
 }
 return result;
}

/** Content, document references and revisions deliberately do not enter this guard. */
export function componentSizeSignature(items){
 const layout=layoutOf(items);
 return layout?JSON.stringify(layout.map(({id,span,height})=>[id,span,height])):null;
}

/** Pointer deltas stay relative to the initial geometry, even after a row reflows. */
export function resizeComponentSize(size,{handle,dx=0,dy=0,columnWidth,measuredHeight}={}){
 if(!handles.has(handle)||![dx,dy].every(Number.isFinite))throw new Error('无效的组件尺寸调整');
 const initial=normalizeComponentSize(size),next={...initial};
 if(/[ew]/.test(handle)){
  if(!Number.isFinite(columnWidth)||columnWidth<=0)throw new Error('无法测量组件宽度');
  const direction=handle.includes('w')?-1:1;
  next.span=clamp(Math.round(initial.span+direction*dx/columnWidth),1,COMPONENT_COLUMNS);
 }
 if(/[ns]/.test(handle)&&dy!==0){
  const height=initial.height??measuredHeight;
  if(!Number.isFinite(height)||height<0)throw new Error('无法测量组件高度');
  const direction=handle.includes('n')?-1:1;
  next.height=clamp(Math.round(height+direction*dy),COMPONENT_MIN_HEIGHT,COMPONENT_MAX_HEIGHT);
 }
 return next;
}

function checkedPatch(patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(key=>key!=='span'&&key!=='height')||!Object.keys(patch).length)return null;
 if(own(patch,'span')&&!validSpan(patch.span))return null;
 if(own(patch,'height')&&(patch.height===undefined||!validHeight(patch.height)))return null;
 return {...(own(patch,'span')?{span:patch.span}:{}),...(own(patch,'height')?{height:patch.height}: {})};
}

export function createResizeRequest(items,id,patch,origin){
 const expectedLayout=layoutOf(items),valid=checkedPatch(patch),item=expectedLayout?.find(item=>item.id===id);
 if(!item||!valid)throw new Error('无法调整这个组件的尺寸');
 const changed={},expected={};
 for(const key of Object.keys(valid))if(valid[key]!==item[key]){changed[key]=valid[key];expected[key]=item[key];}
 if(!Object.keys(changed).length)return null;
 return {id,patch:changed,expected,expectedLayout,signature:componentSizeSignature(items),origin:captureResizeContext(origin)};
}

export function assertComponentSizeContext(request,items,context,editable=true){
 if(request?.signal?.aborted)throw new Error('尺寸调整已取消，未保存');
 if(!editable)throw new Error('当前没有调整组件的权限，尺寸未保存');
 if(!sameContext(request?.origin,context))throw new Error('工作空间或当前页面已改变，尺寸未保存');
 const signature=componentSizeSignature(items),layout=layoutOf(request?.expectedLayout);
 if(!signature||signature!==request?.signature||!layout||componentSizeSignature(layout)!==signature)throw new Error('组件顺序或尺寸已变化，请重新调整');
 const item=items.find(item=>item.id===request.id);
 if(!item)throw new Error('组件已移除，尺寸未保存');
 return item;
}

export function assertResizeRequest(request,items,context,editable=true){
 const item=assertComponentSizeContext(request,items,context,editable),patch=checkedPatch(request?.patch),initial=normalizeComponentSize(item);
 if(!item||!patch||!request.expected||Object.keys(request.expected).length!==Object.keys(patch).length||Object.keys(patch).some(key=>!own(request.expected,key)||request.expected[key]!==initial[key]||patch[key]===initial[key]))throw new Error('组件尺寸调整信息无效');
 return item;
}

/** Root adapters must validate again after pending text/draft writes settle. */
export async function prepareComponentResize(request,{getItems,getContext,isEditable,flushDrafts,flushWrites,isBusy=()=>false}={}){
 const validate=()=>{
  if(isBusy())throw new Error('正在处理其他布局操作，请稍后调整');
  return assertResizeRequest(request,getItems(),getContext(),isEditable());
 };
 validate();await flushDrafts?.();await flushWrites?.();return validate();
}
