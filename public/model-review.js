import {pens,penOptions} from './pen-tools.js';
import {feedbackControls,feedbackEditor,showFeedback} from './model-feedback.js';
import {makeId} from './core/graph.js';
import {NOTE_LIMITS} from './core/model-notes.js';
import {commitAutomation} from './automation-session.js';
import {modelProjection,paintStroke} from './model-projection.js';
import {modelRuler,rulerControls,spaceControls} from './model-ruler.js';

const dateFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const clamp=x=>Math.max(0,Math.min(1,x));
const compact=x=>Math.round(x*100000)/100000;

export async function digestModel(source,signal){
  if(globalThis.crypto?.subtle){
    const bytes=source instanceof Blob?await source.arrayBuffer():source;
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
  }
  // On HTTP an asynchronous, chunked fallback also works on the local network.
  if(!(source instanceof Blob))source=new Blob([source]);
  const {digestBlob}=await import('./core/portable-archive.js');
  return (await digestBlob(source,{signal})).sha256;
}

const html=`
 <header class="review-header">
   <strong>模型批注</strong>
   <span class="review-title"></span>
   <button type="button" class="button quiet small" data-review-reset>复位</button>
   <button type="button" class="button outline small" data-review-close>返回页面</button>
 </header>
 <div class="review-workspace">
  <div class="review-viewport">
   <div class="review-tools" role="group" aria-label="模型工具">
    <button type="button" class="button quiet small" data-review-mode="orbit">旋转</button>
    <button type="button" class="button quiet small" data-review-mode="brush">笔刷</button>
    <button type="button" class="button quiet small" data-review-mode="box">框选</button>
    <button type="button" class="button quiet small" data-review-mode="bubble">气泡</button>
    <select aria-label="笔型" data-review-pen>${penOptions}</select>
    <label>笔刷大小 <input type="range" min="4" max="80" step="2" value="24" aria-label="笔刷大小"></label>
    <button type="button" class="button quiet small" data-review-undo aria-keyshortcuts="Control+Z Meta+Z" title="撤回一笔 (Ctrl+Z / ⌘Z)">撤回一笔</button>
    <button type="button" class="button quiet small" data-review-visible aria-keyshortcuts="H" title="显示或隐藏标记 (H)">隐藏标记</button>
    ${rulerControls}
   </div>
   ${spaceControls}
  </div>
  <aside class="review-comments" aria-label="修改意见">
   <div class="review-message" role="status" aria-live="polite"></div>
   <form class="review-form">
    <label>修改意见<textarea maxlength="1000" rows="3" placeholder="说明选中区域需要如何修改" required></textarea></label>
    ${feedbackControls}
    <div><button type="button" class="button quiet small" data-review-cancel>取消</button>
     <button type="submit" class="button primary small">提交批注</button></div>
   </form>
   <div class="review-heading"><strong></strong>
    <button type="button" class="button outline small" data-review-new>新增批注</button>
   </div>
   <div class="review-skip">
    <button type="button" class="button quiet small" data-review-prev aria-keyshortcuts="ArrowLeft" title="上一条 (←)">← 上一条</button>
    <button type="button" class="button quiet small" data-review-next aria-keyshortcuts="ArrowRight" title="下一条 (→)">下一条 →</button>
   </div>
   <div class="review-list"></div>
  </aside>
 </div>`;

function reviewPanel(env,read,hash,onClose){
  const {view,stage,canvas,camera,controls,reset,fit,draw,context}=env;
  const {session,pageId,homeModuleId,blockId}=context;
  const assetId=read().assetId;
  const dialog=document.createElement('dialog');
  dialog.className='model-review';
  dialog.setAttribute('aria-label','模型批注');
  dialog.innerHTML=html;
  const find=s=>dialog.querySelector(s);
  find('.review-title').textContent=view.querySelector('.model-toolbar strong').textContent;
  const viewport=find('.review-viewport'),form=find('form'),entry=find('textarea');
  const undo=find('[data-review-undo]'),start=find('[data-review-new]'),submit=find('[type=submit]');
  const slider=find('[type=range]'),tools=[...dialog.querySelectorAll('[data-review-mode]')];
  const penType=find('[data-review-pen]');
  penType.value='marker';
  penType.onchange=()=>{slider.value=pens[penType.value].size;};
  const list=find('.review-list'),heading=find('.review-heading strong');
  const visible=find('[data-review-visible]');
  const info=(text='',error=false)=>{
    const el=find('.review-message');el.textContent=text;el.classList.toggle('is-error',error);
  };
  const lifetime=new AbortController(),options={signal:lifetime.signal};
  const projection=modelProjection(env);
  const trail=document.createElement('canvas');
  trail.className='review-trail';trail.setAttribute('aria-hidden','true');
  const pen=trail.getContext('2d');
  const brush=document.createElement('span');brush.className='review-brush';brush.hidden=true;
  let mode='orbit',focus='',draft,stroke,pointer,frame,clip,saving=false,confirming='',lastWritable=session.writable,marks=true;
  let notes=read().modelNotes??[];
  const signature=list=>list.map(n=>n.id+'/'+n.version+'/'+n.updatedAt+'/'+n.hash).join('|');
  let lastNotes=signature(notes);
  const active=()=>notes.find(n=>n.id===focus);
  const ordered=()=>notes.slice().reverse().sort((a,b)=>Number(a.done)-Number(b.done));
  const access=()=>!!read()&&session.writable&&!view.closest('.home-module.is-editing');
  let stopFeedback;
  const feedback=feedbackEditor(form,session,{
    current:()=>draft,writable:()=>access()&&!saving,update,info,signal:lifetime.signal
  });
  const dirty=()=>!!draft&&(draft.strokes.length||entry.value.trim()!==draft.original||feedback.busy()||feedback.hasLink()||
    JSON.stringify(draft.attachments)!==JSON.stringify(draft.edit?.attachments??[]));
  const showNote=(note,restore=true)=>{
    if(note?.hash===hash){
      if(restore)projection.recall(note.camera);
      projection.show(note);
    }else projection.show(null);
  };
  const ruler=modelRuler(env,dialog,{info,signal:lifetime.signal,orbit:()=>begin('orbit'),
    onOrient:()=>{reset.onclick();showNote(active(),false);}});
  function markVisibility(next){
    marks=next;
    visible.textContent=marks?'隐藏标记':'显示标记';
    draw();
  }
  function update(){
    const writable=access()&&!saving;
    controls.enabled=mode==='orbit';
    canvas.dataset.reviewMode=mode;
    brush.hidden=true;
    form.hidden=!draft;
    entry.readOnly=saving;
    submit.textContent=saving?'正在提交…':draft?.edit?'保存意见':'提交批注';
    feedback.render();
    submit.disabled=!writable||feedback.busy()||!entry.value.trim()||(!draft?.edit&&!draft?.strokes.length);
    start.hidden=!!draft||!writable;
    undo.hidden=!draft||!!draft.edit;
    undo.disabled=!draft?.strokes.length||!writable;
    visible.disabled=!(draft&&!draft.edit?draft.strokes.length:active()?.hash===hash);
    ruler.lock(!!draft?.strokes.length||!!stroke);
    find('.review-skip').hidden=!!draft||saving||notes.length<2;
    find('[data-review-cancel]').disabled=saving||feedback.busy();
    find('[data-review-reset]').disabled=mode!=='orbit';
    for(const tool of tools){
      const current=tool.dataset.reviewMode;
      tool.hidden=current!=='orbit'&&(!writable||!!draft?.edit);
      tool.setAttribute('aria-pressed',String(current===mode));
    }
    penType.hidden=slider.parentElement.hidden=mode!=='brush';
    heading.textContent='待处理 '+notes.filter(n=>!n.done).length+' / 共 '+notes.length+' 条';
    stopFeedback?.();stopFeedback=null;
    list.replaceChildren();
    for(const note of ordered()){
      const row=document.createElement('article');
      row.dataset.noteId=note.id;
      row.classList.toggle('is-current',focus===note.id);
      const select=document.createElement('button');
      select.type='button';select.className='review-note';
      select.disabled=!!draft||saving;
      const state=document.createElement('span');
      state.className=note.done?'is-resolved':'';
      state.textContent=(note.done?'已处理':'待处理')+(note.hash!==hash?' · 其他版本':'');
      const body=document.createElement('span');body.textContent=note.text;
      const details=document.createElement('small');
      details.textContent=(note.author||'未记录')+' · '+dateFormat.format(new Date(note.createdAt));
      if(note.version>1)details.textContent+=' · '+(note.updatedBy||'未记录')+' 更新于 '+dateFormat.format(new Date(note.updatedAt));
      select.append(state,body,details);
      select.onclick=()=>selectNote(note);
      if(note.attachments?.length)details.textContent+=' · '+note.attachments.length+' 个附件';
      row.append(select);
      if(!draft&&focus===note.id&&note.attachments?.length)stopFeedback=showFeedback(row,note,context);
      if(writable&&!draft&&focus===note.id){
        const actions=document.createElement('div');
        const button=(name,label,run)=>{
          const b=document.createElement('button');b.type='button';b.dataset.noteAction=name;
          b.className='button quiet small';b.textContent=label;b.onclick=run;actions.append(b);
        };
        if(confirming===note.id){
          button('keep','取消',()=>{confirming='';update();});
          button('confirm-delete','确认删除',()=>save({action:'remove',id:note.id,version:note.version}));
        }else{
          button('edit','编辑',()=>{draft={edit:note,original:note.text,strokes:[],attachments:[...(note.attachments??[])]};entry.value=note.text;info();update();entry.focus();});
          button('resolve',note.done?'重新打开':'已处理',()=>save({action:'resolve',id:note.id,version:note.version,done:!note.done}));
          button('delete','删除',()=>{confirming=note.id;update();});
        }
        row.append(actions);
      }
      list.append(row);
    }
    if(!notes.length&&!draft)list.textContent=writable?'选择笔刷、框选或气泡，在模型上标出修改位置。':'暂无批注';
  }
  function selectNote(note){
    ruler.stop();
    focus=note?.id??'';confirming='';
    markVisibility(true);
    info(note&&note.hash!==hash?'此意见来自另一版本的模型，已隐藏原标记。':'');
    showNote(note);update();
  }
  function step(direction){
    if(draft||saving||notes.length<2)return;
    const entries=ordered(),index=entries.findIndex(note=>note.id===focus);
    selectNote(entries[index<0?0:(index+direction+entries.length)%entries.length]);
    list.querySelector('.is-current')?.scrollIntoView({block:'nearest'});
  }
  function begin(next){
    if(saving||next!=='orbit'&&(!access()||draft?.edit))return;
    ruler.stop();
    mode=next;
    if(next!=='orbit'){
      markVisibility(true);
      if(!draft){draft={id:makeId('note'),original:'',strokes:[],attachments:[]};entry.value='';focus='';confirming='';}
      if(draft.camera)projection.recall(draft.camera);
      projection.show({...draft,text:entry.value.trim()});
      info(next==='bubble'?'点击模型表面放置气泡。':'在模型表面'+(next==='box'?'拖出矩形。':'涂选，可连续画多笔。'));
    }else info();
    update();
  }
  async function save(edit){
    if(saving||!access())return;
    const op={kind:'model:annotate',blockId,assetId,...(homeModuleId?{moduleId:homeModuleId}:{pageId}),edit};
    saving=true;mode='orbit';confirming='';update();info('正在提交…');
    try{
      const result=await commitAutomation({session,ops:[op]});
      if(lifetime.signal.aborted)return;
      draft=null;entry.value='';saving=false;
      notes=read()?.modelNotes??[];
      const id=edit.note?.id||edit.id;
      const note=notes.find(n=>n.id===id);
      focus=note?.id||'';
      showNote(note,false);update();
      info(result.status==='saved'?'已保存':'等待保存确认，请查看页面同步状态。');
    }catch(error){
      if(lifetime.signal.aborted)return;
      saving=false;update();info(error.message,true);
    }
  }
  function cancel(){
    draft=null;mode='orbit';entry.value='';selectNote(active());
  }
  function cancelStroke(){
    cancelAnimationFrame(frame);frame=0;stroke=null;pointer=null;
    pen.clearRect(0,0,trail.width,trail.height);
    ruler.lock(!!draft?.strokes.length);
  }
  function refresh(){
    const block=read();
    if(!block){
      mode='orbit';projection.show(null);notes=[];update();
      info('模型已更换或移除，无法提交到原组件。请保留修改意见并返回页面。',true);return;
    }
    const next=block.modelNotes??[],key=signature(next),writable=access();
    if(key===lastNotes&&writable===lastWritable)return;
    lastWritable=writable;lastNotes=key;notes=next;
    if(!writable)mode='orbit';
    if(!draft){
      const note=active();if(!note)focus='';
      showNote(note,false);
      confirming='';
    }else if(draft.edit&&draft.edit.version!==active()?.version){
      info('批注已被其他成员修改。你的文字已保留，请先复制再取消编辑。',true);
    }
    update();
  }
  const position=(e,box=clip)=>{
    const aspect=draft.camera?.aspect??camera.aspect;
    return [compact(clamp(((e.clientX-box.left)/box.width-.5)*camera.aspect/aspect+.5)),
      compact(clamp((e.clientY-box.top)/box.height))];
  };
  function sample(e){
    if(stroke.tool==='bubble')return;
    const p=position(e);
    const last=stroke.points.at(-1);
    if(mode==='box')stroke.points[1]=p;
    else if(stroke.points.length<NOTE_LIMITS.points&&Math.hypot((p[0]-last[0])*clip.width,(p[1]-last[1])*clip.height)>1.5)stroke.points.push(p);
    if(!frame)frame=requestAnimationFrame(()=>{
      frame=0;
      pen.clearRect(0,0,trail.width,trail.height);
      paintStroke(pen,stroke,'#ff571b');
    });
  }
  canvas.addEventListener('pointerdown',e=>{
    if(mode==='orbit'||pointer!=null||e.button!==0||!draft||!access())return;
    e.preventDefault();e.stopImmediatePropagation();
    if(draft.strokes.length>=NOTE_LIMITS.strokes){info('已达到 24 笔，请先提交。',true);return;}
    clip=canvas.getBoundingClientRect();
    const scale=Math.min(1,1024/Math.max(clip.width,clip.height));
    trail.width=Math.max(1,Math.round(clip.width*scale));trail.height=Math.max(1,Math.round(clip.height*scale));
    if(!draft.strokes.length)draft.camera=projection.capture();
    markVisibility(true);ruler.lock(true);
    pointer=e.pointerId;canvas.setPointerCapture(pointer);
    stroke={tool:mode,...(mode==='brush' && {pen:penType.value}),width:compact(Math.max(.001,Math.min(.5,Number(slider.value)/clip.height))),points:[position(e)]};
    sample(e);
  },{...options,capture:true});
  canvas.addEventListener('pointermove',e=>{
    if(mode==='brush'){
      const rect=canvas.getBoundingClientRect();
      brush.hidden=false;
      brush.style.cssText='left:'+(e.clientX-rect.left)+'px;top:'+(e.clientY-rect.top)+'px;width:'+slider.value+'px;height:'+slider.value+'px';
    }
    if(e.pointerId===pointer)sample(e);
  },options);
  canvas.addEventListener('pointerleave',()=>{brush.hidden=true;},options);
  canvas.addEventListener('pointerup',e=>{
    if(e.pointerId!==pointer||!draft)return;
    sample(e);
    const line=stroke;
    cancelStroke();
    if(line.tool==='box'&&line.points[0].some((n,i)=>n===line.points[1][i])){info('拖动鼠标框选模型区域。',true);return;}
    const remaining=NOTE_LIMITS.points-draft.strokes.reduce((n,s)=>n+s.points.length,0);
    if(line.points.length>remaining){info('轨迹过长，请先提交已有标记。',true);return;}
    if(!projection.show({...draft,strokes:[line]},true)){
      info('未选中模型表面，请重新标注。',true);
    }else{
      draft.strokes.push(line);info();
    }
    projection.show({...draft,text:entry.value.trim()});update();
  },options);
  canvas.addEventListener('lostpointercapture',e=>{if(pointer===e.pointerId)cancelStroke();},options);
  canvas.addEventListener('pointercancel',cancelStroke,options);
  for(const tool of tools)tool.onclick=()=>begin(tool.dataset.reviewMode);
  start.onclick=()=>begin('brush');
  visible.onclick=()=>markVisibility(!marks);
  find('[data-review-prev]').onclick=()=>step(-1);
  find('[data-review-next]').onclick=()=>step(1);
  find('[data-review-reset]').onclick=()=>reset.onclick();
  find('[data-review-cancel]').onclick=cancel;
  undo.onclick=()=>{
    if(!draft?.strokes.length||draft.edit||saving||!access())return;
    draft.strokes.pop();
    if(!draft.strokes.length)draft.camera=null;
    markVisibility(true);projection.show({...draft,text:entry.value.trim()});update();info();
  };
  dialog.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.altKey||e.shiftKey||
       e.target.closest('textarea,input:not([type=range]),select,video,[contenteditable]'))return;
    const key=e.key.toLowerCase();
    if(e.ctrlKey||e.metaKey){
      if(key!=='z')return;
      e.preventDefault();
      if(stroke){const id=pointer;cancelStroke();if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);}
      else if(!undo.hidden&&!undo.disabled)undo.click();
      return;
    }
    if(stroke||e.repeat)return;
    if(key==='h')visible.click();
    else if(key==='r')find('[data-review-ruler]').click();
    else if(!e.target.matches('input')&&(key==='arrowright'||key==='arrowleft'))step(key==='arrowright'?1:-1);
    else return;
    e.preventDefault();
  },options);
  entry.oninput=()=>{
    submit.disabled=saving||feedback.busy()||!access()||!entry.value.trim()||!draft?.edit&&!draft?.strokes.length;
    if(draft&&!draft.edit)for(const [index,label] of stage.querySelectorAll('.review-bubble span').entries())
      label.textContent=entry.value.trim()||'气泡 '+(index+1);
  };
  form.onsubmit=e=>{
    e.preventDefault();
    if(!draft||submit.disabled||!feedback.finishLink())return;
    const feedbackFields={text:entry.value,attachments:draft.attachments};
    if(draft.edit)save({action:'edit',id:draft.edit.id,version:draft.edit.version,...feedbackFields});
    else save({action:'add',note:{id:draft.id,strokes:draft.strokes,camera:draft.camera,hash,...feedbackFields}});
  };
  function close(){
    if(saving){info('正在提交，请等待保存结果。');return;}
    if(dirty()){info('还有未提交的批注。请提交或取消后再返回。',true);return;}
    dispose();onClose();
  }
  find('[data-review-close]').onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close();};
  for(const event of ['keydown','dblclick','click','pointerdown'])dialog.addEventListener(event,e=>e.stopPropagation());
  view.append(dialog);viewport.append(stage);stage.append(trail,brush);
  dialog.showModal();
  fit();selectNote(notes.find(n=>!n.done&&n.hash===hash)||notes.find(n=>n.hash===hash)||notes[0]);
  function dispose(){
    lifetime.abort();stopFeedback?.();cancelStroke();
    projection.dispose();
    controls.enabled=true;delete canvas.dataset.reviewMode;
    trail.remove();brush.remove();
    dialog.close();view.append(stage);dialog.remove();
    if(view.isConnected){fit();draw();}
  }
  return {refresh,dispose,render(){projection.render(marks);ruler.render();}};
}

export function mountReview(env,blob,signal){
  const {view,context,getSession}=env;
  const {session,blockId,pageId,homeModuleId}=context;
  const button=document.createElement('button');
  button.type='button';button.className='button quiet small';
  button.dataset.modelReview='';
  const read=()=>{
    if(!view.isConnected||!getSession())return;
    const block=homeModuleId?session.project?.home.modules.find(m=>m.id===homeModuleId)?.block
      :session.project?.pages.find(p=>p.id===pageId&&!p.archived)?.blocks.find(b=>b.id===blockId);
    if(block?.type==='model'&&block.id===blockId&&block.url===view.dataset.modelUrl)return block;
  };
  let panel,hash,loading=false,failed=false,dead=false;
  const refresh=()=>{
    const block=read(),count=block?.modelNotes?.length;
    const badge=view.querySelector('[data-model-pending]');
    if(badge&&block){
      const pending=block.modelNotes?.filter(note=>!note.done).length??0;
      const text=pending?pending+' 条批注待处理':'';
      if(badge.textContent!==text)badge.textContent=text;
      badge.hidden=!pending;
    }
    const label=loading?'正在核对模型…':failed?'重试批注':count?'批注 '+count:'批注';
    if(button.textContent!==label)button.textContent=label;
    button.disabled=!block||loading;
    button.title=!block?'请先保存模型组件':failed?'模型校验失败，请重试':'查看模型批注';
    panel?.refresh();
  };
  button.onclick=async()=>{
    if(!hash){
      loading=true;refresh();
      try{hash=await digestModel(blob,signal);blob=null;failed=false;}
      catch{failed=true;}
      loading=false;
      if(dead)return;
      refresh();
    }
    if(!hash||!read())return;
    if(!panel)panel=reviewPanel(env,read,hash,()=>{
      panel=null;
      view.dispatchEvent(new CustomEvent('model-review-close',{bubbles:true}));
    });
  };
  env.reset.before(button);
  refresh();
  const unsubscribe=session.observeCollaboration({onChange:refresh});
  return {render:()=>panel?.render(),refresh,dispose(){
    dead=true;unsubscribe();panel?.dispose();button.remove();
  }};
}
