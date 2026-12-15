import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export async function hostSpreadsheetWorkspace({fallback=false} = {}) {
  const demo = JSON.parse(await readFile(path.join(root, 'examples/views-demo.wenshu-sheet.json'), 'utf8')).workbook;
  const fixture = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/wiki.css"><link rel="stylesheet" href="/spreadsheet.css"><link rel="stylesheet" href="/theme.css"><script type="module" src="/theme-runtime.js"></script><style>body{margin:0}#editor{height:100vh}#reader{padding:20px}</style><div id="editor"></div><div id="reader"></div><script type="module">
import {mountSpreadsheetEditor} from '/spreadsheet-editor.js';
import {renderSpreadsheet,mountSpreadsheetViews} from '/spreadsheet-view.js';
import {openSmartDocumentConversion} from '/smart-document-convert.js';
window.book=${JSON.stringify(demo).replaceAll('<', '\\u003c')};window.persisted=[];window.converted=[];window.rejectConversion=false;window.pendingConversion=false;window.acknowledgeConversion=false;window.conversionRequests=0;
window.confirm=()=>true;
window.convertSmart=(workbook,context={})=>{window.conversion=openSmartDocumentConversion({workbook,title:'任务计划',selection:context.selection,legacyTableId:context.legacyTableId,onConvert:async result=>{conversionRequests++;if(rejectConversion)throw Error('保存冲突，请重试');if(pendingConversion){window.queuedConversion??=structuredClone(result);if(!acknowledgeConversion){const error=Error('等待服务器保存确认，请检查保存结果');error.code='SAVE_PENDING';throw error;}result=queuedConversion;}converted.push(structuredClone(result));}});return conversion;};
window.reopen=async(editable=true)=>{window.editor?.destroy?.();window.editor=mountSpreadsheetEditor(document.querySelector('#editor'),{title:'任务计划',workbook:book,editable,listResources:()=>[{id:'fixture_external',type:'spreadsheet',name:'其他工作簿',workbook:book}],onConvertToSmartTable:convertSmart,onSave:async value=>{book=structuredClone(value);persisted.push(book);}});await editor.ready;};
window.showReader=()=>{editor.destroy();document.querySelector('#editor').hidden=true;document.querySelector('#reader').innerHTML=renderSpreadsheet(book);window.readerCleanup=mountSpreadsheetViews(document.querySelector('#reader'));};
await reopen();window.ready=true;
</script></html>`;
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture); return; }
      if (fallback && pathname === '/spreadsheet-frame.html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');res.end('<!doctype html><title>Workbook runtime unavailable</title>');return;
      }
      const filename = path.resolve(root, 'public', `.${pathname}`);
      if (!filename.startsWith(path.join(root, 'public') + path.sep)) { res.writeHead(404); res.end(); return; }
      const body = await readFile(filename);
      const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' }[path.extname(filename)] || 'application/octet-stream';
      res.setHeader('Content-Type', type); res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
