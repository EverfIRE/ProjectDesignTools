// The same key identifies a source in the library, a dedicated page, and any
// embedded editor. A private, unsaved home module has no public target yet.
export function sourceKey({resourceId,docId,pageId,blockId,homeModuleId}={}) {
  if(resourceId)return 'resource:'+resourceId;
  if(docId)return 'doc:'+docId;
  if(blockId&&homeModuleId)return 'home:'+homeModuleId+':'+blockId;
  if(blockId&&pageId)return 'page:'+pageId+':'+blockId;
  return '';
}
export function peerSource(peer){
  return peer.sourceKey || (peer.surface==='graph'?'doc:'+peer.docId:peer.resourceId?'resource:'+peer.resourceId:'');
}

export function watchResourcePresence({session,surface,onPeers,onChange,...target}){
  const room=session?.room, key=target.sourceKey||sourceKey(target);
  let closed=false,last;
  const current=()=>!closed&&!!room&&session.room===room&&session.isShared;
  const peers=()=>current()?session.peers.filter(p=>p.clientId!==room.clientId&&
    (surface==='library'||(key&&peerSource(p)===key&&(surface==='resource'||p.surface===surface)))):[];
  const claim=current()?session.claimPresence?.():null;
  const publish=(info={})=>{
    if(!current()||!claim)return;
    const data={...info,surface,pageId:null,blockId:null,selection:[],
      sourceKey:surface==='library'?info.sourceKey:key};
    const signature=JSON.stringify(data);
    if(last!==signature){last=signature;claim.send(data);}
  };
  let visible;
  const update=()=>{
    if(closed||!onPeers)return;
    const next=peers();
    if(visible?.length===next.length&&next.every((peer,i)=>peer===visible[i]))return;
    visible=next;
    onPeers(next);
  };
  const unsubscribe=session?.observeCollaboration?.({
    onPeers:update,
    onChange(project,meta){
      if(closed)return;
      if(!session.isShared&&!room||current())onChange?.(project,meta);
      else update();
    }
  });
  publish();
  // Allow the editor to finish constructing before its first draw.
  if(current()&&onPeers)queueMicrotask(update);
  return {publish,peers,destroy(){
    if(closed)return;
    closed=true;unsubscribe?.();claim?.release();
  }};
}
