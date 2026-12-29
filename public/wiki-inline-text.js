import { Marked } from './vendor/markdown/marked.esm.js';
import { wikiPageSyntax } from './core/wiki-links.js';
import { mathSyntax } from './core/markdown-math.js';
import { openFormulaEditor } from './formula-editor.js';
import { esc } from './core/escape-html.js';
import { safeUrl } from './core/wiki-url.js';
import { continueText, indentText } from './wiki-smart-text.js';
import { icon } from './icons.js';

const parser=new Marked({gfm:true,extensions:[wikiPageSyntax, ...mathSyntax]});
const marks={strong:'strong',em:'em',del:'s',codespan:'code',link:'u',wikiPage:'u'};
const prefix=/^( {0,3}#{1,6}\s+|[ \t]*(?:>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?))/;

// The source stays authoritative. Only recognized syntax gets hidden. Unknown
// constructs remain literal, so editing one word never reserializes a document.
export function projectMarkdown(value,source=false){
 const parts=[],html=[],spans=[],decorations=[],cells=[];
 let shown=0;
 function emit(from,to,plain=false){
  if(to<=from)return;
  const text=value.slice(from,to);
  html.push(esc(text));parts.push(text);
  spans.push({from,to,start:shown,end:shown+text.length,...(plain?{slot:html.length-1}:{})});
  shown+=text.length;
 }
 function inline(tokens,at){
  for(const t of tokens){
   const end=at+t.raw.length;
   const tag=Object.hasOwn(marks,t.type)&&marks[t.type];
   const text=t.type==='wikiPage'?t.label:t.text;
   const index=tag&&text?(t.type==='wikiPage'?t.raw.lastIndexOf(text):t.raw.indexOf(text)): -1;
   if(index<0||value.slice(at,end)!==t.raw){emit(at,end);}
   else{
    html.push('<'+tag+'>');
    const from=at+index;
    decorations.push({at,from,to:from+text.length,end});
    if(t.tokens?.map(child=>child.raw).join('')===text)inline(t.tokens,from);
    else emit(from,from+text.length);
    html.push('</'+tag+'>');
   }
   at=end;
  }
 }
 function rich(body,from){
  let tokens;
  if(/[`*_[~<]/.test(body)){
   try{tokens=parser.Lexer.lexInline(body,parser.defaults);}catch{/* Keep malformed Markdown editable. */}
  }
  if(tokens?.map(t=>t.raw).join('')===body)inline(tokens,from);
  else emit(from,from+body.length);
  if(!body)spans.push({from,to:from,start:shown,end:shown});
 }
 // A grid for unambiguous pipe tables. Leave escaped delimiters and other
 // complex tables untouched, including any inline code containing a pipe.
 function columns(line){
  if(!line?.startsWith('|')||!line.endsWith('|')||line.includes('\\|')||line.includes('`'))return;
  const result=line.slice(1,-1).split('|');
  if(result.length>0&&result.length<=64)return result;
 }
 function gridRow(row,offset,header){
  html.push(`<span class="md-table-row${header?' md-table-head':''}" style="--md-columns:${row.length}">`);
  for(const [index,col] of row.entries()){
   if(index){
    // A text node separates adjacent cells for DOM selection, copy and IME.
    html.push('<span class="md-tab">\t</span>');
    spans.push({from:offset,to:offset+1,start:shown,end:shown+1});
    parts.push('\t');shown++;
   }
   const body=col.trim(),from=offset+1+(body?col.indexOf(body):Math.min(1,col.length));
   cells.push({from,to:from+body.length});
   html.push('<span class="md-table-cell">');
   rich(body,from);html.push('</span>');
   offset+=col.length+1;
  }
  html.push('</span>');
 }
 if(source)emit(0,value.length,true);
 else{
  let offset=0,fence='',mathEnd='';
  const lines=value.split('\n');
  for(let index=0;index<lines.length;index++){
   const line=lines[index];
   if(offset)emit(offset-1,offset);
   const header=!fence&&columns(line),delimiter=header&&columns(lines[index+1]);
   const marker=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
   const delimiterText=line.trim();
   if(mathEnd||(!fence&&(delimiterText==='$$'||delimiterText==='\\['))){
    // Preserve literal underscores, list markers and alignment characters in multiline TeX.
    html.push('<span class="md-verbatim">');emit(offset,offset+line.length);html.push('</span>');
    if(!mathEnd)mathEnd=delimiterText==='$$'?'$$':'\\]';
    else if(delimiterText===mathEnd)mathEnd='';
   }else if(marker||fence){
    html.push('<span class="md-verbatim">');emit(offset,offset+line.length);html.push('</span>');
    if(!fence)fence=marker;
    else if(marker?.startsWith(fence)&&line.trim()===marker)fence='';
   }else if(delimiter&&delimiter.length===header.length&&delimiter.every(cell=>/^:?-+:?$/.test(cell.trim()))){
    gridRow(header,offset,true);
    offset+=line.length+1+lines[++index].length+1;
    for(let row;(row=columns(lines[index+1]))?.length===header.length;){
     emit(offset-1,offset);
     gridRow(row,offset,false);
     offset+=lines[++index].length+1;
    }
    continue;
   }else{
    const head=prefix.exec(line)?.[0]||'',token=head.trim(),body=line.slice(head.length);
    const level=token.startsWith('#')?token.length:0;
    const type=level?'heading md-h'+level:token==='>'?'quote':head?'list':'text';
    const bullet=!head||level||token==='>'?'':/\[[ xX]\]$/.test(token)?(/\[x\]/i.test(token)?'☑':'☐'):/^\d/.test(token)?token:'•';
    html.push(`<span class="md-${type}"${bullet?' data-bullet="'+esc(bullet)+'"':''}>`);
    const from=offset+head.length;
    if(bullet)emit(offset,offset+head.indexOf(token));
    if(!head&&body&&!/[\r`*_[~<|]/.test(body))emit(from,from+body.length,true);
    else rich(body,from);
    html.push('</span>');
   }
   offset+=line.length+1;
  }
 }
 let text=parts.join('');
 function visible(pos){
  const run=spans.find(t=>t.to>=pos);
  return run?run.start+Math.max(0,pos-run.from):text.length;
 }
 function raw(pos,bias='right'){
  const run=spans.find(t=>bias==='left'?t.end>=pos:t.end>pos);
  if(!run)return spans.at(-1)?.to??0;
  return run.from+Math.max(0,pos-run.start);
 }
 // Preserve balanced Markdown delimiters when a visual selection starts or
 // ends inside a mark. Removing its last character also removes the empty mark.
 function splice(start,end,insert){
  let close='',open='';
  if(start!==end){
   for(let i=decorations.length-1;i>=0;i--){
    const m=decorations[i];
    if(start>m.to||end<m.from)continue;
    if(start===m.from&&end===m.to&&!insert){start=m.at;end=m.end;continue;}
    if(start>=m.from&&end>=m.end){
     if(start===m.from)start=m.at;
     else close+=value.slice(m.to,m.end);
    }else if(start<=m.at&&end<=m.to){
     if(end===m.to)end=m.end;
     else open=value.slice(m.at,m.from)+open;
    }
   }
  }
  const at=start+insert.length;
  return {value:value.slice(0,start)+insert+close+open+value.slice(end),start:at,end:at};
 }
 // Keep the original text node (and sibling DOM, e.g. tables) while typing
 // within a plain paragraph. Any change that might alter Markdown structure
 // falls back to the full parser. All offsets are UTF-16, just like selection.
 function patchText(start,end,insert,write){
  if(/[\r\n]/.test(insert))return false;
  const index=spans.findIndex(s=>s.slot!==undefined&&s.from<=start&&s.to>=end);
  if(index<0)return false;
  const run=spans[index],old=value.slice(run.from,run.to);
  const line=old.slice(0,start-run.from)+insert+old.slice(end-run.from);
  if(!line||line.endsWith('\n')!==old.endsWith('\n')||!source&&(prefix.test(line)||/[\r`*_[~<|]/.test(line)))return false;
  if(!write(run.start,old,start-run.from,line))return false;
  const delta=insert.length-(end-start);
  value=value.slice(0,start)+insert+value.slice(end);
  text=text.slice(0,run.start)+line+text.slice(run.end);
  html[run.slot]=esc(line);
  run.to+=delta;run.end+=delta;
  if(delta){
   for(let i=index+1;i<spans.length;i++){
    const s=spans[i];s.from+=delta;s.to+=delta;s.start+=delta;s.end+=delta;
   }
   for(const m of decorations)if(m.at>=end){m.at+=delta;m.end+=delta;m.from+=delta;m.to+=delta;}
   for(const c of cells)if(c.from>=end){c.from+=delta;c.to+=delta;}
  }
  return true;
 }
 return {get html(){return html.join('');},get text(){return text;},raw,visible,splice,cells,patchText};
}

export function renderTextTools(){
 const styles=[
  ['bold','加粗 Ctrl+B','<b>B</b>'],['italic','斜体 Ctrl+I','<i>I</i>'],['strike','删除线','<s>S</s>'],['code','行内代码',icon('code',17)]
 ];
 const actions=[
  ['h2','二级标题','标题','heading'],['quote','引用','引用'],['link','添加链接','链接'],
  ['ul','无序列表','无序'],['ol','有序列表','有序'],['task','任务列表','任务'],
  ['table','插入表格','表格'],['-1','减少缩进 Shift+Tab','减少缩进','outdent'],['1','增加缩进 Tab','增加缩进','indent']
 ];
 const button=(key,title,html)=>`<button type="button" ${key==='1'||key==='-1'?'data-text-indent':'data-format'}="${key}" aria-label="${title}" title="${title}">${html}</button>`;
 return `<div class="md-format-tools" role="group" aria-label="文字格式">
  <div class="md-modes"><button type="button" data-md-mode="visual" aria-pressed="true">可视编辑</button><button type="button" data-md-mode="source" aria-pressed="false">Markdown</button></div>
  <div class="md-styles" role="group" aria-label="字符样式">${styles.map(row=>button(...row)).join('')}</div>
  <button type="button" data-format="math" title="Alt + =" aria-keyshortcuts="Alt+=">∑　数学公式</button>
  <div class="md-buttons" role="group" aria-label="段落与插入">${actions.map(([key,title,label,glyph])=>button(key,title,icon(glyph||key,16)+label)).join('')}</div>
  <div class="md-link" hidden><input type="url" placeholder="https://" aria-label="链接地址" maxlength="4096"><button type="button" data-md-apply>应用链接</button></div>
  <label><input type="checkbox" data-smart-text-toggle checked> 智能分段</label>
 </div>`;
}

function format(value,start,end,kind,url){
 const selection=value.slice(start,end),text=selection||'文字';
 const wrap={bold:'**',italic:'*',strike:'~~',code:'`'}[kind];
 const change=(from,to,s,a,b)=>({value:value.slice(0,from)+s+value.slice(to),start:from+a,end:from+b});
 if(wrap){
  const n=wrap.length;
  if(start>=n&&value.slice(start-n,start)===wrap&&value.slice(end,end+n)===wrap)
    return change(start-n,end+n,text,0,text.length);
  if(selection.length>2*n&&selection.startsWith(wrap)&&selection.endsWith(wrap))
    return change(start,end,selection.slice(n,-n),0,selection.length-2*n);
  return change(start,end,wrap+text+wrap,n,n+text.length);
 }
 if(kind==='link')return change(start,end,'['+text+'](<'+url+'>)',1,text.length+1);
 if(kind==='table'){
  const table='\n\n| 标题 | 内容 |\n| --- | --- |\n| 项目 | 说明 |\n';
  return change(end,end,table,4,6);
 }
 const marker={h2:'## ',ul:'- ',ol:'1. ',task:'- [ ] ',quote:'> '}[kind];
 const from=start===0?0:value.lastIndexOf('\n',start-1)+1;
 const next=value.indexOf('\n',end),to=next<0?value.length:next;
 const lines=value.slice(from,to).split('\n');
 const clear=lines.every(line=>line.startsWith(marker));
 const replacement=lines.map((line,i)=>clear?line.slice(marker.length):(kind==='ol'?(i+1)+'. ':marker)+line.replace(prefix,'')).join('\n');
 return change(from,to,replacement,replacement.length,replacement.length);
}

// The article draft layer and presence channel both use UTF-16 source offsets.
// Ranges inside the editable DOM instead address the visible text nodes.
function locate(field,pos,right=false){
 const tree=document.createTreeWalker(field,NodeFilter.SHOW_TEXT);
 let node,last;
 while((node=tree.nextNode())){
  if(pos<node.length||pos===node.length&&!right)return [node,pos];
  pos-=node.length;last=node;
 }
 return last?[last,last.length]:[field,0];
}
function position(field,node,index){
 const range=document.createRange();
 range.selectNodeContents(field);range.setEnd(node,index);
 return range.toString().length;
}
export function mountInlineText(field,{tools,markdown=true,insertPlot}={}){
 const abort=new AbortController(),{signal}=abort;
 const listen=(node,type,fn)=>node?.addEventListener(type,fn,{signal});
 const link=tools?.querySelector('.md-link'),address=link?.querySelector('input');
 const enabled=()=>markdown&&tools?.querySelector('[data-smart-text-toggle]')?.checked!==false;
 const limit=field.maxLength>0?field.maxLength:100000;
 const undo=[],redo=[];
 let value=field.textContent,from=0,to=0,source=!markdown,view,composing=false,before,lastTyped=0,typedEnd=-1;
 field.classList.add('md-edit-surface');field.setAttribute('role','textbox');
 field.setAttribute('aria-multiline','true');
 if(tools)tools.dataset.inlineTools='';
 function render(){
  view=projectMarkdown(value,source);
  field.classList.toggle('md-source',source);
  field.innerHTML=view.html;
  if(!view.text||view.text.endsWith('\n'))field.append(document.createElement('br'));
  for(const button of tools?.querySelectorAll('[data-md-mode]')||[])
   button.setAttribute('aria-pressed',String((button.dataset.mdMode==='source')===source));
 }
 function select(start,end=start,direction='forward'){
  from=Math.max(0,Math.min(start,value.length));to=Math.max(from,Math.min(end,value.length));
  if(document.activeElement!==field||composing)return;
  const a=locate(field,view.visible(from),true),b=from===to?a:locate(field,view.visible(to));
  if(direction==='backward')getSelection().setBaseAndExtent(...b,...a);
  else getSelection().setBaseAndExtent(...a,...b);
 }
 function read(){
  const s=getSelection();
  if(!composing&&s.rangeCount&&field.contains(s.anchorNode)&&field.contains(s.focusNode)){
   const r=s.getRangeAt(0),a=position(field,r.startContainer,r.startOffset);
   const b=r.collapsed?a:position(field,r.endContainer,r.endOffset);
   if(view.visible(from)!==a||view.visible(to)!==b){
    from=view.raw(a);
    to=a===b?from:view.raw(b,'left');
   }
  }
  return {value,start:from,end:to};
 }
 function install(next,notify=true,edit){
  const patched=edit&&view.patchText(edit.start,edit.end,edit.insert,(offset,old,localOffset,line)=>{
   const [node,pos]=locate(field,offset,true);
   if(pos||node.nodeType!==Node.TEXT_NODE)return false;
   // IME commits have already updated the native node. A browser-created
   // wrapper or a change spanning multiple nodes instead needs a fresh DOM.
   if(edit.native)return node.data===line&&node.parentNode.childNodes.length===1&&
    (node.parentNode===field||node.parentNode.classList.contains('md-text'))&&
    field.textContent===view.text.slice(0,offset)+line+view.text.slice(offset+old.length);
   if(node.data!==old)return false;
   node.replaceData(localOffset,edit.end-edit.start,edit.insert);
   return true;
  });
  value=next.value;
  if(patched)select(next.start,next.end);
  else{
   const top=field.scrollTop;
   render();select(next.start,next.end);
   field.scrollTop=top;
  }
  if(notify)field.dispatchEvent(new Event('input',{bubbles:true}));
 }
 function apply(next,{notify=true,typed=false,previous=read(),edit=next.edit}={}){
  if(composing||field.disabled||field.readOnly||field.contentEditable==='false')return;
  if(next.value.length>limit){
   field.setAttribute('aria-invalid','true');
   if(tools){
    let message=tools.querySelector('[role=alert]');
    if(!message){message=document.createElement('div');message.role='alert';tools.append(message);}
    message.textContent='内容超过 '+limit+' 字，未应用本次输入';
   }
   install(previous,false);return;
  }
  field.removeAttribute('aria-invalid');tools?.querySelector('[role=alert]')?.remove();
  const now=performance.now();
  if(!(typed&&lastTyped&&now-lastTyped<600&&previous.start===typedEnd&&previous.start===previous.end)){
   undo.push(previous);if(undo.length>80)undo.shift();
  }
  redo.length=0;lastTyped=typed?now:0;typedEnd=next.end;
  install(next,notify,edit);
 }
 function travel(back){
  const stack=back?undo:redo;
  if(!stack.length||composing||field.disabled||field.readOnly||field.contentEditable==='false')return;
  lastTyped=0;(back?redo:undo).push(read());install(stack.pop());
 }
 function replace(text,start,end,mode='end',options){
  const next=view.splice(start,end,text);
  if(mode==='select'||mode==='start')next.start-=text.length;
  if(mode==='start')next.end=next.start;
  apply(next,{...options,edit:{start,end,insert:text}});
 }
 // Native IME can mutate several text nodes. Commit only the changed visible
 // interval and leave unrelated escapes, URLs and list markers byte-for-byte.
 function changed(){
  const text=field.textContent,old=view.text,prev=before||{value,start:from,end:to};
  if(text===old)return;
  let a=0,b=old.length,c=text.length;
  const anchor=view.visible(prev.start);
  while(a<anchor&&a<c&&text[a]===old[a])a++;
  while(b>a&&c>a&&text[c-1]===old[b-1]){b--;c--;}
  const start=a===anchor?prev.start:view.raw(a);
  const end=b===view.visible(prev.end)?prev.end:b===a?start:view.raw(b,'left');
  const insert=text.slice(a,c);
  return {...view.splice(start,end,insert),edit:{start,end,insert,native:true}};
 }
 Object.defineProperties(field,{
  value:{configurable:true,get:()=>composing?changed()?.value??value:value,set:v=>{
   const next=String(v);if(next===value)return;
   undo.length=redo.length=0;lastTyped=0;
   let start=0,end=value.length,tail=next.length;
   while(start<end&&start<tail&&value[start]===next[start])start++;
   while(end>start&&tail>start&&value[end-1]===next[tail-1]){end--;tail--;}
   install({value:next,start:next.length,end:next.length},false,{start,end,insert:next.slice(start,tail)});
  }},
  selectionStart:{configurable:true,get:()=>read().start},
  selectionEnd:{configurable:true,get:()=>read().end},
  setSelectionRange:{configurable:true,value:select},
  setRangeText:{configurable:true,value:(text,start,end,mode)=>replace(text,start,end,mode,{notify:false})},
  select:{configurable:true,value:()=>select(0,value.length)},
  visibleOffset:{configurable:true,value:pos=>view.visible(pos)}
 });
 render();
 function enter(soft){
  let {start,end}=read();
  // At a visible line end, put the new paragraph after any closing markup.
  if(!source&&start===end){
   const newline=value.indexOf('\n',end),last=newline<0?value.length:newline;
   if(view.visible(last)===view.visible(end))start=end=last;
  }
  if(enabled())apply(continueText(value,start,end,{soft}));
  else replace('\n',start,end);
 }
 function remove(back){
  const {start,end}=read();
  if(start!==end){
   if(view.visible(start)===0&&view.visible(end)===view.text.length)replace('',0,value.length);
   else replace('',start,end);
   return;
  }
  const at=view.visible(start);
  if(back&&at===0||!back&&at===view.text.length){
   if(back&&start)replace('',0,start);
   return;
  }
  const line=value.slice(value.lastIndexOf('\n',start-1)+1,start);
  if(back&&enabled()&&/^[ \t\u3000]+$/.test(line)){apply(indentText(value,start,end,-1));return;}
  if(back&&line&&prefix.exec(line)?.[0]===line){replace('',start-line.length,start);return;}
  // Never split a surrogate pair or a joined emoji.
  const chars=new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(view.text);
  const unit=chars.containing(back?at-1:at);
  if(view.cells.some(cell=>back?cell.from===start:cell.to===start))return;
  if(unit)replace('',view.raw(unit.index),view.raw(unit.index+unit.segment.length,'left'));
 }
 listen(field,'compositionstart',()=>{before=read();composing=true;});
 listen(field,'compositionend',()=>{
  const next=changed();composing=false;
  if(next){
   // The outer compositionend handler merges remote edits after this local commit.
   apply(next,{previous:before,notify:false});
  }else select(from,to);
  before=null;
 });
 listen(field,'beforeinput',e=>{
  if(composing||e.isComposing||!e.cancelable)return;
  before=read();
  switch(e.inputType){
   case 'insertText': if(e.data==null)return;replace(e.data,from,to,'end',{typed:true});break;
   case 'insertParagraph':case 'insertLineBreak': enter(e.inputType==='insertLineBreak');break;
   case 'deleteContentBackward':case 'deleteContentForward':remove(e.inputType==='deleteContentBackward');break;
   case 'historyUndo':case 'historyRedo':travel(e.inputType==='historyUndo');break;
   default:return;
  }
  e.preventDefault();before=null;
 });
 listen(field,'input',e=>{
  if(composing||e.isComposing)return;
  const next=changed();
  if(next)apply(next,{previous:before||{value,start:from,end:to},notify:false});
  before=null;
 });
 listen(field,'paste',e=>{
  if(composing)return;
  if(!e.clipboardData?.types.includes('text/plain')){e.preventDefault();return;}
  e.preventDefault();read();replace(e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n'),from,to);
 });
 listen(field,'drop',e=>e.preventDefault());
 listen(field,'keydown',e=>{
  if(markdown&&!e.isComposing&&!composing&&e.altKey&&!e.ctrlKey&&!e.metaKey&&e.code==='Equal'){
   e.preventDefault();e.stopPropagation();editEquation();return;
  }
  if(composing||e.isComposing||e.defaultPrevented||e.altKey)return;
  const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
  read();
  const cellIndex=!mod&&(key==='tab'||key==='enter')?view.cells.findIndex(cell=>from>=cell.from&&to<=cell.to):-1;
  if(cellIndex>=0){
   const cell=view.cells[cellIndex+(e.shiftKey?-1:1)];
   if(cell)select(cell.from,cell.to);else select(e.shiftKey?value.lastIndexOf('\n',from)+1:(value.indexOf('\n',to)+1||value.length));
  }
  else if(mod&&(key==='z'||key==='y'))travel(key==='z'&&!e.shiftKey);
  else if(mod&&key==='a')select(0,value.length);
  else if(mod&&['b','i'].includes(key)&&markdown)apply(format(value,from,to,key==='b'?'bold':'italic'));
  else if(enabled()&&((!mod&&key==='tab')||(mod&&['[',']'].includes(key))))apply(indentText(value,from,to,e.shiftKey||key==='['?-1:1));
  else if(!mod&&key==='enter')enter(e.shiftKey);
  else return;
  e.preventDefault();
 });
 listen(field,'focusout',read);
 listen(tools,'pointerdown',e=>{
  if(e.target.closest('button')){read();e.preventDefault();}
 });
 function focus(){
  const a=from,b=to;
  field.focus({preventScroll:true});select(a,b);
 }
 function editEquation(index){
  if(composing||field.parentElement.querySelector('dialog[open]'))return;
  openFormulaEditor(field,{...read(),index,insertPlot,apply,focus});
 }
 listen(field,'edit-equation',e=>editEquation(e.detail));
 function closeLink(){link.hidden=true;address.value='';address.setCustomValidity('');focus();}
 function addLink(){
  const url=safeUrl(address.value);
  if(!url){address.setCustomValidity('请输入有效的链接地址');address.reportValidity();return;}
  closeLink();apply(format(value,from,to,'link',url));
 }
 listen(address,'input',()=>address.setCustomValidity(''));
 listen(address,'keydown',e=>{
  if(e.isComposing||!['Enter','Escape'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  if(e.key==='Escape')closeLink();else addLink();
 });
 listen(tools,'click',e=>{
  const button=e.target.closest('button');
  if(!button||composing)return;
  e.preventDefault();e.stopPropagation();
  const {format:kind,mdMode,textIndent}=button.dataset;
  if(kind==='math'){editEquation();return;}
  if(button.hasAttribute('data-md-apply')){addLink();return;}
  read();
  if(kind==='link'){link.hidden=false;address.focus();return;}
  if(link)link.hidden=true;
  focus();
  if(mdMode){source=mdMode==='source';render();select(from,to);}
  else if(textIndent)apply(indentText(value,from,to,Number(textIndent)));
  else if(kind)apply(format(value,from,to,kind));
 });
 return ()=>abort.abort();
}

// Readers have no source field. Account for syntax hidden by the Markdown
// renderer and the line breaks it adds between block-level HTML elements.
const previewOffsets=new WeakMap();
// Resolve the point before replacing the reading layout with the editor.
export function previewCaret(point,preview,block){
 const target=preview.querySelector('.markdown-body,.block-heading,.code-card pre');
 if(!target||!block.content)return;
 const hit=document.caretPositionFromPoint?.(point.clientX,point.clientY);
 const range=!hit&&document.caretRangeFromPoint?.(point.clientX,point.clientY);
 const node=hit?.offsetNode||range?.startContainer;
 if(!node||!target.contains(node))return;
 const at=position(target,node,hit?.offset??range.startOffset);
 return previewRange({range:{start:at,end:at}},target,block,true).range.start;
}
export function previewRange(peer,target,block,fromReader=false){
 if((!fromReader&&peer.range.field!=='content')||!['markdown','callout'].includes(block?.type)||target.matches('textarea,input,[contenteditable]'))return peer;
 const source=block.content||'',rendered=target.textContent;
 let cached=previewOffsets.get(target);
 if(!cached||cached.source!==source||cached.rendered!==rendered){
  const view=projectMarkdown(source);
  let pos=0;
  const positions=[];
  for(let i=0;i<view.text.length;i++){
   const ch=view.text[i];
   if(ch!==rendered[pos]&&!/\s/.test(ch)){
    while(pos<rendered.length&&/\s/.test(rendered[pos]))pos++;
   }
   positions.push(pos);
   if(ch===rendered[pos])pos++;
  }
  positions.push(pos);
  const sourceOffset=(at,bias)=>{
   const i=positions.findIndex(pos=>pos>=at);
   return view.raw(i===-1?view.text.length:i,bias);
  };
  cached={source,rendered,sourceOffset,offset:at=>positions[view.visible(at)]};
  previewOffsets.set(target,cached);
 }
 const {range}=peer;
 if(fromReader)return {...peer,range:{...range,start:cached.sourceOffset(range.start),end:cached.sourceOffset(range.end,'left')}};
 return {...peer,range:{field:range.field,start:cached.offset(range.start),end:cached.offset(range.end)}};
}
