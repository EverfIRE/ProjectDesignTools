import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { renderSpreadsheet } from '../public/spreadsheet-view.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const workbook = createWorkbook();
workbook.sheets[0].cells = { A1: { value: '采购清单', style:{fillColor:'#FFCC05',textColor:'#422114'} }, A2: { value: 10 }, D1: {value: '深底',style:{fillColor:'#15131A'}}, E1: {value:'浅底',style:{fillColor:'#FFFCD7'}}, B2: { value: 20 }, C2: { formula: '=SUM(A2:B2)' }, A4: { value: '<img src=x onerror="window.injected=true">' } };
const fixture = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/wiki.css"><link rel="stylesheet" href="/spreadsheet.css"><link rel="stylesheet" href="/theme.css"><style>body{overflow:auto;background:#f6f7f5}main{max-width:1120px;margin:28px auto;padding:0 20px}h1{font-size:24px}</style><main><h1>项目采购</h1><div id="reader">${renderSpreadsheet(workbook, { editable: false, blockId: 'b_sheet' })}</div></main><script type="module">import {openSpreadsheetEditor} from '/spreadsheet-editor.js';import {mountSpreadsheetViews} from '/spreadsheet-view.js';import {importSpreadsheet,exportSpreadsheet} from '/spreadsheet-io.js';window.WenShu=Object.freeze({version:"automation-fixture"});window.book=${JSON.stringify(workbook).replaceAll('<','\\u003c')};window.persisted=[];window.failSave=true;window.importSpreadsheet=importSpreadsheet;window.exportSpreadsheet=exportSpreadsheet;window.confirm=()=>true;window.answers=[];window.prompt=()=>answers.shift()??null;window.openEditor=(editable=true)=>window.editor=openSpreadsheetEditor({workbook:book,editable,onSave:async value=>{if(failSave)throw Error('版本冲突，请重试');persisted.push(structuredClone(value));}});mountSpreadsheetViews(document.querySelector('#reader'));window.ready=true;</script></html>`;
async function host() {
  const allowed = new Set(['context-menu.js','spreadsheet-colors.js','theme-runtime.js','theme.css','core/theme.js','fonts.css','assets/fonts/NotoSansSC.ttf','assets/fonts/NotoColorEmoji.ttf','styles.css','wiki.css','spreadsheet.css','spreadsheet-view.js','spreadsheet-editor.js','spreadsheet-editor.css','spreadsheet-basic-editor.js','spreadsheet-session.js','spreadsheet-frame.html','spreadsheet-frame.js','spreadsheet-frame.css','spreadsheet-io.js','spreadsheet-worker.js','core/spreadsheet.js','core/spreadsheet-adapter.js','core/spreadsheet-native.js','core/spreadsheet-formula.js','core/spreadsheet-edit.js','core/spreadsheet-archive.js','vendor/spreadsheet/xlsx.mjs','vendor/spreadsheet/cpexcel.full.mjs','vendor/univer/univer.js','vendor/univer/univer.css']);
  for(const name of ['automation-session.js','resource-presence.js','spreadsheet-collaboration.js','spreadsheet-merge.js','spreadsheet-peers.js','peer-layer.js','collaboration.css',
   'draft-undo.js','core/theme.js','core/project-asset-types.js',
   'core/escape-html.js','core/spreadsheet-io.js','core/graph-group-hierarchy.js','core/mindmap-deflate.js','core/mindmap-limits.js','core/mindmap-markup.js',
   'core/project-asset-cfb.js','core/project-asset-doc.js','core/project-asset-dwg.js','core/project-asset-dxf.js','core/project-asset-ppt.js','core/project-asset-rtf.js','core/project-asset-validation.js','core/project-asset-xls.js','core/smart-document-invoice-xml.js','core/spreadsheet-address.js','spreadsheet-views-editor.js','vendor/echarts/echarts.js','wiki-home.css','core/graph.js','core/graph-appearance.js','core/smart-table.js','core/smart-table-schema.js','core/spreadsheet-views.js','core/spreadsheet-view-data.js','core/spreadsheet-chart-options.js','core/spreadsheet-formula-preview.js','spreadsheet-data-view.js','spreadsheet-floating.js','spreadsheet-preview-controller.js','spreadsheet-formula-preview.js','smart-table-editor.js','smart-table-editor.css','spreadsheet-views.css','spreadsheet-workspace.js','spreadsheet-smart-view.js','vendor/univer/formula-preview.js'])allowed.add(name);
  const server=http.createServer(async(req,res)=>{
    try {
      const pathname=new URL(req.url,'http://127.0.0.1').pathname.slice(1);
      if(!pathname){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);return;}
      if(pathname==='fixture.xlsx'){res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.end(await readFile(path.join(repo,'tests/fixtures/spreadsheet/independent.xlsx')));return;}
      if(!allowed.has(pathname)){res.writeHead(404);res.end();return;}
      res.setHeader('Content-Type',pathname.endsWith('.html')?'text/html; charset=utf-8':pathname.endsWith('.css')?'text/css':pathname.endsWith('.ttf')?'font/ttf':'text/javascript');res.end(await readFile(path.join(repo,'public',pathname)));
    }catch{res.writeHead(500);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};
}

test('spreadsheet browser: real iframe runtime, guarded Facade, save recovery, complete backup and read-only access', {skip:!executable,timeout:90000}, async t=>{
  const local=await host();let browser,cdp;
  t.after(async()=>{try{cdp?.close();}finally{try{await browser?.dispose();}finally{await local.close();}}});
  browser=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
  cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:15000});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  const frame=()=>evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const viewport=async width=>{await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});await frame();};
  const snapshot=()=>evaluate('WenShuSpreadsheets.getWorkbook()');
  const screenshot=async name=>{if(!process.env.WENSHU_SPREADSHEET_SCREENSHOT_DIR)return;await mkdir(process.env.WENSHU_SPREADSHEET_SCREENSHOT_DIR,{recursive:true});const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path.join(process.env.WENSHU_SPREADSHEET_SCREENSHOT_DIR,`${name}.png`),Buffer.from(shot.data,'base64'));};
  await send('Page.enable');await send('Runtime.enable');
  await viewport(1440);await send('Page.navigate',{url:local.url});
  for(let i=0;i<100;i++){if(await evaluate('window.ready===true'))break;await new Promise(resolve=>setTimeout(resolve,30));}
  assert.equal(await evaluate('window.ready'),true);
  await evaluate('document.fonts.ready');
  assert.equal(await evaluate('document.querySelector("#reader [data-cell=C2]").textContent'),'30');
  assert.equal(await evaluate('document.querySelectorAll("#reader img").length'),0);
  assert.equal(await evaluate('window.injected===true'),false);
  assert.equal(await evaluate('document.querySelectorAll("#reader [data-ws-open]").length'),0);
  await evaluate('(async()=>{openEditor();await editor.ready;})()');await frame();
  assert.equal(await evaluate('WenShu.version'),'automation-fixture');
  assert.equal(await evaluate('Object.isFrozen(WenShu)'),true);
  assert.equal(await evaluate('typeof WenShuSpreadsheets.writeRange'),'function');
  assert.equal(await evaluate('editor.dialog.querySelector("iframe").contentWindow.location.origin===location.origin'),true);
  assert.ok(await evaluate('editor.dialog.querySelector("iframe").contentDocument.querySelectorAll("canvas").length>0'),'Univer renders its actual grid');
  assert.equal(await evaluate('editor.dialog.querySelector("iframe").contentDocument.documentElement.lang'),'zh-CN');
  const pristine=await snapshot();
  await evaluate(`(async()=>{
    const {applyTheme}=await import('/theme-runtime.js'),{THEME_PRESETS}=await import('/core/theme.js');
    window.sheetTheme=(scheme,surface)=>{
     const theme=structuredClone(THEME_PRESETS.find(t=>t.theme.colorScheme===scheme).theme);
     theme.colors.surface=surface;
     applyTheme(theme,document);
    };
    window.sheetFrame=editor.dialog.querySelector('iframe');
    sheetTheme('dark','#1b2c4d');
  })()`);
  await frame();
  const paint=()=>evaluate(`(()=>{
    const d=sheetFrame.contentDocument;
    const reader=selector=>getComputedStyle(document.querySelector('#reader '+selector)).backgroundColor;
    const canvas=[...d.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
    const pixels=canvas.getContext('2d').getImageData(0,0,300,140).data;
    let authored=0;
    for(let i=0;i<pixels.length;i+=4)if(pixels[i]===255&&pixels[i+1]===204&&pixels[i+2]===5)authored++;
    return [reader('[data-cell=B2]'),reader('[data-cell=A1]'),d.defaultView.getComputedStyle(d.querySelector('#sheet')).backgroundColor,d.documentElement.dataset.colorScheme,authored>100];
  })()`);
  assert.deepEqual(await paint(),['rgb(27, 44, 77)','rgb(255, 204, 5)','rgb(27, 44, 77)','dark',true]);
  assert.deepEqual(await evaluate(`['A1','D1','E1'].map(id=>getComputedStyle(document.querySelector('#reader [data-cell='+id+']')).color)`),['rgb(66, 33, 20)','rgb(255, 255, 255)','rgb(0, 0, 0)']);
  await screenshot('spreadsheet-dark');
  await evaluate("sheetTheme('light','#f3fffd')");await frame();
  assert.deepEqual(await paint(),['rgb(243, 255, 253)','rgb(255, 204, 5)','rgb(243, 255, 253)','light',true]);
  assert.deepEqual(await snapshot(),pristine);
  assert.equal(await evaluate("!editor.isDirty()&&sheetFrame===editor.dialog.querySelector('iframe')"),true);
  await evaluate("WenShuSpreadsheets.writeRange('sheet1','A2:B3',[[42,20],[2,3]])");
  let current=await snapshot();assert.equal(current.sheets[0].cells.A2.value,42);assert.equal(current.sheets[0].cells.C2.cachedValue,62);
  const workbookHistoryKey=async(redo,expected)=>{
    await evaluate("editor.dialog.querySelector('[data-ws-action=export-json]').focus()");
    for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:redo?'Z':'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:redo?10:2});
    await frame();
    assert.equal((await snapshot()).sheets[0].cells.A2.value,expected);
  };
  await workbookHistoryKey(false,10);
  await workbookHistoryKey(true,42);
  await evaluate("WenShuSpreadsheets.editWorkbook(w=>{const s=w.getActiveSheet();s.getRange('A2:B3').sort({column:0,ascending:true});s.getRange('A1:C1').setFontWeight('bold');s.getRange('A1:C1').setBackgroundColor('#E8F0FE');s.getRange('A1:C3').createFilter();const next=w.create('预算',60,20);next.getRange('A1:B1').setValues([['中文','=SUM(工作表1!A2:A3)']]);})");
  current=await snapshot();assert.equal(current.sheets.length,2);assert.equal(current.sheets[0].cells.A1.style.bold,true);assert.equal(current.sheets[1].cells.B1.cachedValue,44);
  assert.ok(current.native.snapshot.resources.some(item=>item.name==='SHEET_FILTER_PLUGIN'));
  assert.equal(await evaluate('editor.save()'),false);assert.equal(await evaluate('editor.isDirty()'),true);assert.equal(await evaluate('persisted.length'),0);
  assert.match(await evaluate('editor.dialog.querySelector(".ws-editor-notice").textContent'),/版本冲突/);
  for(const width of [1440,760,390]){
    await viewport(width);
    const geometry=await evaluate(`(()=>{const d=editor.dialog,f=d.querySelector('iframe');return {width:d.getBoundingClientRect().width,frameWidth:f.clientWidth,frameHeight:f.clientHeight};})()`);
    assert.ok(geometry.width<=width);assert.ok(geometry.frameWidth>250);assert.ok(geometry.frameHeight>100);await screenshot(`spreadsheet-editor-${width}`);
  }
  await evaluate('failSave=false');assert.equal(await evaluate('editor.save()'),true);assert.equal(await evaluate('editor.isDirty()'),false);assert.equal(await evaluate('persisted.length'),1);
  const backup=await evaluate(`(async()=>{const result=await WenShuSpreadsheets.export({format:'json'});const restored=await importSpreadsheet(result.bytes,{name:'backup.json'});return {native:JSON.stringify(restored.workbook.native)===JSON.stringify(editor.getWorkbook().native),sheets:restored.workbook.sheets.length};})()`);
  assert.equal(backup.native,true);assert.equal(backup.sheets,2);
  await evaluate('(async()=>{window.book=await WenShuSpreadsheets.getWorkbook();editor.destroy();openEditor(false);await editor.ready;})()');
  const before=await snapshot();
  assert.equal(await evaluate(`(async()=>{try{await WenShuSpreadsheets.writeRange('sheet1','A1',[[999]]);return false;}catch(e){return /只读/.test(e.message);}})()`),true);
  assert.equal(await evaluate('editor.save()'),false);assert.deepEqual(await snapshot(),before);
  assert.equal(await evaluate('editor.dialog.querySelector("[data-ws-action=save]").disabled'),true);
  assert.equal(await evaluate('editor.dialog.querySelector("[data-ws-action=export-json]").disabled'),false);
  const roundtrip=await evaluate(`(async()=>{const buffer=await(await fetch('/fixture.xlsx')).arrayBuffer();const parsed=await importSpreadsheet(new Uint8Array(buffer),{name:'独立样本.xlsx'});const exported=await exportSpreadsheet(parsed.workbook,{format:'xlsx'});const reread=await importSpreadsheet(exported.bytes,{name:'往返.xlsx'});return {sheets:reread.workbook.sheets.map(s=>s.name),formula:reread.workbook.sheets[0].cells.D2.formula,bytes:exported.bytes.length};})()`);
  assert.deepEqual(roundtrip.sheets,['采购清单','说明 表']);assert.equal(roundtrip.formula,'=B2*C2');assert.ok(roundtrip.bytes>1000);
  await evaluate('editor.destroy()');
});
