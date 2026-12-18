import {renderPageIcon,pageIconText} from './page-icon.js';
import {pageIconImage} from './core/page-icon.js';
import {renderBlock} from './wiki-content.js';
import {displayPageSummary} from './wiki-copy.js';

const editorPanels=new WeakMap();
// Keep responsive panel preferences through ordinary renders; selecting a new block opens it.
export function mountEditorPanel(root){
 const panel=root.querySelector('[data-editor-panel]');
 if(!panel){editorPanels.delete(root);return;}
 const button=panel.querySelector('.editor-panel-toggle');
 const key=JSON.stringify([panel.dataset.editorPanel,panel.dataset.editorBlock]);
 const previous=editorPanels.get(root);
 const state={key,expanded:previous?.key===key?previous.expanded:!!panel.dataset.editorBlock};
 const setExpanded=expanded=>{
  state.expanded=expanded;panel.dataset.expanded=String(expanded);
  button.setAttribute('aria-expanded',String(expanded));
  button.querySelector('span').textContent=expanded?'收起编辑面板':'展开编辑面板';
 };
 state.setExpanded=setExpanded;
 button.addEventListener('click',()=>setExpanded(!state.expanded));
 editorPanels.set(root,state);setExpanded(state.expanded);
}
export function setEditorPanelExpanded(root,expanded){const state=editorPanels.get(root);if(!state)return null;state.setExpanded(!!expanded);return state.expanded;}
export function getEditorPanelExpanded(root){return editorPanels.get(root)?.expanded??null;}

// Project local text onto the reading model without changing acknowledged data.
export function projectPageDrafts(page,drafts={}){
 const preview={...page,blocks:page.blocks.map(block=>({...block}))};
 for(const draft of Object.values(drafts)){
  if(draft.pageId!==page.id)continue;
  const target=draft.blockId?preview.blocks.find(block=>block.id===draft.blockId):preview;
  if(target&&Object.hasOwn(target,draft.field)&&!['id','blocks','__proto__','constructor','prototype'].includes(draft.field))target[draft.field]=draft.value;
 }
 return preview;
}

function replaceBody(body,html,{keepDiagram=false}={}){
 const next=document.createElement('template');next.innerHTML=html;
 const media=[...body.querySelectorAll('img,video')];
 for(const fresh of next.content.querySelectorAll('img,video')){
  const index=media.findIndex(old=>old.tagName===fresh.tagName&&old.getAttribute('src')===fresh.getAttribute('src'));
  if(index<0)continue;
  const old=media.splice(index,1)[0];
  for(const name of ['alt','aria-label','data-lightbox']){if(fresh.hasAttribute(name))old.setAttribute(name,fresh.getAttribute(name));else old.removeAttribute(name);}
  fresh.replaceWith(old);
 }
 const pdf=body.querySelector('[data-pdf-url]'),freshPdf=next.content.querySelector('[data-pdf-url]');
 if(pdf&&freshPdf&&pdf.dataset.pdfUrl===freshPdf.dataset.pdfUrl)freshPdf.replaceWith(pdf);
 const model=body.querySelector('[data-model-url]'),freshModel=next.content.querySelector('[data-model-url]');
 if(model&&freshModel&&model.dataset.modelUrl===freshModel.dataset.modelUrl)freshModel.replaceWith(model);
 if(keepDiagram){
  const old=body.querySelector('.embedded-graph,.mermaid-output');
  const fresh=next.content.querySelector('.embedded-graph,pre.wiki-mermaid');
  if(old&&fresh)fresh.replaceWith(old);
 }
 body.replaceChildren(next.content);
}

// Refresh only rendered content. Inspector inputs, their caret and composition stay mounted.
export function refreshArticlePreview(root,page,project,drafts,target,section,original){
 if(!page||!target||target.pageId!==page.id)return null;
 if(target.blockId){
  const source=original??page.blocks.find(item=>item.id===target.blockId);
  if(!source)return null;
  const [block]=projectPageDrafts({id:page.id,blocks:[source]},drafts).blocks;
  if(!section)section=[...root.querySelectorAll('.wiki-block')].find(item=>item.dataset.block===target.blockId);
  const body=section?.querySelector(':scope > .block-content');
  if(!block||!body||body.querySelector('textarea.wiki-inline-caption, .model-review[open]'))return null;
  replaceBody(body,renderBlock(block,project,{prefix:page.id,editCaption:!!section.closest('.article-layout.editing'),editable:['markdown','callout','diagram','pdf','model'].includes(block.type)}).html,{keepDiagram:block.type==='diagram'&&!['content','docId'].includes(target.field)});
  return body;
 }
 const header=root.querySelector('.article-header');if(!header)return null;
 const preview=projectPageDrafts(page,drafts);
 header.querySelector('.article-title').textContent=preview.title;
 const iconElement=header.querySelector('.article-icon');
 if(pageIconImage(preview.icon))iconElement.innerHTML=renderPageIcon(preview.icon);else iconElement.textContent=pageIconText(preview.icon);
 const summary=displayPageSummary(preview);let summaryElement=header.querySelector('.article-summary');
 if(summary){
  if(!summaryElement){summaryElement=document.createElement('p');summaryElement.className='article-summary';header.querySelector('.article-tags').before(summaryElement);}
  summaryElement.textContent=summary;
  if(header.closest('.editing')){
   summaryElement.dataset.inlinePageField='summary';
   summaryElement.tabIndex=0;
   summaryElement.title='双击或按 Enter 编辑摘要';
  }
 }else summaryElement?.remove();
 return header;
}
