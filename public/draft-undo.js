const equal=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
const maxEntries=30;

/** A short, local history for drafts which have yet to enter project persistence. */
export function createDraftUndo() {
  const past=[],future=[];
  let current=null,lastKey='';
  function reset(value) {past.length=future.length=0;current=value;lastKey='';}
  function record(value,key='') {
    if(equal(current,value))return;
    if(!key||key!==lastKey){past.push(current);if(past.length>maxEntries)past.shift();}
    current=value;lastKey=key;future.length=0;
  }
  function step(redo=false) {
    const source=redo?future:past,dest=redo?past:future;
    if(!source.length)return undefined;
    dest.push(current);current=source.pop();lastKey='';return current;
  }
  // Resolving a delayed preview changes the representation of the same edit.
  return {reset,record,step,replaceCurrent:value=>{current=value;},separate:()=>{lastKey='';}};
}

export function undoShortcut(event) {
  if(event.defaultPrevented||event.isComposing||event.altKey||!(event.ctrlKey||event.metaKey))return '';
  const key=event.key.toLowerCase();
  if(key==='z')return event.shiftKey?'redo':'undo';
  return key==='y'?'redo':'';
}
export function nativeTextUndo(target) {
  return !!target?.closest?.('textarea,input:not([type]),input[type="text"],input[type="search"],input[type="url"],input[type="email"],input[type="number"],[contenteditable]:not([contenteditable="false"])');
}
