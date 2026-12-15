import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

export async function hostSmartDocumentGrid() {
  const root = path.resolve('public');
  const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/wiki.css"><link rel="stylesheet" href="/wiki-home.css"><link rel="stylesheet" href="/smart-document-editor.css"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}#app{height:100dvh}#embedded{width:100%;padding:12px}.markdown-body{max-width:none!important;margin:0!important}</style><div id="app"></div><div id="embedded" class="home-content-block" hidden><div id="reader" class="markdown-body"></div></div><script type="module">
import {mountSmartDocumentEditor} from '/smart-document-editor.js';
import {renderSmartDocument,mountSmartDocumentViews} from '/smart-document-view.js';
window.saved=[];
window.makeGrid=({fieldCount=2,rowCount=2,fieldWidths={},viewWidths={},hidden=[]}={})=>({version:1,activeTableId:'table',tables:[{id:'table',title:'宽度验证',fields:Array.from({length:fieldCount},(_,i)=>({id:'f'+(i+1),title:i===fieldCount-1?'最后字段':'字段'+(i+1),type:'text',...(i===0?{required:true}:{}),...(fieldWidths['f'+(i+1)]?{width:fieldWidths['f'+(i+1)]}:{})})),records:Array.from({length:rowCount},(_,i)=>({id:'r'+(i+1),values:Object.fromEntries(Array.from({length:fieldCount},(_,j)=>['f'+(j+1),j===fieldCount-1?'末列可见':'记录'+(i+1)]))})),views:[{id:'grid',type:'grid',title:'表格',options:{columnWidths:viewWidths,hiddenFieldIds:hidden}}]}]});
window.mountGrid=async(document,mode='edit')=>{window.editor?.destroy();window.cleanupReader?.();window.sample=document;window.mode=mode;const app=window.document.querySelector('#app'),embedded=window.document.querySelector('#embedded');app.innerHTML='';embedded.hidden=mode!=='embed';app.hidden=mode==='embed';if(mode==='embed'){window.document.querySelector('#reader').innerHTML=renderSmartDocument(document,{blockId:'grid',editable:false});window.cleanupReader=mountSmartDocumentViews(window.document.querySelector('#reader'));await window.cleanupReader.ready;}else{window.editor=mountSmartDocumentEditor(app,{document,editable:mode==='edit',title:'智能表格宽度',actor:'测试者',onSave:async next=>{window.saved.push(next);window.sample=next;}});await window.editor.ready;}};
window.openGrid=async(settings={})=>window.mountGrid(window.makeGrid(settings),settings.mode||'edit');
await window.openGrid();window.ready=true;</script>`;
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (pathname === '/') { response.setHeader('content-type', 'text/html;charset=utf-8'); response.end(html); return; }
      const file = path.resolve(root, `.${pathname}`);
      if (!file.startsWith(root + path.sep)) { response.writeHead(403); response.end(); return; }
      const content = await readFile(file); response.setHeader('content-type', file.endsWith('.css') ? 'text/css;charset=utf-8' : 'text/javascript;charset=utf-8'); response.end(content);
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(resolve => server.close(resolve)) };
}
