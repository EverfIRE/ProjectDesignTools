import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function chooseButtonAction(type) {
  const trigger = document.querySelector('[data-button-flow-choice]:not([hidden])');
  const item = (menu, value) => document.querySelector(`[role="menu"][aria-label="${menu}"] [data-menu-choice="${value}"]`);
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
  const directAction = item('执行操作', type ?? '');
  if (directAction) { directAction.click(); return; }
  item('执行操作', 'automation').click();
  const quickAction = item('自动化任务', type);
  if (quickAction) quickAction.click();
  else {
    item('自动化任务', 'more').click();
    item('添加操作', type).click();
  }
}

export async function hostSmartDocument() {
  const root = path.resolve('public');
  const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/smart-document-editor.css"><style>body{margin:0;font:14px Arial}#app{height:100vh}</style><div id="app"></div><div id="reader"></div><script type="module">
import {mountSmartDocumentEditor} from '/smart-document-editor.js';
import {renderSmartDocument,mountSmartDocumentViews} from '/smart-document-view.js';
window.sample={version:1,activeTableId:'t',tables:[{id:'t',title:'项目任务',fields:[{id:'title',title:'任务',type:'text',required:true},{id:'status',title:'状态',type:'select',options:['待办','完成']},{id:'amount',title:'数量',type:'number'},{id:'start',title:'开始日期',type:'date'},{id:'end',title:'结束日期',type:'date'}],records:[{id:'a',values:{title:'第一条',status:'待办',amount:2,start:'2026-11-06',end:'2026-11-08'}},{id:'b',values:{title:'第二条',status:'完成',amount:5,start:'2026-11-08',end:'2026-11-10'}}],views:['grid','kanban','calendar','gantt','gallery','form'].map(type=>({id:type,title:({grid:'表格',kanban:'看板',calendar:'日历',gantt:'甘特',gallery:'画册',form:'表单'})[type],type,options:{titleFieldId:'title',groupFieldId:'status',dateFieldId:'start',startFieldId:'start',endFieldId:'end'}}))}]};
window.persisted=[];window.fail=false;
window.reopen=(editable=true, extra={})=>{window.editor?.destroy();document.querySelector('#app').innerHTML='';window.editor=mountSmartDocumentEditor(document.querySelector('#app'),{document:window.sample,title:'测试智能表格',editable,actor:'测试者',onSave:async d=>{if(window.fail)throw Error('服务器版本冲突');window.persisted.push(d);window.sample=d;},...extra});return window.editor.ready;};
window.showReader=()=>{document.querySelector('#reader').innerHTML=renderSmartDocument(window.sample,{blockId:'block1',editable:false});window.readerCleanup=mountSmartDocumentViews(document.querySelector('#reader'));};
await window.reopen();window.ready=true;</script>`;
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (pathname === '/') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(html); }
      const filename = path.resolve(root, `.${pathname}`);
      if (!filename.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
      const bytes = await readFile(filename);
      res.setHeader('content-type', filename.endsWith('.css') ? 'text/css' : 'text/javascript; charset=utf-8'); res.end(bytes);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(resolve => server.close(resolve)) };
}
