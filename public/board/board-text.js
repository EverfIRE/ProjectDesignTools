import {GRAPH_FONTS} from '../core/graph-appearance.js';
import {BOARD_TEXT_FIELDS,VISUAL_BOARD_LIMITS as LIMITS} from '../core/visual-board.js';

export const boardFonts = {...GRAPH_FONTS, sans:'Inter, "PingFang SC", "Microsoft YaHei", sans-serif'};
const defaults = {fontFamily:'sans',fontSize:16,fontWeight:400,fontStyle:'normal',textDecoration:'none',textAlign:'left'};
const plain = {...defaults, fontSize:24};
const frame = {...defaults, fontSize:14, fontWeight:600};
const edge = {...defaults, fontSize:14, textAlign:'center'};
const defaultStyle = item => item.kind==='frame' ? frame : item.kind==='edge' ? edge : item.plain ? plain : defaults;
export const textValue = (item,key) => item[key] ?? defaultStyle(item)[key];
export const fontPadding = item => item.plain ? 4 : Math.min(17,Math.floor(item.w/6),Math.floor(item.h/5));
export const fontLineHeight = item => item.kind==='note' ? textValue(item,'fontSize')*1.5 : Math.round(textValue(item,'fontSize')*20/14);

const toggles = {
  bold:['fontWeight',700,400], italic:['fontStyle','italic','normal'],
  underline:['textDecoration','underline','none'], strike:['textDecoration','line-through','none'],
};
const hotkeys = {b:'bold', i:'italic', u:'underline'};
export const fontShortcut = key => Object.hasOwn(hotkeys,key) ? hotkeys[key] : null;

export function boardTextControls() {
  const toggle=(id,caption,icon,key='')=>`<button type="button" data-text-toggle="${id}" class="board-tool" title="${caption}${key?'（Ctrl / ⌘ '+key+'）':''}" aria-label="${caption}" aria-pressed="false">${icon}</button>`;
  return `<div class="board-text-options" role="group" aria-label="文字样式" data-keyboard-owner hidden>
    <select data-text-field="fontFamily" aria-label="字体" title="字体"><option value="" disabled>混合</option><option value="sans">黑体</option><option value="serif">宋体</option><option value="mono">等宽</option></select>
    <input type="number" data-text-field="fontSize" aria-label="字号" title="字号（像素）" min="${LIMITS.minFontSize}" max="${LIMITS.maxFontSize}" step="1" placeholder="混合">
    ${toggle('bold','加粗','<b>B</b>','B')}${toggle('italic','斜体','<i>I</i>','I')}${toggle('underline','下划线','<u>U</u>','U')}${toggle('strike','删除线','<s>S</s>')}
    <select data-text-field="textAlign" aria-label="文字对齐" title="文字对齐"><option value="" disabled>混合</option><option value="left">居左</option><option value="center">居中</option><option value="right">居右</option></select>
    <input type="color" data-text-field="textColor" aria-label="文字颜色" title="文字颜色">
    <button type="button" data-text-reset class="board-tool" title="清除文字格式" aria-label="清除文字格式">T<sub>×</sub></button>
  </div>`;
}

// Set only the requested field. Concurrent, unrelated formatting and content
// edits can then use the normal per-field board merge and undo rules.
export function formatBoardText(item,key,value) {
  const next={...item};
  if (key==='reset') {
    if(!BOARD_TEXT_FIELDS.some(field=>Object.hasOwn(item,field)))return item;
    for (const field of BOARD_TEXT_FIELDS) delete next[field];
  } else {
    if (textValue(item,key)===value) return item;
    if (value===defaultStyle(item)[key]) delete next[key];
    else next[key]=value;
    if (key==='fontSize' && item.kind!=='edge') {
      // Keep at least one full glyph and line visible even on a small card.
      const pad=item.kind==='frame'?12:item.plain?4:17;
      next.w=Math.max(item.w,value+2*pad);
      next.h=Math.max(item.h,Math.ceil(fontLineHeight(next))+2*pad);
    }
  }
  return next;
}

export function bindBoardText(panel,{targets,apply,ink,focusEditor}) {
  const fields=[...panel.querySelectorAll('[data-text-field]')];
  const buttons=[...panel.querySelectorAll('[data-text-toggle]')];
  const enabled=(el,key,on)=>key==='fontWeight'?textValue(el,key)>=600:textValue(el,key)===on;
  function toggle(name) {
    const [key,on,off]=toggles[name];
    apply(key,targets().every(el=>enabled(el,key,on))?off:on);
  }
  panel.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-text-reset')) apply('reset');
    else toggle(button.dataset.textToggle);
    focusEditor();
  });
  panel.addEventListener('change',event=>{
    const input=event.target,key=input.dataset.textField;
    if (!key) return;
    if (key==='fontSize' && (!input.value||!input.validity.valid)) {
      input.value=input.dataset.current;
      return;
    }
    apply(key,key==='fontSize'?input.valueAsNumber:input.value);
    if (key!=='fontSize') focusEditor();
  });
  panel.addEventListener('keydown',event=>{
    if (event.isComposing || event.target.type!=='number' || !['Enter','Escape'].includes(event.key)) return;
    event.preventDefault();
    if (event.key==='Enter'&&!event.target.reportValidity())return;
    if (event.key==='Escape') event.target.value=event.target.dataset.current;
    focusEditor();
  });
  function update(items) {
    panel.hidden=!items.length;
    if (!items.length) return;
    for (const field of fields) {
      const key=field.dataset.textField;
      const valueOf=el=>key==='textColor'?ink(el):textValue(el,key);
      const value=valueOf(items[0]),mixed=items.some(el=>valueOf(el)!==value);
      const current=mixed&&key!=='textColor'?'':String(value);
      if (field.dataset.current!==current) field.dataset.current=current;
      if (field!==document.activeElement && field.value!==current) field.value=current;
      if (key==='textColor') field.classList.toggle('mixed',mixed);
    }
    for (const button of buttons) {
      const [key,on]=toggles[button.dataset.textToggle];
      const active=enabled(items[0],key,on);
      const state=items.some(el=>enabled(el,key,on)!==active)?'mixed':String(active);
      if(button.getAttribute('aria-pressed')!==state)button.setAttribute('aria-pressed',state);
    }
  }
  return {update,toggle};
}
