import { readSpreadsheetView } from './spreadsheet-view-data.js';
const numeric=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
/** Only our own option builder can reach ECharts; workbook JSON cannot inject code or HTML. */
export function spreadsheetChartOptions(workbook,viewOrId){
 const data=readSpreadsheetView(workbook,viewOrId);if(data.error)return {data,error:data.error};
 const {view,headers,rows}=data,o=view.options||{},category=o.categoryColumn??0;
 const indexes=(o.seriesColumns?.length?o.seriesColumns:headers.map((_,i)=>i).filter(i=>i!==category)).filter(i=>i<headers.length).slice(0,24);
 if(category>=headers.length)return {data,error:'分类列超出数据范围，请调整视图设置。'};
 const colors=[o.color||'#287B69','#538CCD','#E4A64B','#956DC0','#D1747D','#64A6AC','#84955A','#A47D5E'];
 const option={animation:false,color:colors,backgroundColor:'transparent',textStyle:{fontFamily:'Arial, Microsoft YaHei, sans-serif',color:'#475569'},aria:{enabled:true,label:{description:view.title}},tooltip:{trigger:'axis',renderMode:'richText',confine:true},legend:{show:o.legend!==false,type:'scroll',top:0},grid:{left:20,right:24,top:42,bottom:26,containLabel:true}};
 const categories=rows.map(r=>String(r.display[category]??''));
 if(view.type==='heatmap'){
  const points=rows.flatMap((r,y)=>indexes.flatMap((col,x)=>{const v=numeric(r.values[col]);return v===null?[]:[[x,y,v]];}));
  let min=points.length?Infinity:0,max=points.length?-Infinity:1;for(const point of points){min=Math.min(min,point[2]);max=Math.max(max,point[2]);}
  Object.assign(option,{legend:{show:false},tooltip:{trigger:'item',renderMode:'richText',confine:true},grid:{left:20,right:32,top:15,bottom:65,containLabel:true},xAxis:{type:'category',data:indexes.map(i=>headers[i]),splitArea:{show:true}},yAxis:{type:'category',data:categories,splitArea:{show:true}},visualMap:{min,max:max===min?min+1:max,calculable:true,orient:'horizontal',left:'center',bottom:0,inRange:{color:['#EFF6F0',o.color||'#287B69']}},series:[{type:'heatmap',data:points,label:{show:o.showLabels!==false},emphasis:{itemStyle:{shadowBlur:6,shadowColor:'#0003'}}}]});
 }else if(['pie','donut'].includes(view.type)){
  const index=o.valueColumn??indexes[0]??category;
  Object.assign(option,{tooltip:{trigger:'item',renderMode:'richText',confine:true},series:[{type:'pie',radius:view.type==='donut'?['40%','68%']:'68%',center:['50%','55%'],data:rows.filter(r=>numeric(r.values[index])!==null).map(r=>({name:String(r.display[category]??''),value:r.values[index]})),label:{show:o.showLabels!==false},emphasis:{scale:true}}]});
 }else if(view.type==='scatter'){
  const index=o.valueColumn??indexes[0]??category;
  Object.assign(option,{tooltip:{trigger:'item',renderMode:'richText',confine:true},xAxis:{type:'value',name:headers[category]},yAxis:{type:'value',name:headers[index]},series:[{name:headers[index],type:'scatter',symbolSize:9,data:rows.filter(r=>numeric(r.values[category])!==null&&numeric(r.values[index])!==null).map(r=>[r.values[category],r.values[index]])}]});
 }else if(view.type==='radar'){
  if(indexes.length<3)return {data,error:'雷达图至少需要三列数值（另加分类列），请调整数据范围。'};
  const selected=rows.slice(0,20),range=indexes.map(index=>({name:headers[index]}));
  Object.assign(option,{tooltip:{trigger:'item',renderMode:'richText',confine:true},radar:{indicator:range,radius:'62%',center:['50%','56%']},series:[{type:'radar',data:selected.map(r=>({name:String(r.display[category]??''),value:indexes.map(i=>numeric(r.values[i])??0)}))}]});
 }else{
  const horizontal=view.type==='horizontalBar',line=['line','area'].includes(view.type);
  Object.assign(option,{xAxis:horizontal?{type:'value'}:{type:'category',data:categories,boundaryGap:!line},yAxis:horizontal?{type:'category',data:categories}:{type:'value'},series:indexes.map(i=>({name:headers[i],type:line?'line':'bar',data:rows.map(r=>numeric(r.values[i])),...(view.type==='stackedBar'?{stack:'total'}:{}),...(view.type==='area'?{areaStyle:{opacity:.16}}:{}),...(line?{smooth:o.smooth===true,showSymbol:rows.length<=50}:{}),label:{show:o.showLabels===true,position:horizontal?'right':'top'},emphasis:{focus:'series'}}))});
 }
 return {data,option};
}
