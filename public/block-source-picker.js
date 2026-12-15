import {collectProjectResources} from './core/resource-index.js';
import {RESOURCE_BLOCK_TYPES} from './core/wiki.js';
import {esc,icon} from './wiki-ui.js';

export const blockSourceKind=type=>type==='diagram'?'graph':type;

export function availableBlockSources(project,block){
  const kind=blockSourceKind(block.type);
  return collectProjectResources(project).filter(item=>item.kind===kind&&
    (kind==='graph'?Boolean(item.docId):Boolean(item.resourceId)||item.blockId!==block.id));
}

export function renderBlockSourcePicker(block,project,{moduleId='',disabled=false}={}){
  if(!RESOURCE_BLOCK_TYPES.includes(block.type))return '';
  const records=availableBlockSources(project,block);
  const current=records.find(item=>block.docId&&item.docId===block.docId||block.resourceId&&item.resourceId===block.resourceId);
  const unavailable=disabled?' disabled':'';
  return `<form class="component-source-picker" data-block-source="${esc(block.id)}" data-source-module="${esc(moduleId)}">
    <label class="field"><span>资料来源</span><select name="source" required${unavailable}>
      <option value="">${records.length?'选择现有资料':'暂无可引用的资料'}</option>
      ${records.map(item=>`<option value="${esc(item.id)}"${item===current?' selected':''}>${esc(item.title)}${item.resourceId||item.docId?'':` · ${esc(item.location)}`}</option>`).join('')}
    </select></label>
    <div class="component-source-actions"><button type="submit" class="button outline small"${disabled||!records.length?' disabled':''}>引用资料</button>
    <button type="button" class="button primary small" data-create-block-source${unavailable}>${icon('plus',13)} 新建资料</button></div>
  </form>`;
}

