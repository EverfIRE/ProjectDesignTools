import {watchResourcePresence} from './resource-presence.js';
import {peerLayer} from './peer-layer.js';
import {peerAction} from './peer-activity.js';

// A location contains no user input. Use the curve/node identifier or the
// current source tab so unrelated editors never draw a caret over this field.
function controlOf(dialog,el){
  if(!dialog.contains(el)||!el?.matches('input,textarea,select,[data-material-node]'))return;
  const d=el.dataset;
  if(d.plotField)return d.plotField;
  if(d.curveField)return 'curve:'+el.closest('[data-plot-curve-row]').dataset.id+':'+d.curveField;
  if(d.parameterField)return 'parameter:'+Array.from(dialog.querySelectorAll('[data-plot-parameter-row]')).indexOf(el.closest('[data-plot-parameter-row]'))+':'+d.parameterField;
  if(d.plotNumber||d.plotSlider)return 'slider:'+(d.plotNumber||d.plotSlider)+':value';
  if('webglTitle' in d)return 'title';
  if('webglLanguage' in d)return 'language';
  if('webglSource' in d||d.passField){
    const tab=dialog.querySelector('[data-webgl-source-tab][aria-pressed=true]')?.dataset.webglSourceTab;
    return (tab||'code')+':'+(d.passField||'source');
  }
  if('extensionJson' in d)return 'json';
  if(d.materialNode)return 'node:'+d.materialNode;
  if(d.materialNodeField){
    const node=dialog.querySelector('[data-material-node][data-selected=true]');
    if(node)return 'node:'+node.dataset.materialNode+':'+d.materialNodeField;
  }
  if(d.materialGraphField)return 'graph:'+d.materialGraphField;
  const rename=el.closest('#rename-resource-form');
  if(rename)return rename.dataset.page?'page:'+rename.dataset.page+':title':'name';
}
function download(value){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  a.download='资料草稿.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

// For explicit-save editors the saved model and the compare-and-swap base
// advance together. A collaborator can never replace a dirty form implicitly.
export function bindDetailPresence(dialog,{session,sourceKey,read,base,accept,editable},editor={}){
  if(!session.isShared||!sourceKey)return;
  const controller=new AbortController(),signal=controller.signal;
  const open=()=>dialog.isConnected&&(!dialog.matches('dialog')||dialog.open);
  const view=peerLayer(dialog);
  function viewport(){
    const rect=dialog.getBoundingClientRect();
    return {x:rect.left+dialog.clientLeft,y:rect.top+dialog.clientTop,width:dialog.clientWidth,height:dialog.clientHeight};
  }
  const bar=document.createElement('div'),names=document.createElement('span'),notice=document.createElement('div');
  bar.className='detail-activity';names.className='detail-members';notice.className='detail-update';notice.setAttribute('role','status');
  bar.append(names,notice);
  const header=dialog.querySelector('.formula-plot-dialog__header,.webgl-editor-header,.material-editor-header,.modal-head,.modal-content h2');
  (header||dialog).append(bar);
  let frame=0,composing=false,point,local,waiting=false,activeNode;
  const presence=watchResourcePresence({session,surface:'detail',sourceKey,onPeers:schedule,onChange(_,meta){
    if(['remote','snapshot','rejected'].includes(meta.origin))refresh();
  }});
  function refresh(explicit=false){
    if(signal.aborted||!open()||!read)return;
    let next;
    try{next=read(session.authoritative);}catch{}
    waiting=false;notice.replaceChildren();
    if(next===undefined){notice.textContent='资料来源已改变，请保留草稿后重新打开。';return;}
    if(JSON.stringify(next)===JSON.stringify(base()))return;
    const dirty=editor.isDirty?.();
    if(editor.isBusy?.()||composing){waiting=true;notice.textContent='远端已有更新，当前输入已保留。';return;}
    if(editor.replace&&(!dirty||explicit)){
      if(explicit&&dirty&&!confirm('采用最新版本会放弃当前未保存的修改，是否继续？')){refresh();return;}
      try{
        if(editor.replace(next)!==false){accept(next);publish();return;}
      }catch{ /* Keep the old base if this configuration cannot be opened. */ }
    }
    if(!editor.replace||!dirty){notice.textContent='远端版本已更新，请保留草稿后重新打开。';return;}
    notice.append('远端已更新，当前草稿已保留。');
    function action(label,run){
      const button=document.createElement('button');button.type='button';button.textContent=label;
      button.className='text-link';button.onclick=run;notice.append(button);
    }
    if(editor.draft)action('导出草稿',()=>download(editor.draft()));
    action('采用最新版本',()=>refresh(true));
  }
  function publish(){
    if(signal.aborted||!open())return;
    const el=document.activeElement;
    const control=controlOf(dialog,el)||activeNode;
    const editing=!!(editable&&control&&!el.disabled&&!el.readOnly&&el.matches('input,textarea,select'));
    const range=control&&!composing&&Number.isInteger(el.selectionStart)?{field:'text',start:el.selectionStart,end:el.selectionEnd}:undefined;
    local={control,range,editing,cursor:point};
    presence.publish(local);schedule();
  }
  function schedule(){if(!frame&&!signal.aborted)frame=requestAnimationFrame(draw);}
  function draw(){
    frame=0;
    if(!open())return view.clear();
    const peers=presence.peers();
    const labels=peers.map(p=>{
      const competing=p.control&&p.editing&&local?.editing&&p.control===local.control;
      return p.nickname+' '+peerAction(p)+(competing?'（同一字段）':'');
    }).join('、');
    if(names.textContent!==labels){names.textContent=labels;names.title=labels;}
    if(!peers.length)return view.clear();
    view.begin();
    const origin=viewport();
    Object.assign(view.layer.style,{left:origin.x+'px',top:origin.y+'px',width:origin.width+'px',height:origin.height+'px'});
    const controls=new Map();
    for(const field of dialog.querySelectorAll('input,textarea,select,[data-material-node]')){
      const key=controlOf(dialog,field);if(key&&field.getClientRects().length)controls.set(key,field);
    }
    for(const peer of peers){
      const field=controls.get(peer.control);
      let label;
      if(field){
        const r=field.getBoundingClientRect(),x=r.left-origin.x,y=r.top-origin.y;
        if(y+r.height>=0&&y<origin.height){
          view.rect(peer,{x,y,width:r.width,height:r.height});
          label=peer.range&&field.matches('input,textarea')&&view.range(peer,field,origin)||{x,y};
        }
      }
      if(peer.cursor){
        const x=peer.cursor.x*origin.width,y=peer.cursor.y*origin.height;
        view.pointer(peer,x,y);label??={x:x+9,y:y+35};
      }
      if(label)view.label(peer,label.x,label.y);
    }
    view.finish();
  }
  for(const type of ['input','focusin','focusout','change','click','selectionchange']){
    dialog.addEventListener(type,()=>queueMicrotask(()=>{publish();if(waiting)refresh();}),{signal});
  }
  dialog.addEventListener('compositionstart',()=>{composing=true;publish();},{signal});
  dialog.addEventListener('compositionend',()=>{composing=false;queueMicrotask(()=>{publish();if(waiting)refresh();});},{signal});
  dialog.addEventListener('pointerdown',e=>{activeNode=controlOf(dialog,e.target.closest('[data-material-node]'));publish();},{signal});
  dialog.addEventListener('pointermove',e=>{
    const r=viewport();
    if(!r.width||!r.height)return;
    point={x:(e.clientX-r.x)/r.width,y:(e.clientY-r.y)/r.height};publish();
  },{signal,passive:true});
  dialog.addEventListener('pointerleave',()=>{point=null;publish();},{signal});
  dialog.addEventListener('scroll',schedule,{capture:true,signal});
  window.addEventListener('resize',schedule,{signal});
  const destroy=()=>{
    controller.abort();cancelAnimationFrame(frame);presence.destroy();bar.remove();view.layer.remove();
  };
  dialog.addEventListener('close',destroy,{once:true,signal});
  publish();
  refresh();
  return destroy;
}
