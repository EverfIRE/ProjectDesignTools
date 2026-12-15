import {emptyGraph,resolveNameRouter} from './graph.js';
import {isMaterialAssetId} from './material-resource.js';
import {resourceTargetIds} from './resources.js';

// Keep retired formats as opaque project data so restoring a backup does not
// discard already saved media. No source files are loaded or executed.
export const isArchivedRendering = language => ['unreal','unreal-prototype'].includes(language);

export function legacyArchiveKinds(record) {
  const kinds=[];
  if(record?.assetBundle?.assetId||Object.keys(record?.files||{}).length||Object.keys(record?.assets||{}).length)kinds.push('draft');
  if(record?.published?.assetId)kinds.push('published');
  return kinds;
}

function* archiveRecords(project){
  const entries=[...(project.resources||[]),...(project.pages||[]).flatMap(page=>page.blocks||[]),
    ...(project.home?.modules||[]).map(module=>module.block)];
  for(const entry of entries){
    if(entry?.type!=='webgl'||!isArchivedRendering(entry.language))continue;
    let record;
    try{record=JSON.parse(entry.content);}catch{continue;}
    if(record&&typeof record==='object')yield {entry,record};
  }
}

function attachmentFields(record){
  return [[record.assetBundle,'assetId'],[record.published,'assetId'],[record.published,'recordingAssetId']];
}

export function* archivedRenderingAssetIds(project){
  const found=new Set();
  for(const {record} of archiveRecords(project))for(const [container,key] of attachmentFields(record)){
    const value=container?.[key];
    if(isMaterialAssetId(value)&&!found.has(value)){found.add(value);yield value;}
  }
}

export function rewriteArchivedRenderingIds(project,mapping){
  if(!mapping.size)return;
  for(const {entry,record} of archiveRecords(project)){
    let changed=false;
    for(const [container,key] of attachmentFields(record)){
      if(!isMaterialAssetId(container?.[key])||!mapping.has(container[key]))continue;
      container[key]=mapping.get(container[key]);changed=true;
    }
    if(changed)entry.content=JSON.stringify(record);
  }
}

export function projectForRenderPage(project, page) {
  const resourceIds = new Set(resourceTargetIds(page));
  const documentIds = new Set(page.blocks.filter(block => block.type === 'diagram' && block.docId).map(block => block.docId));
  const resourcesById = new Map((project.resources ?? []).map(resource=>[resource.id,resource]));
  for (const id of resourceIds) {
    const resource = resourcesById.get(id);
    if (resource) for (const targetId of resourceTargetIds(resource)) resourceIds.add(targetId);
  }
  if (page.docId) documentIds.add(page.docId);
  const byId = new Map(project.documents.map(document => [document.id, document]));
  for (const id of documentIds) {
    const document = byId.get(id);
    if (document?.mode !== 'graph') continue;
    for (const node of document.graph.nodes) {
      if (!node.nameRouter) continue;
      const target = resolveNameRouter(project.documents, id, node.nameRouter, node.id);
      if (target) documentIds.add(target.document.id);
    }
  }
  const documents = project.documents.filter(document => documentIds.has(document.id));
  if (!documents.length) documents.push({ id: 'doc_export', name: '空白画布', mode: 'graph', source: '', graph: emptyGraph() });
  return { ...project, name: page.title.slice(0, 120), pages: [{ ...page, parentId: null }], home: undefined, documents,
    resources: (project.resources || []).filter(resource => resourceIds.has(resource.id)) };
}
