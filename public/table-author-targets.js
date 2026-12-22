// Scope by placement as well as sheet/table. A1 and generated record/field
// IDs are routinely reused across both adjacent blocks and inactive tabs.
const grids='table[data-author-sheet],table[data-author-table]';
const prefix=/^(?:block|module):[^:]+:/;
const isGridKey=key=>/^(?:sheet|table):/.test(key.replace(prefix,''));

export function tableAuthorTargets(refresh) {
  let observer,frame;
  function clear() {
    observer?.disconnect();
    observer=undefined;
    cancelAnimationFrame(frame);
    frame=undefined;
  }
  function watch(root) {
    if(observer)return;
    // Sheet virtualization, filters and view switches can change the cells
    // without changing the project. Observe only while its panel is open.
    observer=new MutationObserver(changes=>{
      if(frame)return;
      const surfaces=grids+',[data-detail-fullscreen]';
      const grid=node=>node.matches?.(surfaces)||node.querySelector?.(surfaces);
      const changed=changes.some(change=>change.type==='attributes'
        ?change.attributeName==='data-detail-fullscreen'||grid(change.target)
        :[...change.addedNodes,...change.removedNodes].some(grid));
      if(changed)frame=requestAnimationFrame(()=>{frame=undefined;refresh();});
    });
    observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','data-detail-fullscreen']});
  }
  function prepare(root,rows) {
    if(!root||!rows.some(row=>isGridKey(row.key))){clear();return rows;}
    watch(root);
    const cells=new Map();
    for(const grid of root.querySelectorAll(grids)){
      if(grid.closest('dialog')!==root.closest('dialog')||!grid.getClientRects().length||
        grid.closest('[hidden],.sd-panel,.sd-record-detail')||
        grid.closest('.sd-editor')?.querySelector('[data-detail-fullscreen]'))continue;
      const module=grid.closest('[data-home-module]'),block=grid.closest('.wiki-block[data-block]');
      const placement=module?'module:'+module.dataset.homeModule:block?'block:'+block.dataset.block:'';
      const base=placement+'|';
      if(grid.dataset.authorSheet){
        for(const cell of grid.querySelectorAll('td[data-cell]'))
          cells.set(base+'sheet:'+grid.dataset.authorSheet+':'+cell.dataset.cell,cell);
      }else{
        for(const row of grid.querySelectorAll('tr[data-record-row]')){
          const record=base+'table:'+grid.dataset.authorTable+':'+row.dataset.recordRow+':';
          for(const cell of row.querySelectorAll(':scope > td[data-grid-field-id]'))
            cells.set(record+cell.dataset.gridFieldId,cell);
        }
      }
    }
    for(const row of rows)if(isGridKey(row.key)){
      row.tableTarget=cells.get((row.host||'')+'|'+row.key.replace(prefix,''));
      row.selectable=!!row.tableTarget;
    }
    return rows;
  }
  return {prepare,clear};
}
