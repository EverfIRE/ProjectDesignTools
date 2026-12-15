// Presence is ephemeral. Resolve the source against this room and copy only
// location metadata. In particular, never echo drafts, formulas or field values.
const detailSurfaces=new Set(['resource','library','spreadsheet','smartTable','detail']);
const indexes=new WeakMap();
function has(items,id){
  if(!items||typeof id!=='string')return false;
  let set=indexes.get(items);
  if(!set){set=new Set(items.map(item=>item.id));indexes.set(items,set);}
  return set.has(id);
}
function resolve(project,key){
  if(typeof key!=='string'||key.length>220)return;
  const parts=key.split(':'), media=parts[0]==='media';
  if(media){
    if(parts.length!==5||!/^\d{1,6}$/.test(parts.pop()))return;
    parts.shift();
  }
  const [kind,id,blockId]=parts;
  if(!media&&parts.length===2){
    if(kind==='resource')return project.resources?.find(r=>r.id===id);
    if(kind==='doc')return project.documents.find(d=>d.id===id);
  }
  if(parts.length!==3)return;
  const block=kind==='page'?project.pages?.find(p=>p.id===id&&!p.archived)?.blocks.find(b=>b.id===blockId)
    :kind==='home'?project.home?.modules.find(m=>m.id===id)?.block:null;
  if(block&&!block.unconfigured&&block.id===blockId&&!block.resourceId)return block;
}
export function resourcePresence(message,project,role){
  const {surface,sourceKey}=message;
  if(!detailSurfaces.has(surface))return null;
  const target=resolve(project,sourceKey);
  if(!target||(['spreadsheet','smartTable'].includes(surface)&&target.type!==surface))
    return {surface:surface==='library'?'library':'workspace'};
  const extra={surface,sourceKey};
  if(sourceKey.startsWith('resource:'))extra.resourceId=target.id;
  if(surface==='spreadsheet'){
    const {sheetId,row,col,endRow=row,endCol=col}=message;
    const sheet=target.workbook?.sheets?.find(s=>s.id===sheetId);
    if(!sheet)return extra;
    extra.sheetId=sheetId;
    if(![row,col,endRow,endCol].every(n=>Number.isInteger(n)&&n>=0)||
        endRow<row||endCol<col||endRow>=sheet.rowCount||endCol>=sheet.columnCount)return extra;
    Object.assign(extra,{row,col,endRow,endCol});
  }else if(surface==='smartTable'){
    const table=target.smartTable?.tables?.find(t=>t.id===message.tableId);
    if(!table)return extra;
    extra.tableId=table.id;
    for(const [id,collection] of [['viewId','views'],['recordId','records'],['fieldId','fields']]){
      if(has(table[collection],message[id]))extra[id]=message[id];
    }
    if(message.recordId&&!extra.recordId||message.fieldId&&!extra.fieldId)return extra;
  }else if(surface==='detail'){
    if(typeof message.control==='string'&&/^[a-zA-Z0-9_.:-]{1,120}$/.test(message.control))extra.control=message.control;
  }else return extra;
  extra.editing=role==='editor'&&message.editing===true;
  return extra;
}
