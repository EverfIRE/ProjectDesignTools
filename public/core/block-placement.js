/** Pure placement for the existing responsive, sequential 12-column page grid. */
export const COMPONENT_DRAG_MIME='application/x-wenshu-component+json';
export const BLOCK_DRAG_MIME='application/x-wenshu-block+json';
export const COMPONENT_TYPES=Object.freeze(['markdown','heading','callout','image','video','pdf','model','diagram','spreadsheet','smartTable','plot','webgl','pageLink','code','divider']);
const types=new Set(COMPONENT_TYPES),spans=new Set(Array.from({length:12},(_,index)=>index+1)),presetSpans=new Set([12,6,4]);
const idPattern=/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const validId=value=>typeof value==='string'&&idPattern.test(value);
const signature=page=>JSON.stringify(page.blocks.map(block=>[block.id,block.span]));

function validPage(page){
 if(!page||!validId(page.id)||page.archived||!Array.isArray(page.blocks)||page.blocks.length>250)return false;
 const ids=new Set();
 return page.blocks.every(block=>block&&validId(block.id)&&!ids.has(block.id)&&ids.add(block.id)&&spans.has(block.span));
}

/** A content-independent token: saving text during a drag must remain safe. */
export function pagePlacementSignature(page){return validPage(page)?signature(page):null;}

export function createBlockDragPayload({blockId,projectId,pageId}={}){
 if(!validId(blockId)||!validId(projectId)||!validId(pageId))throw new Error('无法拖动这个内容块');
 return JSON.stringify({kind:'wenshu-block',version:1,blockId,projectId,pageId});
}

export function parseBlockDragPayload(source,{projectId,pageId,editable=false}={}){
 if(!editable||typeof source!=='string'||source.length>1024||!validId(projectId)||!validId(pageId))return null;
 try{
  const data=JSON.parse(source);
  if(!data||Array.isArray(data)||data.kind!=='wenshu-block'||data.version!==1||!validId(data.blockId)||data.projectId!==projectId||data.pageId!==pageId)return null;
  return {blockId:data.blockId,projectId,pageId};
 }catch{return null;}
}

export function createComponentDragPayload({type,projectId,pageId}={}){
 if(!types.has(type)||!validId(projectId)||!validId(pageId))throw new Error('无法拖动这个组件');
 return JSON.stringify({kind:'wenshu-component',version:1,type,projectId,pageId});
}

export function parseComponentDragPayload(source,{projectId,pageId,editable=false}={}){
 if(!editable||typeof source!=='string'||source.length>1024||!validId(projectId)||!validId(pageId))return null;
 try{
  const data=JSON.parse(source);
  if(!data||Array.isArray(data)||data.kind!=='wenshu-component'||data.version!==1||!types.has(data.type)||data.projectId!==projectId||data.pageId!==pageId)return null;
  return {type:data.type,projectId,pageId};
 }catch{return null;}
}

function rowsFor(page,stacked=false){
 const rows=[];
 for(let index=0;index<page.blocks.length;index++){
  const block=page.blocks[index],width=stacked?12:block.span;
  let row=rows.at(-1);
  if(!row||row.used+width>12){row={start:index,end:index,used:0,entries:[]};rows.push(row);}
  row.entries.push({id:block.id,span:block.span,index});row.used+=width;row.end=index;
 }
 return rows;
}

const presetRow=entries=>entries.every(entry=>presetSpans.has(entry.span));
const canSplitRow=entries=>entries.length<12&&(entries.length<3||!presetRow(entries));
function fillRow(entries){
 // Whole-column allocation remains valid for every row size from one to twelve.
 // Earlier entries receive the remainder, so equal-width legacy rows are unchanged.
 if(!entries.length)return;
 const width=Math.floor(12/entries.length),remainder=12%entries.length;
 entries.forEach((entry,index)=>{entry.span=width+(index<remainder?1:0);});
}
const rowWidth=entries=>entries.reduce((sum,entry)=>sum+entry.span,0);
function preserveRowBoundaries(groups){
 // CSS auto-placement has no persisted row break. If the next row now starts
 // with a smaller block, fill its predecessor so it cannot absorb that block.
 for(let index=1;index<groups.length;index++)if(rowWidth(groups[index-1])+groups[index][0].span<=12)fillRow(groups[index-1]);
}
function widthOperations(page,entries){
 const widths=new Map(entries.map(entry=>[entry.id,entry.span]));
 return page.blocks.filter(block=>widths.has(block.id)&&widths.get(block.id)!==block.span).map(block=>({kind:'block:update',pageId:page.id,id:block.id,patch:{span:widths.get(block.id)},expected:{span:block.span}}));
}
function protectInsertionRows(page,rows,plan){
 if(plan.stacked||!rows.length)return plan;
 const widths=new Map(plan.operations.map(op=>[op.id,op.patch.span]));
 const groups=rows.map(row=>row.entries.map(entry=>({...entry,span:widths.get(entry.id)??entry.span})));
 const inserted={id:null,span:plan.span},row=groups[plan.rowIndex];
 if(plan.position==='before'||plan.position==='after')groups.splice(plan.rowIndex+(plan.position==='after'?1:0),0,[inserted]);
 else row.splice(plan.index-rows[plan.rowIndex].start,0,inserted);
 preserveRowBoundaries(groups);plan.span=inserted.span;plan.operations=widthOperations(page,groups.flat());
 return plan;
}

function rect(value){
 if(!value||![value.left,value.top,value.width,value.height].every(Number.isFinite)||value.width<=0||value.height<0)return null;
 return {left:value.left,top:value.top,width:value.width,height:value.height,right:value.left+value.width,bottom:value.top+value.height};
}

function measuredRows(page,geometry,rows){
 const grid=rect(geometry?.grid);
 if(!grid||!Array.isArray(geometry.blocks)||geometry.blocks.length!==page.blocks.length)return null;
 // Remote changes may reach the model before a deferred canvas rerender. Reject
 // measurements from that old order/width instead of inferring a new target.
 if(geometry.blocks.some((block,index)=>block?.id!==page.blocks[index].id||(block.span!==undefined&&block.span!==page.blocks[index].span)))return null;
 const byId=new Map();
 for(const block of geometry.blocks){
  const bounds=rect(block);
  if(!bounds||byId.has(block.id)||!page.blocks.some(item=>item.id===block.id))return null;
  byId.set(block.id,bounds);
 }
 for(const row of rows){
  const bounds=row.entries.map(item=>byId.get(item.id));
  if(bounds.some(item=>!item))return null;
  row.bounds={left:Math.min(...bounds.map(b=>b.left)),right:Math.max(...bounds.map(b=>b.right)),top:Math.min(...bounds.map(b=>b.top)),bottom:Math.max(...bounds.map(b=>b.bottom))};
  for(const item of row.entries)item.bounds=byId.get(item.id);
 }
 const gap=Number.isFinite(geometry.gap)&&geometry.gap>=0?Math.min(geometry.gap,60):20;
 return {grid,gap};
}

function intentAt(rows,{grid},point,stacked){
 if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<grid.left-8||point.x>grid.right+8||point.y<grid.top-16||point.y>grid.bottom+16)return null;
 if(!rows.length)return {position:'append'};
 const first=rows[0],last=rows.at(-1);
 if(point.y<first.bounds.top)return {position:'before',targetId:first.entries[0].id};
 if(point.y>last.bounds.bottom)return {position:'after',targetId:last.entries.at(-1).id};
 const row=rows.find(item=>point.y>=item.bounds.top&&point.y<=item.bounds.bottom);
 if(!row){
  const next=rows.find(item=>item.bounds.top>point.y);
  return next?{position:'before',targetId:next.entries[0].id}:null;
 }
 const height=Math.max(1,row.bounds.bottom-row.bounds.top);
 if(stacked)return {position:point.y<row.bounds.top+height/2?'before':'after',targetId:row.entries[0].id};
 const edge=Math.min(26,Math.max(8,height*.18));
 if(point.y-row.bounds.top<edge)return {position:'before',targetId:row.entries[0].id};
 if(row.bounds.bottom-point.y<edge)return {position:'after',targetId:row.entries.at(-1).id};
 if(row.used<12&&point.x>row.bounds.right)return {position:'slot',targetId:row.entries.at(-1).id};
 const target=row.entries.find(item=>point.x>=item.bounds.left&&point.x<=item.bounds.right)
  ||row.entries.reduce((nearest,item)=>{
   const distance=Math.min(Math.abs(point.x-item.bounds.left),Math.abs(point.x-item.bounds.right));
   return !nearest||distance<nearest.distance?{item,distance}:nearest;
  },null)?.item;
 return target?{position:point.x<target.bounds.left+target.bounds.width/2?'left':'right',targetId:target.id}:null;
}

function place(page,rows,{position='append',targetId=null}={},stacked=false){
 if(!['append','before','after','left','right','slot'].includes(position))return null;
 if(!rows.length){
  if(targetId)return null;
  return {pageId:page.id,signature:signature(page),span:12,index:0,afterId:null,beforeId:null,position:'append',targetId:null,operations:[],rowIndex:-1,stacked};
 }
 let row=position==='append'?rows.at(-1):rows.find(item=>item.entries.some(entry=>entry.id===targetId));
 if(!row)return null;
 const target=position==='append'?row.entries.at(-1):row.entries.find(item=>item.id===targetId);
 if(!target)return null;
 if(position==='append'){position=stacked?'after':'slot';targetId=target.id;}
 let index,span=12;const widths=new Map();
 const resize=(entry,width)=>{if(entry.span!==width)widths.set(entry.id,width);};
 if(position==='left'||position==='right'){
  if(stacked||!canSplitRow(row.entries)){position=position==='left'?'before':'after';}
  else{
   index=target.index+(position==='right'?1:0);
   const entries=row.entries.map(entry=>({...entry})),inserted={id:null,span:12};
   entries.splice(index-row.start,0,inserted);fillRow(entries);span=inserted.span;
   for(const entry of entries)if(entry.id)resize(row.entries.find(original=>original.id===entry.id),entry.span);
  }
 }
 if(position==='slot'){
  const available=12-row.used;
  if(available>0&&!presetRow(row.entries)){span=Math.min(6,available);index=row.end+1;}
  else if(available>=4){span=available>=6?6:4;index=row.end+1;}
  else if(available>0&&row.entries.length===2){span=4;index=row.end+1;for(const entry of row.entries)resize(entry,4);}
  else position='after';
 }
 if(position==='before'){index=row.start;span=12;}
 if(position==='after'){index=row.end+1;span=12;}
 const operations=[...widths].map(([id,width])=>({kind:'block:update',pageId:page.id,id,patch:{span:width},expected:{span:page.blocks.find(block=>block.id===id).span}}));
 return protectInsertionRows(page,rows,{pageId:page.id,signature:signature(page),span,index,afterId:page.blocks[index-1]?.id??null,beforeId:page.blocks[index]?.id??null,position,targetId,operations,rowIndex:rows.indexOf(row),stacked});
}

function indicatorFor(plan,rows,{grid,gap}){
 if(plan.rowIndex<0)return {kind:'area',left:grid.left,top:grid.top,width:grid.width,height:Math.max(100,grid.height)};
 const row=rows[plan.rowIndex],bounds=row.bounds;
 if(plan.position==='before'||plan.position==='after')return {kind:'line',left:grid.left,top:plan.position==='before'?Math.max(grid.top,bounds.top-gap/2):Math.min(grid.bottom,bounds.bottom+gap/2),width:grid.width,height:4};
 const widths=new Map(plan.operations.map(op=>[op.id,op.patch.span]));
 const column=row.entries.filter(item=>item.index<plan.index).reduce((sum,item)=>sum+(widths.get(item.id)??item.span),0);
 // A span includes its internal gaps, while the next column starts one gap later.
 const columnPitch=(grid.width+gap)/12;
 return {kind:'area',left:grid.left+column*columnPitch,top:bounds.top,width:plan.span*columnPitch-gap,height:Math.max(52,bounds.bottom-bounds.top)};
}

/**
 * With coordinates: planBlockPlacement(page, {grid,blocks,gap,stacked}, {x,y}).
 * For click/keyboard use: planBlockPlacement(page, {position:'append'}), or an
 * explicit {position:'before'|'after'|'left'|'right'|'slot', targetId}.
 * Coordinates and the returned indicator use viewport pixels. Persistent layout
 * uses only order and whole-column spans 1..12; no coordinates enter saved page data.
 */
export function planBlockPlacement(page,target={},point){
 if(!validPage(page))return null;
 const stacked=!!target.stacked,rows=rowsFor(page,stacked);
 if(point!==undefined){
  const measured=measuredRows(page,target,rows);
  if(!measured)return null;
  const intent=intentAt(rows,measured,point,stacked);
  if(!intent)return null;
  const plan=place(page,rows,intent,stacked);
  if(plan)plan.indicator=indicatorFor(plan,rows,measured);
  return plan;
 }
 return place(page,rows,target,stacked);
}

/** Width changes and insertion must be committed together, after flushing drafts. */
export function buildPlacementOperations(page,block,plan){
 if(page?.archived)throw new Error('已归档页面只读，无法放置组件');
 if(!validPage(page)||!plan||plan.pageId!==page.id||plan.signature!==signature(page))throw new Error('页面排布已变化，请重新放置组件');
 if(!block||!validId(block.id)||!types.has(block.type))throw new Error('组件内容无效');
 if(page.blocks.some(item=>item.id===block.id))throw new Error('内容块 ID 已存在');
 if(!spans.has(plan.span)||!Number.isInteger(plan.index)||plan.index<0||plan.index>page.blocks.length||plan.afterId!==(page.blocks[plan.index-1]?.id??null)||plan.beforeId!==(page.blocks[plan.index]?.id??null)||!Array.isArray(plan.operations))throw new Error('页面排布已变化，请重新放置组件');
 const changed=new Set();
 const operations=plan.operations.map(operation=>{
  if(operation.kind!=='block:update'||operation.pageId!==page.id||!page.blocks.some(item=>item.id===operation.id)||changed.has(operation.id)||!spans.has(operation.patch?.span))throw new Error('组件宽度无效，请重新放置');
  changed.add(operation.id);
  return {kind:'block:update',pageId:page.id,id:operation.id,patch:{span:operation.patch.span},expected:{span:page.blocks.find(item=>item.id===operation.id).span}};
 });
 // Check the complete original layout at the atomic boundary, before any width
 // update can affect an unrelated row after a concurrent reorder or removal.
 operations.unshift({kind:'block:add',pageId:page.id,block:{...block,span:plan.span},expectedLayout:page.blocks.map(({id,span})=>({id,span})),...(plan.afterId?{afterId:plan.afterId}:{})});
 // block:add appends when its anchor is absent. Prepending therefore needs a move
 // in the same atomic batch; it must not briefly save an intermediate order.
 if(!plan.afterId&&plan.beforeId)operations.push({kind:'block:move',pageId:page.id,id:block.id,beforeId:plan.beforeId});
 return operations;
}

function unchangedMove(page,blockId,intent,stacked){
 const index=page.blocks.findIndex(block=>block.id===blockId);
 return {kind:'move',pageId:page.id,blockId,signature:signature(page),resultSignature:signature(page),span:page.blocks[index].span,index,afterId:page.blocks[index-1]?.id??null,beforeId:page.blocks[index+1]?.id??null,position:intent.position||'append',targetId:intent.targetId??null,intent,stacked,operations:[],noOp:true};
}

function placeMove(page,blockId,intent={},stacked=false){
 let {position='append',targetId=null}=intent;
 if(!['append','before','after','left','right','slot'].includes(position))return null;
 const requested={position,targetId};
 if(targetId===blockId)return unchangedMove(page,blockId,requested,stacked);
 if(position==='append'){
  targetId=page.blocks.at(-1).id;
  if(targetId===blockId)return unchangedMove(page,blockId,requested,stacked);
  position=stacked?'after':'slot';
 }
 if(stacked&&(position==='left'||position==='right'||position==='slot'))position=position==='left'?'before':'after';
 if(stacked){
  const order=page.blocks.filter(block=>block.id!==blockId).map(block=>block.id),index=order.indexOf(targetId);
  if(index<0)return null;
  order.splice(index+(position==='after'?1:0),0,blockId);
  if(order.every((id,index)=>id===page.blocks[index].id))return unchangedMove(page,blockId,requested,stacked);
 }
 const rows=rowsFor(page),groups=rows.map(row=>row.entries.map(entry=>({...entry})));
 const source=groups.find(row=>row.some(entry=>entry.id===blockId)),destination=groups.find(row=>row.some(entry=>entry.id===targetId));
 if(!source||!destination)return null;
 const originalSource=source.map(entry=>entry.id),[moved]=source.splice(source.findIndex(entry=>entry.id===blockId),1);
 let column=0;
 if(!stacked&&(position==='left'||position==='right')&&!canSplitRow(destination))position=position==='left'?'before':'after';
 if(position==='slot'){
  const available=12-rowWidth(destination);
  if(available>0&&(!presetRow(destination)||!presetSpans.has(moved.span)))moved.span=Math.min(moved.span,available);
  else if(available>=4)moved.span=available>=6?6:4;
  else if(available>0&&destination.length===2){for(const entry of destination)entry.span=4;moved.span=4;}
  else position='after';
 }
 if(position==='left'||position==='right'||position==='slot'){
  const index=position==='slot'?destination.length:destination.findIndex(entry=>entry.id===targetId)+(position==='right'?1:0);
  destination.splice(index,0,moved);
  // Returning to the same slot must not turn a mixed/partial row into equal
  // columns, rewrite timestamps, or create an unnecessary persistence request.
  if(source===destination&&JSON.stringify(destination.map(entry=>entry.id))===JSON.stringify(originalSource))return unchangedMove(page,blockId,requested,stacked);
  if(position!=='slot')fillRow(destination);
  column=rowWidth(destination.slice(0,index));
 }else{
  moved.span=12;
  const rowIndex=groups.indexOf(destination);
  if(stacked){
   const index=destination.findIndex(entry=>entry.id===targetId)+(position==='after'?1:0);
   const before=destination.slice(0,index),after=destination.slice(index);fillRow(before);fillRow(after);
   groups.splice(rowIndex,1,...[before,[moved],after].filter(row=>row.length));
  }else groups.splice(rowIndex+(position==='after'?1:0),0,[moved]);
 }
 if(groups.includes(source)&&source.length&&(source!==destination||position==='before'||position==='after'))fillRow(source);
 const occupied=groups.filter(row=>row.length);preserveRowBoundaries(occupied);
 const movedRow=occupied.find(row=>row.includes(moved));column=rowWidth(movedRow.slice(0,movedRow.indexOf(moved)));
 const entries=occupied.flat(),index=entries.findIndex(entry=>entry.id===blockId),resultSignature=JSON.stringify(entries.map(entry=>[entry.id,entry.span]));
 if(resultSignature===signature(page))return unchangedMove(page,blockId,requested,stacked);
 return {kind:'move',pageId:page.id,blockId,signature:signature(page),resultSignature,span:moved.span,index,afterId:entries[index-1]?.id??null,beforeId:entries[index+1]?.id??null,position,targetId,intent:requested,stacked,column,operations:widthOperations(page,entries),noOp:false};
}

/** Existing blocks share insertion hit regions, but preserve their original rows. */
export function planBlockMove(page,blockId,target={},point){
 if(!validPage(page)||!page.blocks.some(block=>block.id===blockId))return null;
 const stacked=!!target.stacked;
 if(point===undefined)return placeMove(page,blockId,target,stacked);
 const rows=rowsFor(page,stacked),measured=measuredRows(page,target,rows);
 if(!measured)return null;
 const intent=intentAt(rows,measured,point,stacked);if(!intent)return null;
 const sourceRow=rows.find(row=>row.entries.some(entry=>entry.id===blockId)),source=sourceRow.entries.find(entry=>entry.id===blockId).bounds;
 if(point.x>=source.left&&point.x<=source.right&&point.y>=sourceRow.bounds.top&&point.y<=sourceRow.bounds.bottom)return unchangedMove(page,blockId,{position:'left',targetId:blockId},stacked);
 // Edge regions address a whole row. If that row's first/last block is the
 // source, retain the other block under the pointer as the actual target.
 if(intent.targetId===blockId){
  const row=rows.find(row=>row.entries.some(entry=>entry.id===blockId));
  const other=row.entries.filter(entry=>entry.id!==blockId);
  const hit=other.find(entry=>point.x>=entry.bounds.left&&point.x<=entry.bounds.right)||other[0];
  if(hit)intent.targetId=hit.id;
 }
 const plan=placeMove(page,blockId,intent,stacked);if(!plan||plan.noOp)return plan;
 const row=rows.find(row=>row.entries.some(entry=>entry.id===plan.targetId)),{grid,gap}=measured;
 if(plan.position==='before'||plan.position==='after')plan.indicator={kind:'line',left:grid.left,top:plan.position==='before'?Math.max(grid.top,row.bounds.top-gap/2):Math.min(grid.bottom,row.bounds.bottom+gap/2),width:grid.width,height:4};
 else plan.indicator={kind:'area',left:grid.left+plan.column*(grid.width+gap)/12,top:row.bounds.top,width:plan.span*(grid.width+gap)/12-gap,height:Math.max(52,row.bounds.bottom-row.bounds.top)};
 return plan;
}

/** Flush drafts first, then build against the live page and commit this batch once. */
export function buildBlockMoveOperations(page,blockId,plan){
 if(page?.archived)throw new Error('已归档页面只读，无法移动内容块');
 if(!validPage(page)||!plan||plan.kind!=='move'||plan.blockId!==blockId||plan.pageId!==page.id||plan.signature!==signature(page))throw new Error('页面排布已变化，请重新拖动');
 const verified=planBlockMove(page,blockId,{...plan.intent,stacked:plan.stacked});
 if(!verified||verified.resultSignature!==plan.resultSignature||verified.noOp!==plan.noOp)throw new Error('页面排布已变化，请重新拖动');
 if(verified.noOp)return [];
 // Move precedes width updates: the engine checks this full layout at the
 // atomic boundary, including unrelated concurrent reorders and removals.
 return [{kind:'block:move',pageId:page.id,id:blockId,beforeId:verified.beforeId,expectedLayout:page.blocks.map(({id,span})=>({id,span}))},...verified.operations];
}
