import {randomBytes} from 'node:crypto';
import {conflict,expired,expiresAt} from './recycle.js';
import {enqueue} from './queue.js';
import {normalizeWpsAccess} from './wps-policy.js';
import {validateProject} from '../public/core/operations.js';
import {projectMediaIds} from '../public/core/embedded-media.js';

export function createRecycleAdmin({storage,media,rooms,commits,now,publishCommitted,revokeProjectAccess}){
  const {projectTrash,recycle}=storage;
  let pending=Promise.resolve();
  function exclusive(fn){
    const result=pending.then(fn);
    pending=result.catch(()=>{});
    return result;
  }

  function list(params){
    const q=(params.get('q')||'').trim().toLowerCase();
    const offset=Number(params.get('offset'))||0,limit=100;
    const rows=[];
    const time=now();
    for(const map of [projectTrash,recycle.entries])for(const entry of map.values()){
      if(expired(entry,time))continue;
      const {trashId,projectId,name,deletedAt,size}=entry;
      const kind=entry.kind??'project';
      const projectName=rooms.get(projectId)?.record.project.name??entry.projectName??name;
      const type=kind==='project'?'项目':kind==='asset'?'附件':entry.type;
      if(q&&![projectId,name,projectName,type].some(text=>text.toLowerCase().includes(q)))continue;
      rows.push({trashId,projectId,projectName,name,kind,type,size,deletedAt,expiresAt:expiresAt(entry),
        unavailable:kind!=='project'&&!rooms.has(projectId)});
    }
    rows.sort((a,b)=>b.deletedAt.localeCompare(a.deletedAt)||a.trashId.localeCompare(b.trashId));
    return {total:rows.length,items:rows.slice(offset,offset+limit)};
  }

  async function restoreContent(room,entry){
    const previous=room.record,id=entry.projectId;
    const {items,rules,appId}=await recycle.content(entry);
    const candidate={...previous.project};
    for(const key of ['pages','documents','resources']){
      if(items[key])candidate[key]=[...(candidate[key]??[]),...items[key]];
    }
    let project,policy;
    try{
      project=validateProject(candidate,{compact:true});
      if(rules){
        if(!previous.wpsAccess||previous.wpsAccess.appId!==appId)throw Error();
        policy=normalizeWpsAccess({...previous.wpsAccess,pages:[...(previous.wpsAccess.pages??[]),...rules]});
      }
    }catch{throw conflict('无法合并，请核对同编号内容、上级页面、引用资料、容量或原页面权限。');}
    const clientId='server_restore',requestId=randomBytes(16).toString('hex');
    const next=commits.prepare(room,project,{now:Date.now(),clientId,requestId});
    next.recycleIds=previous.recycleIds.filter(key=>key!==entry.trashId);
    if(policy){next.wpsAccess=policy;next.accessRevision++;}
    const existing=projectMediaIds(previous.project);
    const ids=new Set([...projectMediaIds(project)].filter(key=>!existing.has(key)));
    const attachments=[];
    if(ids.size){
      for(const asset of await media.list(id,{ids}))ids.delete(asset.id);
      for(const asset of recycle.entries.values()){
        if(asset.projectId===id&&asset.kind==='asset'&&ids.has(asset.assetId)&&!expired(asset,now())){
          attachments.push(asset);ids.delete(asset.assetId);
        }
      }
      if(ids.size)throw conflict('引用的附件已缺失，请先核对原项目文件。');
    }
    const save=()=>commits.save(room,previous,next,{backup:true});
    if(attachments.length)await media.restoreAssets(id,attachments,save);
    else await save();
    recycle.entries.delete(entry.trashId);
    if(policy)await revokeProjectAccess(id,room);
    else publishCommitted(room,previous,requestId,clientId);
    await recycle.discard(entry.trashId).catch(()=>{});
  }
  function restore(trashId){
    return exclusive(async()=>{
      const entry=projectTrash.get(trashId)??recycle.entries.get(trashId);
      if(!entry||expired(entry,now()))throw conflict('回收记录已过期或已恢复，请刷新。');
      const id=entry.projectId;
      if(projectTrash.has(trashId)){
        const record=await storage.restoreProject(entry);
        rooms.set(id,{record,clients:new Map(),queue:Promise.resolve(),queued:0,storageError:false});
      }else{
        const room=rooms.get(id);
        if(!room)throw conflict('请先恢复原项目。');
        await enqueue(room,async()=>{
          if(rooms.get(id)!==room||room.storageError||room.deletion)throw conflict('原项目不可用，请先核对项目状态。');
          if(entry.kind==='asset')await media.restoreAssets(id,[entry]);
          else await restoreContent(room,entry);
        },()=>conflict('项目正在写入，请稍后再试。'));
      }
      return {ok:true,projectId:id};
    });
  }
  function sweep(){
    return exclusive(storage.sweepRecycle).catch(()=>console.error('服务器回收站自动清理未完成，请检查数据目录，稍后将自动重试。'));
  }
  return {list,restore,sweep,drain:()=>pending};
}
