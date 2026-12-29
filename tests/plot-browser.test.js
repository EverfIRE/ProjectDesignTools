import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaultPlot} from '../public/core/plot.js';
import {renderPlot} from '../public/plot-view.js';
import {connectCDP,launchChromium} from '../server/render-cdp.js';

const repo=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const fixture=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/wiki.css"><link rel="stylesheet" href="/plot.css"><link rel="stylesheet" href="/theme.css"><style>body{overflow:auto;background:#f7f8f4}main{max-width:1120px;margin:36px auto;padding:0 20px}h1{font-size:26px;margin:0 0 12px}main>p{color:#758379;margin:0 0 22px;line-height:1.7}#peer{display:none}.test-toolbar{margin:0 0 12px}.test-toolbar svg{width:16px;height:16px}</style><main><h1>函数与参数</h1><p>调整振幅，观察正弦曲线的变化。打开调试可修改公式与坐标范围。</p><div class="test-toolbar"><button aria-label="编辑区块"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 13L5 8 11 2 14 5 8 11Z" fill="none" stroke="currentColor"/></svg></button></div><div id="reader" class="wiki-block">${renderPlot(defaultPlot())}</div><div id="peer">${renderPlot(defaultPlot())}</div></main><script type="module">import {mountPlot} from '/plot-view.js';import {openPlotEditor} from '/plot-editor.js';window.persisted=[];window.failSave=true;const persist=async plot=>{if(window.failSave)throw Error('连接中断');window.persisted.push(structuredClone(plot));};window.reader=mountPlot(document.querySelector('#reader'),{editable:false,onSave:persist});window.peer=mountPlot(document.querySelector('#peer'),{editable:false});window.openEditor=()=>window.editor=openPlotEditor({plot:window.reader.getDefaultPlot(),editable:true,onSave:persist});window.ready=true;</script></html>`;

async function host(){
  const allowed=new Set(['theme-runtime.js','theme.css','core/theme.js','core/escape-html.js','fonts.css','assets/fonts/NotoSansSC.ttf','assets/fonts/NotoColorEmoji.ttf','styles.css','wiki.css','plot.css','plot-view.js','plot-editor.js','draft-undo.js','core/plot.js','core/formula.js','core/formula-input.js','core/plot-session.js']);
  const server=http.createServer(async(req,res)=>{
    try{
      const pathname=new URL(req.url,'http://127.0.0.1').pathname.slice(1);
      if(!pathname){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);return;}
      if(!allowed.has(pathname)){res.writeHead(404);res.end();return;}
      res.setHeader('Content-Type',pathname.endsWith('.css')?'text/css':pathname.endsWith('.ttf')?'font/ttf':'text/javascript');res.end(await readFile(path.join(repo,'public',pathname)));
    }catch{res.writeHead(500);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(resolve=>server.close(resolve))};
}

test('plot browser: responsive charts, isolated reader drafts, explicit saves and retained failures',{skip:!executable,timeout:30000},async t=>{
  const local=await host();t.after(()=>local.close());
  const browser=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});t.after(()=>browser.dispose());
  const cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:10000});t.after(()=>cdp.close());
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  const viewport=async width=>{await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');};
  const screenshot=async name=>{if(!process.env.WENSHU_PLOT_SCREENSHOT_DIR)return;await mkdir(process.env.WENSHU_PLOT_SCREENSHOT_DIR,{recursive:true});const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path.join(process.env.WENSHU_PLOT_SCREENSHOT_DIR,`${name}.png`),Buffer.from(shot.data,'base64'));};
  await send('Page.enable');await send('Runtime.enable');await viewport(1440);await send('Page.navigate',{url:local.url});
  for(let attempt=0;attempt<50;attempt++){if(await evaluate('window.ready===true'))break;await new Promise(resolve=>setTimeout(resolve,40));}
  assert.equal(await evaluate('window.ready'),true);
  await evaluate('document.fonts.ready');
  for(const width of [1440,760]){
    await viewport(width);
    const geometry=await evaluate(`(()=>{const root=document.querySelector('#reader'),svg=root.querySelector('.formula-plot__svg'),canvas=root.querySelector('[data-plot-canvas]');return {height:svg.getBoundingClientRect().height,canvasHeight:canvas.clientHeight,chartWidth:svg.viewBox.baseVal.width,canvasWidth:canvas.clientWidth,paths:root.querySelectorAll('.formula-plot__curve').length,ticks:root.querySelectorAll('.formula-plot__ticks text').length,overflow:document.documentElement.scrollWidth>innerWidth,iconWidth:document.querySelector('.test-toolbar svg').getBoundingClientRect().width,saves:root.querySelectorAll('[data-plot-action="save"]').length};})()`);
    assert.equal(geometry.height,360);assert.equal(geometry.canvasHeight,360);assert.ok(Math.abs(geometry.chartWidth-geometry.canvasWidth)<2);assert.ok(geometry.paths>0);assert.ok(geometry.ticks>=6);assert.equal(geometry.overflow,false);assert.equal(geometry.iconWidth,16);assert.equal(geometry.saves,0);
    await screenshot(`plot-reading-${width}`);
  }
  const state=await evaluate(`(()=>{const root=document.querySelector('#reader');const before=root.querySelector('svg').getAttribute('aria-label');const input=root.querySelector('[data-plot-slider="a"]');input.value='2';input.dispatchEvent(new Event('input',{bubbles:true}));return {value:reader.getPlot().parameters[0].value,defaultValue:reader.getDefaultPlot().parameters[0].value,peerValue:peer.getPlot().parameters[0].value,changed:before!==root.querySelector('svg').getAttribute('aria-label'),persisted:persisted.length};})()`);
  assert.deepEqual(state,{value:2,defaultValue:1,peerValue:1,changed:true,persisted:0});
  assert.match(await evaluate('reader.save().then(()=>"unexpected",error=>error.message)'),/保存|权限/);
  await evaluate(`(()=>{const root=document.querySelector('#reader');root.querySelector('[data-plot-action="debug"]').click();const input=root.querySelector('[data-curve-field="expression"]');input.value='a * cos(x)';input.dispatchEvent(new Event('input',{bubbles:true}));root.querySelector('[data-plot-action="run"]').click();})()`);
  assert.equal(await evaluate('reader.getPlot().expressions[0].expression'),'a * cos(x)');
  assert.equal(await evaluate('peer.getPlot().expressions[0].expression'),'a * sin(x)');
  await evaluate('reader.reset()');
  assert.equal(await evaluate('reader.getPlot().parameters[0].value'),1);
  await viewport(1440);
  const resetSize=await evaluate(`(()=>{const svg=document.querySelector('#reader .formula-plot__svg');return {chart:svg.viewBox.baseVal.width,canvas:svg.parentElement.clientWidth};})()`);
  assert.ok(Math.abs(resetSize.chart-resetSize.canvas)<2,'reset charts must keep responding to viewport changes');
  await evaluate('openEditor()');
  // Read the baseline path after the canvas ResizeObserver has updated the new dialog.
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const original=await evaluate('editor.getPlot()');
  await evaluate(`window.field=selector=>editor.dialog.querySelector(selector);
    window.edit=(selector,text,composing=false)=>{
      const input=field(selector);input.focus();input.value=text;
      input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:composing}));
    };
    window.formula='[data-curve-field=expression]';
    window.pathData=()=>field('.formula-plot__curve').getAttribute('d');
    window.initialPath=pathData();
    edit(formula,'cos(x)',true);`);
  const settled=()=>evaluate('new Promise(resolve=>setTimeout(resolve,230))');
  await settled();
  assert.equal(await evaluate('pathData()===initialPath'),true);
  await evaluate("field(formula).dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))");
  await settled();
  assert.equal(await evaluate('pathData()!==initialPath&&field(formula)===document.activeElement'),true);
  await evaluate(`window.travel=redo=>{
    const canvas=field('[data-plot-canvas]');canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,shiftKey:redo,bubbles:true,cancelable:true}));
  };travel(false)`);
  assert.equal(await evaluate('pathData()===initialPath'),true);
  await evaluate('travel(true)');
  assert.equal(await evaluate('field(formula).value'),'cos(x)');
  await evaluate("window.goodPath=pathData();edit(formula,'sin(')");
  await settled();
  assert.equal(await evaluate('pathData()===goodPath&&field(formula).getAttribute("aria-invalid")==="true"'),true);
  assert.match(await evaluate('editor.save().then(()=>"unexpected",error=>error.message)'),/缺少|括号/);
  await evaluate(`const clip=new DataTransfer();clip.setData('text/plain',${JSON.stringify('$$y=\\frac{ax^2}{2}+bx+c$$')});
    field(formula).select();field(formula).dispatchEvent(new ClipboardEvent('paste',{clipboardData:clip,bubbles:true,cancelable:true}));`);
  await settled();
  assert.doesNotMatch(await evaluate('field(formula).value'),/frac/);
  assert.equal(await evaluate('field("[data-plot-action=suggest]").textContent'),'添加滑块 b、c');
  await evaluate('field("[data-plot-action=suggest]").click()');
  assert.deepEqual(await evaluate('editor.getPlot().parameters.map(p=>p.name)'),['a','b','c']);
  assert.equal(await evaluate('editor.getPlot().parameters[0].max'),3);
  assert.equal(await evaluate('pathData()!==goodPath'),true);
  await evaluate('window.lastPath=pathData();edit("[data-curve-field=label]","二次函数");edit("[data-draft-slider]","2")');
  await settled();
  assert.equal(await evaluate('pathData()!==lastPath&&field("[data-plot-slider=a]").value==="2"'),true);
  assert.equal(await evaluate('persisted.length'),0);
  assert.deepEqual(await evaluate('editor.getDefaultPlot()'),original);
  await screenshot('plot-live');
  await viewport(390);
  assert.equal(await evaluate('editor.dialog.scrollWidth<=editor.dialog.clientWidth&&field("[data-plot-canvas]").clientHeight>=240'),true);
  await screenshot('plot-mobile');
  await viewport(1440);
  await evaluate("edit(formula,'x+');editor.reset()");
  await settled();
  assert.equal(await evaluate('field("[data-plot-message]").textContent'),'已恢复默认配置。');
  assert.deepEqual(await evaluate('editor.getPlot()'),original);
  const colors=await evaluate(`(async()=>{
    const {applyTheme}=await import('/theme-runtime.js'),{THEME_PRESETS}=await import('/core/theme.js');
    const theme=structuredClone(THEME_PRESETS.find(t=>t.theme.colorScheme==='dark').theme);
    Object.assign(theme.colors,{canvas:'#15234a',input:'#24264b',canvasGrid:'#435588'});
    applyTheme(theme,document);
    const read=(selector,property)=>getComputedStyle(document.querySelector(selector))[property];
    return [read('#reader .formula-plot__plot-area','fill'),read('.formula-plot-dialog .formula-plot__grid','stroke'),
       read('.formula-plot-dialog [data-curve-field=expression]','backgroundColor'),
       document.querySelector('.formula-plot-dialog .formula-plot__curve').getAttribute('stroke')];
  })()`);
  assert.deepEqual(colors,['rgb(21, 35, 74)','rgb(67, 85, 136)','rgb(36, 38, 75)',original.expressions[0].color]);
  assert.deepEqual(await evaluate('editor.getPlot()'),original);
  await screenshot('plot-dark');

  await evaluate(`(()=>{const input=editor.dialog.querySelector('[data-curve-field="expression"]');input.value='a * cos(x)';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert.match(await evaluate('editor.save().then(()=>"unexpected",error=>error.message)'),/连接中断/);
  const failed=await evaluate(`({draft:editor.getPlot().expressions[0].expression,base:editor.getDefaultPlot().expressions[0].expression,message:editor.dialog.querySelector('[data-plot-message]').textContent,disabled:editor.dialog.querySelector('[data-plot-action="save"]').disabled,persisted:persisted.length})`);
  assert.equal(failed.draft,'a * cos(x)');assert.equal(failed.base,'a * sin(x)');assert.match(failed.message,/草稿已保留/);assert.equal(failed.disabled,false);assert.equal(failed.persisted,0);
  for(const width of [1440,760]){
    await viewport(width);
    const editorGeometry=await evaluate(`(()=>{const dialog=editor.dialog;for(const settings of dialog.querySelectorAll('.formula-plot__settings,.formula-plot__parameter-row details'))settings.open=true;const chart=dialog.querySelector('.formula-plot__svg'),fields=[...dialog.querySelectorAll('[data-curve-field],[data-parameter-field],[data-plot-field]')];return {height:chart.getBoundingClientRect().height,width:dialog.getBoundingClientRect().width,overflow:dialog.scrollWidth>dialog.clientWidth,fieldsVisible:fields.every(field=>{const rect=field.getBoundingClientRect();return rect.width>=(field.type==='checkbox'?12:24)&&rect.left>=dialog.getBoundingClientRect().left&&rect.right<=dialog.getBoundingClientRect().right;})};})()`);
    assert.equal(editorGeometry.height,720);assert.ok(editorGeometry.width<=width);assert.equal(editorGeometry.overflow,false);assert.equal(editorGeometry.fieldsVisible,true);
    await screenshot(`plot-editor-${width}`);
  }
  await evaluate('window.failSave=false;editor.save()');
  assert.equal(await evaluate('persisted.length'),1);assert.equal(await evaluate('persisted[0].expressions[0].expression'),'a * cos(x)');
  await evaluate(`(()=>{const input=editor.dialog.querySelector('[data-plot-field="xMax"]');input.value='-100';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert.match(await evaluate('editor.save().then(()=>"unexpected",error=>error.message)'),/下限|上限|范围/);
  assert.equal(await evaluate('persisted.length'),1);
  assert.equal(await evaluate('editor.dialog.querySelector("[data-plot-field=xMax]").value'),'-100');
  await evaluate('editor.close()');assert.equal(await evaluate('document.querySelectorAll(".formula-plot-dialog").length'),0);
});

test('plot browser: 3D templates, rotation, zoom, implicit regions and parameter playback',{skip:!executable,timeout:30000},async t=>{
  const local=await host();t.after(()=>local.close());
  const browser=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});t.after(()=>browser.dispose());
  const cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:10000});t.after(()=>cdp.close());
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  await send('Page.enable');await send('Runtime.enable');await send('Page.navigate',{url:local.url});
  for(let attempt=0;attempt<100;attempt++){if(await evaluate('window.ready===true'))break;await new Promise(resolve=>setTimeout(resolve,30));}
  assert.equal(await evaluate('window.ready'),true);
  await evaluate(`openEditor();window.chooseTemplate=name=>{const control=editor.dialog.querySelector('[data-plot-template]');control.value=name;control.dispatchEvent(new Event('change',{bubbles:true}));};chooseTemplate('surface')`);
  assert.equal(await evaluate('editor.getPlot().mode'),'3d');
  assert.ok(await evaluate('editor.dialog.querySelectorAll(".formula-plot__surface").length>100'));
  if(process.env.WENSHU_PLOT_SCREENSHOT_DIR){await mkdir(process.env.WENSHU_PLOT_SCREENSHOT_DIR,{recursive:true});const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path.join(process.env.WENSHU_PLOT_SCREENSHOT_DIR,'plot-3d-editor.png'),Buffer.from(shot.data,'base64'));}
  const original=await evaluate('editor.dialog.querySelector(".formula-plot__surface").getAttribute("points")');
  await evaluate(`editor.dialog.querySelector('[data-plot-canvas]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
  assert.notEqual(await evaluate('editor.dialog.querySelector(".formula-plot__surface").getAttribute("points")'),original);
  await evaluate(`editor.dialog.querySelector('[data-plot-canvas]').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true}))`);
  assert.equal(await evaluate('persisted.length'),0);
  await evaluate('window.failSave=false;editor.save()');
  assert.equal(await evaluate('persisted[0].mode'),'3d');assert.equal(await evaluate('persisted[0].expressions[0].kind'),'surface');
  await evaluate(`chooseTemplate('implicit')`);
  assert.ok(await evaluate('editor.dialog.querySelectorAll(".formula-plot__curves polygon").length>0'));
  assert.equal(await evaluate('editor.getPlot().mode'),'2d');
  const before=await evaluate('editor.getPlot().parameters[0].value');
  await evaluate(`editor.dialog.querySelector('[data-plot-animate="a"]').click()`);
  for(let attempt=0;attempt<80;attempt++){if(await evaluate('editor.getPlot().parameters[0].value')!==before)break;await new Promise(resolve=>setTimeout(resolve,30));}
  assert.notEqual(await evaluate('editor.getPlot().parameters[0].value'),before);
  await evaluate(`editor.dialog.querySelector('[data-plot-animate="a"]').click()`);
  assert.equal(await evaluate('editor.dialog.querySelector("[data-plot-animate=a]").textContent'),'播放');
  await send('Emulation.setDeviceMetricsOverride',{width:420,height:900,deviceScaleFactor:1,mobile:false});
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await evaluate('editor.dialog.scrollWidth>editor.dialog.clientWidth'),false);
  const oldRange=await evaluate('editor.getPlot().xMax-editor.getPlot().xMin');
  await evaluate(`editor.dialog.querySelector('[data-plot-canvas]').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true}))`);
  assert.ok(await evaluate('editor.getPlot().xMax-editor.getPlot().xMin')<oldRange);
  assert.equal(await evaluate('persisted.length'),1,'view and playback changes do not implicitly save');
  assert.equal(await evaluate('reader.getPlot().expressions[0].expression'),'a * sin(x)','other mounted views remain isolated');
  await evaluate('editor.close()');
});
