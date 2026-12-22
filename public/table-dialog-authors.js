import {tableAuthorTargets} from './table-author-targets.js';
import {mountAuthorPanel} from './author-panel.js';
import {authorRows} from './core/document-authors.js';
import {captureResourceSession,matchesResourceSession} from './resource-actions.js';

// A modal makes the wiki toolbar inert. Read only its saved source, never the
// editor's unsaved values, another block on the page, or a replacement session.
export function mountTableDialogAuthors(dialog,{session,resourceId,pageId,homeModuleId,blockId},type) {
  if (!session) return;
  const origin=captureResourceSession(session);
  const toolbar=dialog.querySelector('.sd-top-actions,.ws-editor-header > div:last-child');
  if (!toolbar) return;
  const rows=()=>{
    if(session.blocked||!matchesResourceSession(session,origin))return [];
    const project=session.authoritative??session.project;
    if(!project||project.id!==origin.projectId)return [];
    if(resourceId){
      const resource=project.resources?.find(item=>item.id===resourceId&&item.type===type);
      return resource?authorRows(resource,'resource'):[];
    }
    const module=homeModuleId&&project.home?.modules.find(item=>item.id===homeModuleId);
    const page=!homeModuleId&&project.pages.find(item=>item.id===pageId&&!item.archived);
    const block=module?.block||page?.blocks.find(item=>item.id===blockId);
    if(!block||block.id!==blockId||block.type!==type||block.resourceId)return [];
    const prefix=module?'module:'+homeModuleId+':':'block:'+blockId+':';
    const owner=module?{modules:[module],paragraphAuthors:project.home.paragraphAuthors}
      :{blocks:[block],paragraphAuthors:page.paragraphAuthors};
    return authorRows(owner,module?'home':'page').filter(row=>row.key.startsWith(prefix));
  };
  const tables=tableAuthorTargets(()=>panel.refresh());
  let timer,highlight;
  function reset(){
    tables.clear();
    clearTimeout(timer);
    highlight?.classList.remove('author-located');
    highlight=null;
  }
  const panel=mountAuthorPanel(toolbar,{
    savedOnly:()=>true,
    rows:()=>tables.prepare(dialog,rows().map(row=>({...row,selectable:false}))),
    decorate:(_,open)=>{if(!open)reset();},
    select({tableTarget:cell}){
      if(!cell?.isConnected)return;
      clearTimeout(timer);
      highlight?.classList.remove('author-located');
      highlight=cell;
      cell.classList.add('author-located');
      cell.scrollIntoView({block:'center',inline:'nearest'});
      timer=setTimeout(()=>cell.classList.remove('author-located'),1800);
    },
  });
  const button=toolbar.querySelector('.author-toggle');
  toolbar.prepend(button);
  const stop=session.observeCollaboration?.({onChange:panel.refresh});
  // Fullscreen details hide the smart-table toolbar and rebuild their header
  // on record navigation. Move the existing control instead of duplicating it.
  const details=dialog.querySelector('.sd-detail-host');
  let observer;
  if(details){
    observer=new MutationObserver(()=>{
      const header=details.querySelector('[data-detail-fullscreen] > header');
      if(button.parentElement!==(header||toolbar)){
        if(header)header.querySelector('h3').after(button);
        else toolbar.prepend(button);
      }
    });
    observer.observe(details,{childList:true,subtree:true,attributes:true,attributeFilter:['data-detail-fullscreen']});
  }
  return ()=>{stop?.();observer?.disconnect();panel.destroy();};
}
