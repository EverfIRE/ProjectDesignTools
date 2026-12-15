import {LENGTH_UNITS,orientedAxes} from './model-space.js';

const labels=['X','Y','Z'];
const tickColors=['#2476b5','#167f68','#8663c8'];
const number=new Intl.NumberFormat('zh-CN',{maximumSignificantDigits:5,useGrouping:false});
export function rulerStep(length,pixels){
  const target=length/Math.max(2,Math.min(80,pixels/20));
  const decade=10**Math.floor(Math.log10(target));
  return decade*([1,2,5,10].find(n=>n*decade>=target)??10);
}
export function rulerUnits(space,choice){
  if(!space.mm)return {factor:space.unitsPerRadius,label:'模型单位'};
  const native=Object.keys(LENGTH_UNITS).find(unit=>Math.abs(LENGTH_UNITS[unit]-space.mm)<1e-6);
  const label=Object.hasOwn(LENGTH_UNITS,choice)?choice:native||'mm';
  return {factor:space.unitsPerRadius*space.mm/LENGTH_UNITS[label],label};
}
const axisLabel=axis=>(axis<0?'−':'+')+labels[Math.abs(axis)-1];
const axisChoices=[1,-1,2,-2,3,-3];

export const rulerControls=`
 <button type="button" class="button quiet small" data-review-ruler aria-pressed="true" aria-keyshortcuts="R" title="显示或隐藏刻度尺 (R)">刻度尺</button>
 <button type="button" class="button quiet small" data-review-measure aria-pressed="false" title="在模型表面点选两点测量直线距离">测距</button>
 <button type="button" class="button quiet small" data-review-space aria-expanded="false">坐标与单位</button>`;

export const spaceControls=`
 <div class="review-space" hidden>
  <label>朝上 <select data-review-up></select></label>
  <label>正面 <select data-review-front></select></label>
  <label><input type="checkbox" data-review-mirror> 左右镜像</label>
  <label>源单位 <select data-review-source></select></label>
  <label>显示单位 <select data-review-unit></select></label>
  <button type="button" class="button quiet small" data-review-defaults>恢复文件设置</button>
 </div>`;

// Pick an outside edge for each axis in projected space. Ticks are spaced
// in model coordinates, then projected individually to preserve perspective.
function drawAxes(T,box,project,ctx,w,h,units){
  const corners=Array.from({length:8},(_,bits)=>new T.Vector3(...['x','y','z'].map((k,i)=>
    (bits&(1<<i)?box.max:box.min)[k])));
  const points=corners.map(project);
  const center=project(box.getCenter(new T.Vector3()));
  if(!center)return;
  const used=[];
  for(let axis=0;axis<3;axis++){
    const bit=1<<axis;
    const length=corners[0].distanceTo(corners[bit])*units.factor;
    if(!length)continue;
    let best;
    for(let i=0;i<8;i++){
      if(i&bit)continue;
      const a=points[i],b=points[i|bit];
      if(!a||!b)continue;
      const dx=b.x-a.x,dy=b.y-a.y,pixels=Math.hypot(dx,dy);
      if(pixels<28)continue;
      const side=((a.x-center.x)*-dy+(a.y-center.y)*dx)/pixels;
      const sign=side>=0?1:-1, nx=-dy/pixels*sign,ny=dx/pixels*sign;
      const mid=project(corners[i].clone().lerp(corners[i|bit],.5));
      if(!mid||mid.x<0||mid.x>w||mid.y<0||mid.y>h)continue;
      const score=Math.abs(side)+pixels*.1;
      if(!best||score>best.score)best={i,a,b,nx,ny,pixels,mid,score};
    }
    if(!best)continue;
    const {i,a,b,nx,ny,pixels,mid}=best;
    const line=(p,d,q,e)=>{ctx.moveTo(p.x+nx*d,p.y+ny*d);ctx.lineTo(q.x+nx*e,q.y+ny*e);};
    ctx.beginPath();line(a,12,b,12);line(a,1,a,18);line(b,1,b,18);
    const step=rulerStep(length,pixels);
    for(let n=1;n<80&&n*step<length;n++){
      const p=project(corners[i].clone().lerp(corners[i|bit],n*step/length));
      if(p)line(p,12,p,n%5===0?20:16);
    }
    const text=labels[axis]+' '+number.format(length)+(units.label==='模型单位'?'':' '+units.label);
    const half=ctx.measureText(text).width/2+6;
    const x=Math.max(half+3,Math.min(w-half-3,mid.x+nx*(31+half*Math.abs(nx))));
    const y=Math.max(13,Math.min(h-13,mid.y+ny*31));
    if(used.some(r=>Math.abs(r.x-x)<r.half+half+3&&Math.abs(r.y-y)<24))continue;
    used.push({x,y,half});
    ctx.strokeStyle='#ffffffc0';ctx.lineWidth=3;ctx.stroke();
    ctx.strokeStyle=tickColors[axis];ctx.lineWidth=1.4;ctx.stroke();
    ctx.fillStyle=tickColors[axis];
    ctx.beginPath();ctx.roundRect(x-half,y-10,half*2,20,5);ctx.fill();
    ctx.fillStyle='#fff';ctx.fillText(text,x,y);
  }
}

export function modelRuler(env,dialog,{info,onOrient,orbit,signal}){
  const {T,stage,canvas,camera,draw,space}=env;
  const get=key=>dialog.querySelector('[data-review-'+key+']');
  const ruler=get('ruler'),measure=get('measure'),panel=dialog.querySelector('.review-space');
  const up=get('up'),front=get('front'),mirror=get('mirror'),source=get('source'),unit=get('unit');
  const layer=document.createElement('canvas'),output=document.createElement('output');
  layer.className='review-scale';layer.setAttribute('aria-hidden','true');
  output.className='review-size';
  stage.append(layer);
  dialog.querySelector('.review-comments').prepend(output);
  signal.addEventListener('abort',()=>{layer.remove();output.remove();},{once:true});
  const ctx=layer.getContext('2d');
  const options={signal};
  let visible=true,measuring=false,start,points=[],locked=false;
  let box=space.box(),units;
  const length=value=>number.format(value*units.factor)+' '+units.label;
  const refresh=()=>{
    units=rulerUnits(space,unit.value);
    const size=box.getSize(new T.Vector3()).toArray();
    output.textContent='外形  '+size.map((v,i)=>labels[i]+' '+number.format(v*units.factor)).join('  ·  ')+' '+units.label+
      (points.length===2?'  ｜  两点距离 '+length(points[0].distanceTo(points[1])):'');
    if(measuring&&points.length===2)info('直线距离 '+length(points[0].distanceTo(points[1]))+'，再次点击开始新测量。');
    draw();
  };
  function axes(){
    const values=axisChoices.filter(axis=>Math.abs(axis)!==Math.abs(+up.value));
    const preferred=values.includes(+front.value)?+front.value:orientedAxes(+up.value)[2];
    front.replaceChildren(...values.map(v=>new Option(axisLabel(v),v)));
    front.value=preferred;
  }
  function sync(){
    up.replaceChildren(...axisChoices.map(v=>new Option(axisLabel(v),v)));
    up.value=space.axes[1];axes();front.value=space.axes[2];
    mirror.checked=space.axes[0]!==orientedAxes(+up.value,+front.value)[0];
    const names=Object.keys(LENGTH_UNITS);
    const original=names.find(name=>LENGTH_UNITS[name]===space.source.mm);
    const native=original|| (space.source.mm?number.format(space.source.mm)+' mm':'未指定');
    source.replaceChildren(new Option('文件 · '+native,''),...names.map(name=>new Option(name,name)));
    source.value=space.mm===space.source.mm?'':names.find(name=>LENGTH_UNITS[name]===space.mm)||'';
    const display=unit.value;
    unit.replaceChildren(new Option(space.mm?'原单位':'模型单位',''),...names.map(name=>new Option(name,name)));
    unit.value=space.mm?display:'';
    unit.disabled=!space.mm;
    refresh();
  }
  function configure(basis,scale){
    const changed=basis.some((n,i)=>space.axes[i]!==n);
    const saved=space.configure(basis,scale);
    if(changed){
      points=[];box=space.box();onOrient();
      if(measuring)info('点击两个表面点测量直线距离。拖动可以旋转。');
    }
    sync();
    if(!saved)info('本机未能记住设置，本次查看仍有效。',true);
  }
  const apply=()=>configure(orientedAxes(+up.value,+front.value,mirror.checked),
    source.value?LENGTH_UNITS[source.value]:space.source.mm);
  get('space').onclick=e=>{
    panel.hidden=!panel.hidden;
    e.currentTarget.setAttribute('aria-expanded',String(!panel.hidden));
  };
  up.onchange=()=>{axes();apply();};
  front.onchange=mirror.onchange=source.onchange=apply;
  unit.onchange=refresh;
  get('defaults').onclick=()=>configure(space.source.axes,space.source.mm);
  function setMeasuring(next){
    measuring=next;
    measure.setAttribute('aria-pressed',String(next));
    canvas.classList.toggle('is-measuring',next);
    if(!next){start=null;points=[];refresh();}
  }
  signal.addEventListener('abort',()=>canvas.classList.remove('is-measuring'),{once:true});
  ruler.onclick=()=>{
    visible=!visible;
    if(!visible&&measuring){setMeasuring(false);info();}
    layer.hidden=output.hidden=!visible;
    ruler.setAttribute('aria-pressed',String(visible));
    draw();
  };
  measure.onclick=()=>{
    if(!visible)ruler.click();
    if(!measuring)orbit();
    setMeasuring(!measuring);
    info(measuring?'点击两个表面点测量直线距离。拖动可以旋转。':'');
  };
  const caster=new T.Raycaster();
  canvas.addEventListener('pointerdown',e=>{
    if(measuring&&e.button===0)start={x:e.clientX,y:e.clientY,id:e.pointerId};
  },options);
  canvas.addEventListener('pointercancel',()=>{start=null;},options);
  canvas.addEventListener('pointerup',e=>{
    if(!measuring||start?.id!==e.pointerId)return;
    const point=start;start=null;
    if(Math.hypot(e.clientX-point.x,e.clientY-point.y)>4)return;
    const rect=canvas.getBoundingClientRect();
    caster.setFromCamera(new T.Vector2((e.clientX-rect.left)*2/rect.width-1,1-(e.clientY-rect.top)*2/rect.height),camera);
    const hit=caster.intersectObject(space.root,true).find(hit=>hit.object.isMesh);
    if(!hit){info('请点击模型表面。',true);return;}
    if(points.length===2)points=[];
    points.push(hit.point);
    if(points.length===1)info('请选择第二个表面点。');
    refresh();
  },options);
  sync();
  function render(){
    if(!visible)return;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    if(layer.width!==canvas.width||layer.height!==canvas.height){
      layer.width=canvas.width;layer.height=canvas.height;
    }
    ctx.setTransform(layer.width/w,0,0,layer.height/h,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.font='600 12px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    const project=world=>{
      const p=world.clone().project(camera);
      return p.z>=-1&&p.z<=1?{x:(p.x+1)*.5*w,y:(1-p.y)*.5*h}:null;
    };
    drawAxes(T,box,project,ctx,w,h,units);
    const pixels=points.map(project);
    if(pixels.length===2&&pixels.every(Boolean)){
      ctx.beginPath();ctx.moveTo(pixels[0].x,pixels[0].y);ctx.lineTo(pixels[1].x,pixels[1].y);
      ctx.lineWidth=4;ctx.strokeStyle='white';ctx.stroke();
      ctx.lineWidth=2;ctx.strokeStyle='#125dc0';ctx.stroke();
    }
    for(const p of pixels)if(p){
      ctx.beginPath();ctx.arc(p.x,p.y,4,0,Math.PI*2);
      ctx.fillStyle='#125dc0';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke();
    }
  }
  return {render,stop(){if(measuring){setMeasuring(false);info();}},
    lock(value){
      if(locked===value)return;
      locked=value;
      for(const el of [up,front,mirror,get('defaults')])el.disabled=value;
    }};
}
