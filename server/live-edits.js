import {checkPageChanges,savePageVersions} from './page-permissions.js';
import {applyLiveEdit,LIMITS,validateProject} from '../public/core/operations.js';
import {rebaseShared,captureBoardEdit} from '../public/collaboration.js';
import {liveChanges} from './collaboration-updates.js';
import {enqueue} from './queue.js';

// Canonical board elements are immutable between revisions. Reuse encoded
// strokes so each additional gesture doesn't re-encode every historic point.
// JSON keys and scalar values still go through the normal escaping rules.
const encodedStrokes=new WeakMap();
function serializeElement(item){
  if(item.kind!=='stroke')return JSON.stringify(item);
  let encoded=encodedStrokes.get(item);
  if(!encoded){encoded=JSON.stringify(item);encodedStrokes.set(item,encoded);}
  return encoded;
}
function replaceField(object,key,json){
  const fields=[];
  for(const name of Object.keys(object)){
    const value=name===key?json:JSON.stringify(object[name]);
    if(value!==undefined)fields.push(JSON.stringify(name)+':'+value);
  }
  return '{'+fields.join(',')+'}';
}
function serializeProject(project){
  if(!project.resources?.some(r=>r.board?.elements.length>=128))return JSON.stringify(project);
  const resources=project.resources.map(resource=>{
    if(!resource.board)return JSON.stringify(resource);
    const elements='['+resource.board.elements.map(serializeElement).join(',')+']';
    return replaceField(resource,'board',replaceField(resource.board,'elements',elements));
  });
  return replaceField(project,'resources','['+resources.join(',')+']');
}

// The opt-in protocol is restricted to a single ordinary text field or a
// board gesture. Bulk writes and all API preconditions stay on the normal path.
export function liveEditSize(project,message){
  const {ops,liveEdit,contactReminders}=message;
  if(!liveEdit||contactReminders!==undefined||!Array.isArray(ops)||ops.length!==1)return 0;
  const op=ops[0];
  if(op?.kind==='resource:board-edit'){
    if(!Array.isArray(op.remove)||!Array.isArray(op.upsert)||op.upsert.some(el=>!el||el.kind==='media')||
      op.expectedRevision!==message.baseRevision)return 0;
  }else{
    const field=Object.keys(op?.patch??{})[0];
    if(!field||!op.expected||Object.keys(op.expected).length!==1||Object.keys(op.patch).length!==1||
       typeof op.expected[field]!=='string'||typeof op.patch[field]!=='string'||
       Object.keys(op).some(key=>!['kind','pageId','id','patch','expected'].includes(key)))return 0;
    if(op.kind==='block:update'&&field==='content'){
      const block=project.pages.find(p=>p.id===op.pageId)?.blocks.find(b=>b.id===op.id);
      if(!block||block.resourceId||!['markdown','heading','callout','code'].includes(block.type))return 0;
    }else if(op.kind!=='page:update'||!['title','summary'].includes(field))return 0;
  }
  const bytes=Buffer.byteLength(JSON.stringify(message.textEdit??message.boardMove??ops));
  return bytes<=64*1024?bytes:0;
}

// Resolve the base on the server. Do not merge an arbitrary user-supplied
// string or element into a value it was never based on.
function transform(base,current,op,positions){
  const board=op.kind==='resource:board-edit';
  if(!base||base.revision===current.revision)return op;
  if(!board){
    const page=base.pages.find(p=>p.id===op.pageId&&!p.archived);
    const target=op.kind==='block:update'?page?.blocks.find(b=>b.id===op.id):page;
    const key=Object.keys(op.expected)[0];
    if(!target||target[key]!==op.expected[key])return op;
  }
  try{
    const item={ops:[op],context:board?{sharedBoard:true}:{sharedText:true}};
    if(board){
      const before=base.resources?.find(r=>r.id===op.resourceId)?.board;
      const after=current.resources?.find(r=>r.id===op.resourceId)?.board;
      if(before&&after&&op.remove.length===1&&!op.upsert.length&&!Object.hasOwn(op,'order')){
        const id=op.remove[0],old=before.elements.find(el=>el.id===id),now=after.elements.find(el=>el.id===id);
        if(old&&(old===now||!now))return {...op,remove:now?op.remove:[],expectedRevision:current.revision};
      }
      if(before&&after&&!op.remove.length&&!Object.hasOwn(op,'order')&&op.upsert.length===1){
        const id=op.upsert[0].id;
        const at=positions?.get(id);
        // Positions are retained only across replace/append edits. A base
        // from a previous commit can have different IDs at the same indices.
        const original=positions&&before===positions.base?before.elements[at]:before.elements.find(el=>el.id===id);
        if(original===(positions?after.elements[at]:after.elements.find(el=>el.id===id)))
          return {...op,expectedRevision:current.revision};
      }
      item.boardBefore=captureBoardEdit(base,op);
    }
    return rebaseShared(current,item).ops[0];
  }catch(error){
    throw Object.assign(error,{code:'CONFLICT'});
  }
}

export function createLiveEdits({activity,authenticate,commits,RequestError,historyLimit,notificationTime,publish,reply,fail}){
  const rateLimited=()=>new RequestError(429,'RATE_LIMITED','待保存的修改较多，请稍后再试');
  async function commit(room,requests){
    if(room.storageError)throw new RequestError(503,'STORAGE_ERROR','项目存储出现错误，已暂停写入。请检查磁盘并重启服务');
    const tick=performance.now();
    const previous=room.record;
    let record=previous;
    const accepted=[],repeated=[],errors=[];
    const indexes=new Map();
    // Invalidate on any out-of-band (e.g. automation) commit.
    const recent=room.indexedHistory===previous.appliedOperations?room.liveIds:
      new Set(previous.appliedOperations.map(op=>op.clientId+':'+op.opId));
    const now=Date.now(),stamp=new Date(now).toISOString(),effectTime=notificationTime();
    for(const request of requests){
      const {socket,message}=request,{clientId,nickname}=socket.session;
      const {opId,baseRevision,ops}=message;
      try{
        authenticate(room,socket);
        if(recent.has(clientId+':'+opId)){repeated.push(request);continue;}
        if(!Number.isSafeInteger(baseRevision)||baseRevision<0||baseRevision>previous.project.revision)
          throw new RequestError(400,'INVALID_REVISION','项目版本无效，请重新连接');
        if(baseRevision<previous.dedupeFloorRevision)throw new RequestError(409,'HISTORY_EXPIRED','此修改对应的历史过旧，请保留本地备份后重新同步');
        const base=baseRevision===previous.project.revision?previous.project:
          room.liveBase?.revision===baseRevision&&room.liveThrough===previous.project.revision?room.liveBase:null;
        // Compressed patches have an already validated, fixed-depth envelope.
        // Hash the expanded value concurrently with the journal sync.
        const digest=message.textEdit||message.boardMove?undefined:request.computeDigest();
        const edit=ops[0];
        let positions;
        if(edit.kind==='resource:board-edit'&&edit.upsert.length===1&&!edit.remove.length&&!Object.hasOwn(edit,'order')){
          const board=record.project.resources?.find(r=>r.id===edit.resourceId)?.board;
          if(board&&board.elements.length>=128){
            positions=indexes.get(edit.resourceId);
            if(!positions){
              positions=new Map(board.elements.map((el,i)=>[el.id,i]));
              positions.base=board;
              indexes.set(edit.resourceId,positions);
            }
          }
        }
        const op=transform(base,record.project,edit,positions);
        const project=applyLiveEdit(record.project,op,nickname,stamp,positions);
        checkPageChanges(socket.session.wpsScope,record.project,project,RequestError);
        // Stage revisions/effects privately. Neither a reader nor another
        // writer may observe this group before the durable commit succeeds.
        const staged=commits.prepare({record,automationSince:room.automationSince},project,{now,effectTime,clientId,requestId:opId,grouped:true});
        if(positions&&op.upsert.length){
          const id=op.upsert[0].id;
          if(!positions.has(id))positions.set(id,positions.size);
        }else if(op.kind==='resource:board-edit')indexes.delete(op.resourceId);
        if(record.wpsAccess)savePageVersions(record,staged,nickname);
        record=staged;
        // A second eraser may see the same stroke during this batch. Its
        // undo history must not claim a deletion performed by another user.
        let skippedBoardRemovals;
        if(edit.kind==='resource:board-edit'&&edit.remove.length!==op.remove.length){
          const applied=new Set(op.remove);
          skippedBoardRemovals=edit.remove.filter(id=>!applied.has(id));
        }
        accepted.push({...request,digest,skippedBoardRemovals});
      }catch(error){errors.push({request,error});}
    }
    if(accepted.length){
      const events=accepted.map(({socket,message},i)=>({clientId:socket.session.clientId,opId:message.opId,revision:previous.project.revision+1+i}));
      const applied=previous.appliedOperations.concat(events);
      if(applied.length>historyLimit)record.dedupeFloorRevision=applied[applied.length-historyLimit-1].revision;
      record.appliedOperations=applied.slice(-historyLimit);
      // applyLiveEdit validates every changed field and board topology.
      // References, hierarchy and document structure are immutable here.
      // Budget the final batch, including the space needed to restore every
      // archive. validateProject reuses the cached sizes of unchanged vaults.
      const projectJSON=serializeProject(record.project);
      let error;
      if(Buffer.byteLength(projectJSON)>LIMITS.projectBytes){
        error=new RequestError(413,'PROJECT_STORAGE_LIMIT','项目总大小不能超过 8 MB');
      }else if(record.project.pages.some(page=>page.vault)){
        try{validateProject(record.project,{compact:true});}
        catch(cause){
          error=new RequestError(413,'PROJECT_STORAGE_LIMIT',cause.message);
        }
      }
      if(error){
        if(requests.length===1)throw error;
        // Separate an oversized edit from valid edits. Every retry observes
        // the same queue barrier and runs all guards again.
        for(const request of requests){
          try{await commit(room,[request]);}
          catch(failure){fail(request.socket,failure,request.message.opId,room);}
        }
        return;
      }
      const prepared=performance.now();
      const live={projectJSON,onSync(){
        for(const item of accepted)if(item.digest===undefined)item.digest=item.computeDigest();
      }};
      const writing=commits.save(room,previous,record,{pauseOnFailure:true,live,
        beforeCommit:()=>{for(const {socket} of accepted)authenticate(room,socket,true);}});
      if(activity)accepted.forEach(({socket,message},i)=>{
        const action=message.ops[0].kind==='resource:board-edit'?'编辑白板':'编辑文字';
        activity.track(writing,action,record.project,null,socket.session,'web',events[i].revision);
      });
      // Prepare a shared payload while the filesystem is syncing. Never
      // publish it before save() resolves, even if an encoder fails.
      let changes;
      try{changes=liveChanges(previous.project,record.project,()=>[...room.clients.values()].every(c=>!c.liveDelta||c.liveRemoval));}
      catch{ /* fall back to general projection */ }
      try{await writing;}
      catch(error){
        // Expiry during file preparation affects only the expired member.
        // Authorization errors precede the append. All disk failures must
        // instead keep the original group's outcome.
        if(![401,403].includes(error.status)||requests.length===1)throw error;
        const valid=[];
        for(const request of requests){
          try{authenticate(room,request.socket);valid.push(request);}
          catch(denied){fail(request.socket,denied,request.message.opId,room);}
        }
        if(valid.length===requests.length)throw error;
        if(valid.length)await commit(room,valid);
        return;
      }
      for(const event of events)recent.add(event.clientId+':'+event.opId);
      for(let i=0;i<applied.length-historyLimit;i++)recent.delete(applied[i].clientId+':'+applied[i].opId);
      room.indexedHistory=record.appliedOperations;
      room.liveIds=recent;
      room.liveBase=previous.project;
      room.liveThrough=record.project.revision;
      clearTimeout(room.releaseBase);
      room.releaseBase=setTimeout(()=>{room.liveBase=room.indexedHistory=room.liveIds=null;},5000).unref();
      const receipts=room.receipts??=new Map();
      for(const {socket,message,digest} of accepted){
        receipts.set(socket.session.clientId+':'+message.opId,{digest,result:{}});
        if(receipts.size>historyLimit)receipts.delete(receipts.keys().next().value);
      }
      const saved=performance.now();
      publish(room,previous,accepted,changes);
      if(process.env.LUOJIAN_SYNC_PROFILE)console.error('live',requests.length,...[prepared-tick,saved-prepared,performance.now()-saved].map(n=>n.toFixed(2)));
    }
    for(const {socket,message} of repeated)reply(socket,room,message.opId,socket.session.clientId);
    for(const {request,error} of errors)fail(request.socket,error,request.message.opId,room);
  }

  return function submit(room,request,size){
    let group=room.liveGroup;
    // An intervening queue entry (permission change, API write or snapshot)
    // is a barrier. Never slip a later edit in front of it.
    if(!group||group.tail!==room.queue||group.requests.length>=64||group.size+size>2*1024*1024||
       group.senders.has(request.socket.session.clientId)){
      group={requests:[],senders:new Set(),size:0,opened:performance.now()};
      const {opened}=group;
      const work=enqueue(room,async()=>{
        // Wait briefly for a burst. Keep single-writer latency low even
        // in rooms with many spectators. Flush immediately when full.
        if(group===room.liveGroup&&room.clients.size>group.requests.length)
          await new Promise(resolve=>{
            let timer;
            group.flush=()=>{clearTimeout(timer);resolve();};
            const check=()=>{
              const age=performance.now()-opened;
              if(group!==room.liveGroup||age>=7||performance.now()-group.latest>=1.5)group.flush();
              else timer=setTimeout(check,1);
            };
            check();
          });
        if(group===room.liveGroup)room.liveGroup=null;
        if(process.env.LUOJIAN_SYNC_PROFILE)console.error('admit',group.requests.length,(performance.now()-opened).toFixed(2));
        try{await commit(room,group.requests);}
        catch(error){for(const {socket,message} of group.requests)fail(socket,error,message.opId,room);}
      },rateLimited);
      group.tail=room.queue;
      group.work=work;
      room.liveGroup=group;
    }
    group.latest=performance.now();
    group.requests.push(request);
    group.senders.add(request.socket.session.clientId);
    group.size+=size;
    if(group.requests.length===room.clients.size)group.flush?.();
    return group.work;
  };
}
