import {mountAvatar} from './member-avatars.js';
import {cellAddress} from './core/spreadsheet-address.js';
import {peerSource,watchResourcePresence} from './resource-presence.js';

const fieldNames={title:'标题',summary:'摘要',content:'正文',caption:'说明',description:'描述',alt:'替代文字',preview:'选区',label:'标签',text:'文字',notes:'备注'};
const controlNames={source:'源码',title:'标题',language:'代码格式',json:'资料 JSON',name:'资料名称',expression:'公式',label:'曲线名称',value:'参数值'};
const color=p=>/^#[a-f0-9]{6}$/i.test(p.color)?p.color:'#31725f';
export function peerAction(p){
  if(p.surface==='board'&&p.motion?.kind==='stroke'&&p.selection?.length)return '正在调整连线';
  if(p.surface==='board'&&p.motion?.kind==='erase')return '正在擦除';
  if(p.motion)return ['move','drop'].includes(p.motion.kind)?'正在移动':p.motion.kind==='resize'?'正在调整大小':'正在绘制';
  const action=p.editing?'正在编辑':p.range?.end>p.range?.start||p.selection?.length?'选中':'查看';
  let detail='';
  if(p.surface==='spreadsheet'&&Number.isInteger(p.row))detail=cellAddress(p.row,p.col);
  else if(p.surface==='board'&&p.range)detail=p.range.field==='label'?'连线说明':fieldNames[p.range.field];
  else if(p.surface==='detail')detail=controlNames[p.control?.split(':').at(-1)];
  else if(['article','home'].includes(p.surface)&&p.range)detail=fieldNames[p.range.field];
  return action+(detail?' '+detail:'');
}
function subject(project,p){
  if(!project)return '';
  if(p.surface==='library')return '项目资料';
  if(p.surface==='home')return '项目首页';
  if(p.surface==='graph')return project.documents.find(d=>d.id===p.docId)?.name;
  const resource=project.resources?.find(r=>r.id===p.resourceId);
  if(resource){
    const table=resource.smartTable?.tables.find(t=>t.id===p.tableId);
    const sheet=resource.workbook?.sheets.find(s=>s.id===p.sheetId);
    return [resource.name,table?.title||sheet?.name,table?.fields.find(f=>f.id===p.fieldId)?.title].filter(Boolean).join(' · ');
  }
  const [kind,id]=peerSource(p).split(':');
  if(kind==='home')return '项目首页';
  return project.pages?.find(page=>page.id===(kind==='page'?id:p.pageId))?.title||'工作空间';
}

// Keep one popover outside the frequently replaced page header. Pointer updates
// never close it, move focus, or rebuild the list unless the activity changed.
export function activityRoster(session,here){
  let panel,button,signature='';
  return function render(){
    const actions=document.querySelector('.top-actions');
    const people=session.isShared?session.peers.filter(p=>p.clientId!==session.room?.clientId):[];
    if(!people.length||!actions){
      panel?.remove();button?.remove();panel=button=null;return;
    }
    const current=[],others=[];
    for(const person of people)(here(person)?current:others).push(person);
    const rows=[...current,...others].map(p=>[p.nickname,color(p),peerAction(p),subject(session.project,p),p.role==='reader',p.avatarUrl]);
    const key=JSON.stringify([current.length,rows]);
    if(!panel){
      panel=document.createElement('section');panel.popover='auto';panel.className='peer-roster';
      panel.setAttribute('aria-label','在线协作者');document.body.append(panel);
      button=document.createElement('button');button.type='button';button.className='peer-summary';
      button.setAttribute('aria-label','查看在线协作者');button.popoverTargetElement=panel;
      button.onclick=()=>{
        const rect=button.getBoundingClientRect();
        panel.style.top=rect.bottom+6+'px';panel.style.right=Math.max(8,Math.min(innerWidth-330,innerWidth-rect.right))+'px';
      };
    }else if(signature===key){
      if(!button.isConnected)actions.prepend(button);
      return;
    }
    signature=key;
    if(!button.isConnected)actions.prepend(button);
    button.classList.toggle('is-here',!!current.length);
    button.style.setProperty('--peer',rows[0][1]);
    button.textContent=current.length?current[0].nickname+' · '+rows[0][2]+(current.length>1?' +'+(current.length-1):''):`${people.length} 位协作者`;
    button.title=rows.map(([name,,action,where])=>[name,action,where].filter(Boolean).join(' ')).join('\n');
    panel.replaceChildren();
    for(const [index,[name,shade,action,where,reader,avatarUrl]] of rows.entries()){
      if(!index||index===current.length){
        const heading=document.createElement('h3');
        heading.textContent=index<current.length?'当前内容':'项目其他位置';panel.append(heading);
      }
      const row=document.createElement('div'),who=document.createElement('strong'),activity=document.createElement('span');
      row.style.setProperty('--peer',shade);who.textContent=name+(reader?'（只读）':'');
      activity.textContent=[action,where].filter(Boolean).join(' · ');
      mountAvatar(who,avatarUrl,'20px');
      row.append(who,activity);panel.append(row);
    }
  };
}

export function libraryPresence(session,dialog){
  if(!session?.isShared)return;
  const abort=new AbortController(), opts={signal:abort.signal};
  let active='',previous;
  const presence=watchResourcePresence({session,surface:'library',onPeers(peers){
    const key=JSON.stringify(peers.map(p=>[peerSource(p),p.surface,p.nickname,p.color,peerAction(p)]));
    if(key===previous)return;
    previous=key;draw(peers);
  }});
  function draw(peers=presence.peers()){
    if(!dialog.open)return;
    const grouped=new Map();
    for(const p of peers){
      const key=peerSource(p);
      if(!key)continue;
      if(!grouped.has(key))grouped.set(key,[]);
      grouped.get(key).push(p);
    }
    for(const item of dialog.querySelectorAll('[data-resource-item]')){
      const group=grouped.get(item.dataset.resourceItem);
      let badge=item.querySelector('.resource-peer');
      if(!group){badge?.remove();continue;}
      if(!badge){badge=document.createElement('span');badge.className='resource-peer';item.querySelector('.resource-library__description')?.append(badge);}
      const text=group.map(p=>p.nickname+' '+peerAction(p)).join('、');
      if(badge.textContent!==text){badge.textContent=text;badge.title=text;}
      badge.style.setProperty('--peer',color(group[0]));
    }
    const count=dialog.querySelector('[data-resource-count]');
    if(count){
      const names=peers.filter(p=>p.surface==='library').map(p=>p.nickname).join('、');
      let tag=dialog.querySelector('.library-peers');
      if(!names)tag?.remove();
      else{
        if(!tag){tag=document.createElement('span');tag.className='library-peers';count.after(tag);}
        if(tag.textContent!==names)tag.textContent=names;
        tag.title=names+' 正在查看资料';
      }
    }
  }
  function point(event){
    const next=event.target.closest('[data-resource-item]')?.dataset.resourceItem||'';
    if(next===active)return;
    active=next;presence.publish({sourceKey:active});
  }
  for(const type of ['pointerover','focusin'])dialog.addEventListener(type,point,opts);
  dialog.addEventListener('pointerleave',point,opts);
  return {draw,destroy(){abort.abort();presence.destroy();}};
}
