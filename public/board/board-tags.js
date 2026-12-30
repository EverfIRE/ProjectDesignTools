import {boardTagCounts,boardTags,VISUAL_BOARD_LIMITS} from '../core/visual-board.js';
import {tagKey} from '../core/page-tags.js';

// Edit only the requested tag. Multiple selected objects can have different
// tags, and new tags may arrive from a collaborator while the form is open.
export function updateBoardTags(elements,selected,tag,remove=false) {
  const [name] = boardTags([tag]);
  const key = tagKey(name);
  let changed = false;
  const next = elements.map(item=>{
    if (!selected.has(item.id)) return item;
    const {tags=[],...rest} = item;
    if (tags.some(value=>tagKey(value)===key) !== remove) return item;
    changed = true;
    if (!remove) return {...rest,tags:boardTags([...tags,name])};
    return tags.length === 1 ? rest : {...rest,tags:tags.filter(value=>tagKey(value) !== key)};
  });
  return changed ? next : elements;
}

export function bindBoardTags(form,button,{state,canEdit,change,close,onError}) {
  const input = form.querySelector('input'), list = form.querySelector('.board-tag-list');
  const caption = button.querySelector('span');
  input.maxLength = VISUAL_BOARD_LIMITS.tagLength;
  let lastBoard, lastSelection, counts;
  function edit(tag,remove=false) {
    if (!canEdit() || form.hidden) return;
    const {board,selected} = state();
    try {
      change(updateBoardTags(board.elements,selected,tag,remove));
      if (!remove) input.value = '';
    } catch (error) { onError(error.message); }
    input.focus({preventScroll:true});
  }
  form.onsubmit = event=>{event.preventDefault(); edit(input.value);};
  form.onkeydown = event=>{
    if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); close(); }
  };
  function chips(size) {
    list.replaceChildren();
    const entries = counts.values();
    function more() {
      for (let i=0;i<48;i++) {
        const next = entries.next();
        if (next.done) return;
        const {tag:name,count} = next.value;
        const chip = document.createElement('button');
        chip.className = 'board-tool'; chip.type = 'button';
        chip.textContent = name + (count === size ? '' : ` ${count}/${size}`) + ' ×';
        chip.title = `从 ${count} 个对象移除标签「${name}」`;
        chip.setAttribute('aria-label',chip.title);
        chip.onclick = ()=>edit(name,true);
        list.append(chip);
      }
      if (list.childElementCount >= counts.size) return;
      const expand = document.createElement('button');
      expand.type = 'button'; expand.textContent = '显示更多';
      expand.onclick = ()=>{expand.remove();more();};
      list.append(expand);
    }
    more();
  }
  return {
    toggle(open) {
      form.hidden = !open;
      if (open) { lastBoard = null; input.value = ''; input.focus({preventScroll:true}); }
    },
    update(items,view,context) {
      const {board,selected} = state();
      if (lastBoard !== board || lastSelection !== selected) {
        lastBoard = board; lastSelection = selected;
        counts = boardTagCounts(items);
        caption.textContent = counts.size ? '标签 '+counts.size : '标签';
        button.title = counts.size ? [...counts.values()].slice(0,8).map(entry=>entry.tag).join('、') : '添加标签';
        if (!form.hidden) chips(items.length);
      }
      if (form.hidden) return;
      const anchor = button.getBoundingClientRect(), bounds = view.getBoundingClientRect();
      const left = anchor.left-bounds.left+(anchor.width-form.offsetWidth)/2;
      const above = context.offsetTop-form.offsetHeight-6, below = context.offsetTop+context.offsetHeight+6;
      const top = above >= 6 && (below+form.offsetHeight+6 > view.clientHeight || context.offsetTop > 120)
        ? above : below;
      form.style.left = Math.max(6,Math.min(left,view.clientWidth-form.offsetWidth-6))+'px';
      form.style.top = Math.max(6,Math.min(top,view.clientHeight-form.offsetHeight-6))+'px';
    },
  };
}
