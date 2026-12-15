import { applyOperations, LIMITS } from './operations.js';
import { makeId } from './graph.js';
import { createPage, createBlock } from './wiki.js';

/** Pure import planning. The UI and automation commands commit this same atomic batch. */
export function prepareMindmapImport(project, parsed, { targetDocumentId, position, pageTitle } = {}) {
  if (!parsed || !Array.isArray(parsed.documents) || !parsed.documents.length) throw new Error('没有可导入的脑图');
  if (parsed.documents.length > LIMITS.documents) throw new Error('脑图文档数量超过上限');
  if (position && (!Number.isFinite(position.x) || !Number.isFinite(position.y))) throw new Error('粘贴位置必须是有效坐标');
  if (position && !targetDocumentId) throw new Error('指定粘贴位置时需要选择目标图表');
  if (pageTitle !== undefined && (typeof pageTitle !== 'string' || !pageTitle.trim() || pageTitle.length > LIMITS.pageTitle)) throw new Error('导入页面标题不能为空或超过 160 个字符');
  if (pageTitle !== undefined && targetDocumentId) throw new Error('创建导入页面需要添加新图表，不能同时合并到现有画布');
  const used = new Set(project.documents.flatMap(d => [d.id, ...d.graph.nodes.map(n => n.id), ...d.graph.edges.map(e => e.id), ...d.graph.groups.map(g => g.id)]));
  const fresh = prefix => { let id; do { id = makeId(prefix); } while (used.has(id)); used.add(id); return id; };
  const mapping=new Map();
  const incoming=parsed.documents.map(document=>{
    if(document.mode!=='graph'||!document.graph||!Array.isArray(document.graph.nodes)||!Array.isArray(document.graph.edges)||!Array.isArray(document.graph.groups))throw new Error('导入内容必须是有效的图形文档');
    const mapped={id:targetDocumentId||fresh('doc'),nodes:new Map(document.graph.nodes.map(node=>[node.id,fresh('n')]))};
    if(document.id&&!mapping.has(document.id))mapping.set(document.id,mapped);
    return {document,mapped};
  });
  const documents=incoming.map(({document,mapped})=>{
    const graph=structuredClone(document.graph),ids=mapped.nodes;
    const groupIds=new Map(graph.groups.map(group=>[group.id,fresh('g')]));
    graph.nodes=graph.nodes.map(node=>{
      const route=node.nameRouter,target=route&&(route.docId?mapping.get(route.docId):mapped);
      const nodeId=target?.nodes.get(route.nodeId);
      const nameRouter=nodeId?{...route,nodeId}:null;
      if(nameRouter){
        if(mapped.id===target.id)delete nameRouter.docId;
        else nameRouter.docId=target.id;
      }
      const anchor=node.note?.anchor,mappedAnchor=anchor&&(anchor.kind==='node'?ids:groupIds).get(anchor.id);
      const note=node.note?{style:node.note.style,...(mappedAnchor?{anchor:{kind:anchor.kind,id:mappedAnchor}}:{})}:node.note;
      return {...node,id:ids.get(node.id),...(nameRouter?{nameRouter}:{}),...(Object.hasOwn(node,'note')?{note}:{})};
    });
    graph.edges = graph.edges.map(edge => ({ ...edge, id: fresh('e'), source: ids.get(edge.source), target: ids.get(edge.target) }));
    graph.groups = graph.groups.map(group => ({ ...group, id: groupIds.get(group.id),
      ...(group.parentId?{parentId:groupIds.get(group.parentId)}:{}),nodeIds: group.nodeIds.map(id => ids.get(id)) }));
    return { id: mapped.id, name: document.name, mode: 'graph', source: '', graph };
  });
  let ops, documentIds;
  const nodeIds = documents.flatMap(d => d.graph.nodes.map(n => n.id));
  const edgeIds = documents.flatMap(d => d.graph.edges.map(e => e.id));
  if (targetDocumentId) {
    if (documents.length !== 1) throw new Error('当前图表一次只能粘贴一张脑图；多画布文件请作为新图表导入');
    const target = project.documents.find(document => document.id === targetDocumentId);
    if (!target) throw new Error('目标图表不存在');
    if (target.mode !== 'graph') throw new Error('当前图表处于源码模式，请在图形画布中粘贴脑图');
    const incoming = documents[0].graph;
    if (position && incoming.nodes.length) {
      const left = Math.min(...incoming.nodes.map(n => n.x)), right = Math.max(...incoming.nodes.map(n => n.x + n.width));
      const top = Math.min(...incoming.nodes.map(n => n.y)), bottom = Math.max(...incoming.nodes.map(n => n.y + n.height));
      const dx = position.x - (left + right) / 2, dy = position.y - (top + bottom) / 2;
      incoming.nodes = incoming.nodes.map(node => ({ ...node, x: node.x + dx, y: node.y + dy }));
      incoming.groups = incoming.groups.map(group=>group.frame
        ?{...group,frame:{...group.frame,x:group.frame.x+dx,y:group.frame.y+dy}}:group);
    }
    const graph = structuredClone(target.graph);
    graph.nodes.push(...incoming.nodes);graph.edges.push(...incoming.edges);graph.groups.push(...incoming.groups);
    ops = [{ kind: 'graph:replace', docId: target.id, graph }];
    documentIds = [target.id];
  } else {
    ops = documents.map(document => ({ kind: 'doc:add', document }));
    documentIds = documents.map(document => document.id);
  }
  const pages = pageTitle === undefined ? [] : [createPage(pageTitle, {id:fresh('page'),icon:'🧠',blocks:documents.flatMap(document=>[
    ...(documents.length>1?[createBlock('heading',{id:fresh('b'),content:document.name})]:[]),
    createBlock('diagram',{id:fresh('b'),docId:document.id}),
  ])})];
  ops.push(...pages.map(page=>({kind:'page:add',page})));
  // The shared validator enforces graph integrity, project capacity and transport size before any write.
  applyOperations(project, ops);
  return { ops, documents, pages, result: { documentIds, nodeIds, edgeIds, pageIds:pages.map(page=>page.id), warnings: structuredClone(parsed.warnings ?? []) } };
}
