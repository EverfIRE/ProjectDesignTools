// Text-only editing helpers: keep the stored Markdown portable and old content untouched.
const paragraphStep='\u3000\u3000';
const listPattern=/^([ \t]*)([-+*]|\d+[.)])([ \t]+)(?:\[([ xX])\][ \t]+)?(.*)$/;
const lineStart=(value,at)=>at===0?0:value.lastIndexOf('\n',at-1)+1;
function listStep(value,offset,list,direction){
 const width=text=>text.replace(/\t/g,'    ').length,current=width(list[1]);
 for(const previous of value.slice(0,offset).split('\n').reverse()){
  if(!previous.trim())continue;
  const parent=listPattern.exec(previous);if(!parent)break;
  const indentation=width(parent[1]);
  if(direction<0&&indentation<current)return current-indentation;
  if(direction>0&&indentation===current)return parent[2].length+1;
 }
 return /^\d/.test(list[2])?list[2].length+1:2;
}
function fencedAt(value,offset){
 let fence=null;
 for(const line of value.slice(0,offset).split('\n')){
  const match=/^ {0,3}(`{3,}|~{3,})/.exec(line);if(!match)continue;
  if(!fence)fence=match[1];else if(match[1][0]===fence[0]&&match[1].length>=fence.length)fence=null;
 }
 return !!fence;
}
const edit=(value,from,to,insert,start=from+insert.length,end=start)=>({value:value.slice(0,from)+insert+value.slice(to),start,end});
export function indentText(value,start,end,direction=1){
 const from=lineStart(value,start);
 const last=end>start&&value[end-1]==='\n'?end-1:end;
 const next=value.indexOf('\n',last),to=next<0?value.length:next;
 const lines=value.slice(from,to).split('\n');let offset=from,firstDelta=0,totalDelta=0;
 const output=lines.map((line,i)=>{
  const list=listPattern.exec(line),code=fencedAt(value,offset);
  let step=paragraphStep;
  if(list)step=' '.repeat(listStep(value,offset,list,direction));
  if(code)step='  ';
  let changed=line;
  if(direction>0){if(line.trim()||lines.length===1)changed=step+line;}
  else if(line.startsWith(paragraphStep))changed=line.slice(2);
  else if(line[0]==='\u3000'||line[0]==='\t')changed=line.slice(1);
  else changed=line.slice(Math.min(/^ */.exec(line)[0].length,step===paragraphStep?2:step.length));
  const delta=changed.length-line.length;if(i===0)firstDelta=delta;totalDelta+=delta;offset+=line.length+1;return changed;
 }).join('\n');
 return edit(value,from,to,output,Math.max(from,start+firstDelta),Math.max(from,end+totalDelta));
}
export function continueText(value,start,end,{soft=false}={}){
 const from=lineStart(value,start),line=value.slice(from,start);
 const leading=/^[ \t\u3000]*/.exec(line)[0];
 if(fencedAt(value,start))return edit(value,start,end,'\n'+leading);
 const list=listPattern.exec(line);
 if(list){
  if(!list[5].trim()&&!soft)return edit(value,from,end,'');
  if(soft)return edit(value,start,end,'  \n'+list[1]+' '.repeat(list[2].length+1));
  const marker=/^\d/.test(list[2])?String(Number.parseInt(list[2],10)+1)+list[2].at(-1):list[2];
  return edit(value,start,end,`\n${list[1]}${marker} ${list[4]!==undefined?'[ ] ':''}`);
 }
 const quote=/^([ \t]*> ?)(.*)$/.exec(line);
 if(quote)return quote[2].trim()?edit(value,start,end,'\n'+quote[1]):edit(value,from,end,'');
 if(soft)return edit(value,start,end,'  \n'+leading);
 if(!line.trim())return edit(value,start,end,'\n');
 // An Enter creates a paragraph; Shift+Enter creates a line break within it.
 const indentation=/^#{1,6} /.test(line)?'':leading;
 return edit(value,start,end,'\n\n'+indentation);
}
export function mountSmartText(panel){
 const input=panel.querySelector('[data-smart-text]');if(!input||input.dataset.smartMounted)return;
 input.dataset.smartMounted='true';
 const enabled=()=>panel.querySelector('[data-smart-text-toggle]')?.checked!==false;
 function apply(result){
  if(input.readOnly||input.disabled||input.wikiComposing)return;
  if(input.maxLength>0&&result.value.length>input.maxLength)return;
  if(result.value===input.value)return;
  // Replace the minimal changed span, retaining the rest of the input and caret.
  let from=0,oldTo=input.value.length,newTo=result.value.length;
  while(from<oldTo&&from<newTo&&input.value[from]===result.value[from])from++;
  while(oldTo>from&&newTo>from&&input.value[oldTo-1]===result.value[newTo-1]){oldTo--;newTo--;}
  input.focus({preventScroll:true});input.setSelectionRange(from,oldTo);
  const text=result.value.slice(from,newTo);
  let inserted=false;
  // Chromium's editing command keeps these programmatic edits in native undo history.
  if(typeof document.execCommand==='function')try{inserted=document.execCommand('insertText',false,text);}catch{}
  if(!inserted){input.setRangeText(text,from,oldTo,'end');input.dispatchEvent(new Event('input',{bubbles:true}));}
  input.setSelectionRange(result.start,result.end);
 }
 const indent=direction=>apply(indentText(input.value,input.selectionStart,input.selectionEnd,direction));
 panel.querySelectorAll('[data-text-indent]').forEach(button=>{
  button.addEventListener('pointerdown',event=>event.preventDefault());
  button.addEventListener('click',event=>{event.preventDefault();indent(Number(button.dataset.textIndent));});
 });
 input.addEventListener('keydown',event=>{
  if(event.isComposing||input.wikiComposing||!enabled()||event.defaultPrevented)return;
  const mod=event.ctrlKey||event.metaKey;
  if(event.key==='Tab'&&!mod&&!event.altKey){event.preventDefault();indent(event.shiftKey?-1:1);}
  else if(mod&&!event.altKey&&['[',']'].includes(event.key)){event.preventDefault();indent(event.key==='['?-1:1);}
  else if(event.key==='Enter'&&!mod&&!event.altKey){event.preventDefault();apply(continueText(input.value,input.selectionStart,input.selectionEnd,{soft:event.shiftKey}));}
  else if(event.key==='Backspace'&&!mod&&!event.altKey&&input.selectionStart===input.selectionEnd){
   const start=lineStart(input.value,input.selectionStart);
   if(input.selectionStart>start&&/^[ \t\u3000]+$/.test(input.value.slice(start,input.selectionStart))){event.preventDefault();indent(-1);}
  }
 });
}
