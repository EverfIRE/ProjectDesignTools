import { SPREADSHEET_VIEW_TYPES } from './core/spreadsheet-views.js';
import { readSpreadsheetView, spreadsheetMetric } from './core/spreadsheet-view-data.js';
import { spreadsheetChartOptions } from './core/spreadsheet-chart-options.js';
import { renderSmartTableView } from './smart-table-editor.js';
import {esc} from './core/escape-html.js';


const smart=new Set(['grid','kanban','calendar','gantt']);
export function renderSpreadsheetReaderNavigation(workbook){
 return `<nav class="ws-reader-views" aria-label="表格视图"><button type="button" data-ws-reader-view="" aria-current="true">普通工作簿</button>${(workbook.extensions?.views||[]).filter(view=>!smart.has(view.type)).map(view=>`<button type="button" data-ws-reader-view="${esc(view.id)}" aria-current="false">${esc(view.title)}<small>${esc(SPREADSHEET_VIEW_TYPES[view.type])}</small></button>`).join('')}</nav>`;
}
export function loadSpreadsheetViewStyles(doc=document){for(const name of ['spreadsheet-views.css','smart-table-editor.css']){if(doc.querySelector(`link[data-ws-style="${name}"]`))continue;const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL(`./${name}`,import.meta.url).href;link.dataset.wsStyle=name;doc.head.append(link);}}
export function renderSpreadsheetViewBody(workbook,viewId){
 const view=workbook.extensions?.views.find(v=>v.id===viewId);
 if(!view)return '<p class="ws-view-unavailable" role="status">此视图已不存在，请在工作簿中重新选择。</p>';
 if(smart.has(view.type))return renderSmartTableView(workbook,view.options?.smartTableId,{type:view.type,...view.options});
 const data=readSpreadsheetView(workbook,view);if(data.error)return `<p class="ws-view-unavailable" role="status">${esc(data.error)}</p>`;
 const note=[...(data.warnings||[]),...(data.truncated?[`此视图显示前 ${data.rows.length} / ${data.totalRows} 行，可在视图设置中调整。`]:[])];
 let html='';
 if(view.type==='metric'){
  const value=spreadsheetMetric(data),formatted=typeof value==='number'?value.toLocaleString('zh-CN',{maximumFractionDigits:view.options.precision??2}):String(value??'—');
  html=`<div class="ws-metric"><span>${esc(data.headers[view.options.valueColumn??Math.min(1,data.headers.length-1)]||view.title)}</span><strong style="color:${view.options.color||'var(--w-primary,#287B69)'}">${esc(formatted)}<small>${esc(view.options.unit||'')}</small></strong><span>${esc(({sum:'合计',average:'平均',count:'数量',min:'最小值',max:'最大值',first:'首项',last:'末项'})[view.options.aggregate||'sum'])} · ${data.totalRows} 条记录</span></div>`;
 }else if(view.type==='table')html=`<div class="ws-range-table-scroll"><table class="ws-range-table"><thead><tr>${data.headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${data.rows.map(row=>`<tr>${row.display.map(value=>`<td>${esc(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
 else html=`<div class="ws-chart" data-ws-chart="${esc(viewId)}" role="img" aria-label="${esc(view.title)}"><p>正在绘制${esc(SPREADSHEET_VIEW_TYPES[view.type])}…</p></div>`;
 return `${html}${note.length?`<p class="ws-view-warning" role="status">${esc(note.slice(0,5).join('；'))}</p>`:''}`;
}
export function renderSpreadsheetDataView(workbook,{viewId,editable=false,blockId=''}={}){
 const view=workbook.extensions?.views.find(v=>v.id===viewId),json=JSON.stringify(workbook).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
 return `<section class="ws-view ws-data-view" data-spreadsheet-view data-view-id="${esc(viewId)}" data-block-id="${esc(blockId)}"><script type="application/json" class="ws-workbook-data">${json}</script><div class="ws-view-toolbar"><strong class="ws-view-title" data-ws-title role="button" tabindex="0" title="打开源工作簿">${esc(view?.title||'表格视图')}</strong><span class="ws-view-meta">${esc(SPREADSHEET_VIEW_TYPES[view?.type]||'视图不可用')}</span><button type="button" data-ws-open>${editable?'打开编辑':'打开工作簿'}</button></div><div class="ws-data-view-body">${renderSpreadsheetViewBody(workbook,viewId)}</div><p class="ws-view-status" role="status" aria-live="polite"></p></section>`;
}
let echartsPromise;
export function mountSpreadsheetCharts(root,workbook){
 loadSpreadsheetViewStyles(root.ownerDocument||document);
 let disposed=false;const charts=[],observers=[];
 // Only display options are recolored. The view definition (including a
 // specified series color) remains untouched when the theme changes.
 const paint=({chart,target,option,sourceColor})=>{
  const styles=target.ownerDocument.defaultView?.getComputedStyle?.(target);
  const token=(key,fallback)=>styles?.getPropertyValue('--w-'+key)?.trim()||fallback;
  const ink=token('text',styles?.color||'#475569'),line=token('border','#dce4d6');
  const surface=token('surface','#fff'),panel=token('elevated','#fcfdfb');
  const primary=sourceColor||token('primary','#287B69');
  option.color[0]=primary;
  option.textStyle.color=ink;
  Object.assign(option.legend,{textStyle:{color:ink},pageTextStyle:{color:ink},pageIconColor:ink});
  Object.assign(option.tooltip,{textStyle:{color:ink},backgroundColor:panel,borderColor:line});
  if(option.visualMap){
   option.visualMap.textStyle={color:ink};
   option.visualMap.inRange.color=[surface,primary];
  }
  if(option.radar)option.radar.axisName={color:ink};
  for(const axis of [option.xAxis,option.yAxis,option.radar]){
   if(!axis)continue;
   axis.axisLabel={color:ink};
   axis.axisLine={lineStyle:{color:line}};
   axis.splitLine={lineStyle:{color:line}};
   if(axis.splitArea||axis===option.radar)axis.splitArea={show:true,areaStyle:{color:[surface,panel]}};
   axis.nameTextStyle={color:ink};
  }
  for(const series of option.series){
   if(series.label&&series.type!=='heatmap')series.label.color=ink;
  }
  chart.setOption(option);
 };
 const targets=[...root.querySelectorAll('[data-ws-chart]')];
 const ready=targets.length?(echartsPromise||=import('./vendor/echarts/echarts.js')).then(echarts=>{
  if(disposed)return;
  for(const target of targets){if(!target.isConnected)continue;try{const built=spreadsheetChartOptions(workbook,target.dataset.wsChart);if(built.error){target.textContent=built.error;continue;}target.replaceChildren();const chart=echarts.init(target,undefined,{renderer:'svg'});const entry={chart,target,option:built.option,sourceColor:built.data.view.options?.color};charts.push(entry);paint(entry);if(typeof ResizeObserver!=='undefined'){const observer=new ResizeObserver(()=>{if(!disposed)chart.resize();});observer.observe(target);observers.push(observer);}}catch(error){target.textContent=`视图绘制失败：${error.message}`;}}
 }).catch(error=>{if(!disposed)for(const target of targets)target.textContent=`离线图表组件未能载入：${error.message}`;}):Promise.resolve();
 if(targets.length&&typeof MutationObserver!=='undefined'){const doc=root.ownerDocument||document,observer=new MutationObserver(()=>{if(!disposed)for(const entry of charts)paint(entry);});for(const element of [doc.documentElement,doc.body])if(element)observer.observe(element,{attributes:true,attributeFilter:['style','class','data-color-scheme']});observers.push(observer);}
 const cleanup=()=>{disposed=true;for(const observer of observers)observer.disconnect();for(const entry of charts)entry.chart.dispose();};cleanup.ready=ready;return cleanup;
}
