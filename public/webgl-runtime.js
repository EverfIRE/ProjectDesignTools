/* This classic script runs only in the opaque-origin, HTTP-sandboxed runtime. */
(() => {
 'use strict';
 let started=false,token='',parentOrigin='';
 const report=(kind,message='',extra={})=>parent.postMessage({type:'wenshu-webgl',token,kind,message:String(message).slice(0,3000),...extra},parentOrigin||'*');
 addEventListener('error',event=>{report('error',event.message);const el=document.getElementById('runtime-error');if(el)el.textContent=event.message;});
 addEventListener('unhandledrejection',event=>report('error',event.reason?.message||event.reason));
 addEventListener('message',event=>{
  if(started||event.source!==parent||parent===window||event.data?.type!=='wenshu-webgl-start')return;
  const data=event.data;if(typeof data.source!=='string'||data.source.length>100000||typeof data.token!=='string')return;
  started=true;token=data.token;parentOrigin=event.origin;
  const {trackGpuFrames,createFrameRateMonitor}=globalThis.WenShuFrameMonitor;
  if(data.language==='html'){
   // Capture reporting in a bootstrap that survives document replacement. The HTTP
   // CSP and sandbox remain enforced even when the author replaces the document.
   const config=JSON.stringify({token,parentOrigin}).replace(/</g,'\\u003c');
   const bootstrap=`<script>(()=>{const c=${config};const send=(kind,message='',extra={})=>parent.postMessage({type:'wenshu-webgl',token:c.token,kind,message:String(message).slice(0,3000),...extra},c.parentOrigin);(${trackGpuFrames})(send,${createFrameRateMonitor});addEventListener('error',e=>send('error',e.message));addEventListener('unhandledrejection',e=>send('error',e.reason?.message||e.reason));addEventListener('load',()=>send('running'));setInterval(()=>send('heartbeat'),1000);})();<\/script>`;
   document.open();document.write('<!doctype html>'+bootstrap+data.source);document.close();return;
  }
  const canvas=document.getElementById('canvas'),input={keys:new Set(),pointer:{x:0,y:0,down:false,buttons:0},wheel:0};
  const resize=()=>{const dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.max(1,Math.round(innerWidth*dpr));canvas.height=Math.max(1,Math.round(innerHeight*dpr));};
  addEventListener('resize',resize);resize();
  addEventListener('keydown',e=>{input.keys.add(e.key);input.keys.add(e.code);if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key))e.preventDefault();});
  addEventListener('keyup',e=>{input.keys.delete(e.key);input.keys.delete(e.code);});
  addEventListener('blur',()=>{input.keys.clear();input.pointer.down=false;input.pointer.buttons=0;});
  const pointer=e=>{const r=canvas.getBoundingClientRect();input.pointer.x=(e.clientX-r.left)/r.width*2-1;input.pointer.y=1-(e.clientY-r.top)/r.height*2;input.pointer.buttons=e.buttons;input.pointer.down=!!e.buttons;};
  canvas.addEventListener('pointerdown',e=>{canvas.focus();canvas.setPointerCapture(e.pointerId);pointer(e);});
  canvas.addEventListener('pointermove',pointer);canvas.addEventListener('pointerup',pointer);canvas.addEventListener('pointercancel',()=>{input.pointer.down=false;input.pointer.buttons=0;});
  canvas.addEventListener('wheel',e=>{input.wheel+=e.deltaY;e.preventDefault();},{passive:false});
  if(data.shader){
   const live={};
   addEventListener('message',message=>{
    const packet=message.data;
    if(message.source!==parent||message.origin!==parentOrigin||packet?.type!=='wenshu-webgl-input'||packet.token!==token)return;
    if(packet.kind==='clear'){live.webcam?.image?.close();delete live.webcam;delete live.mic;return;}
    if(packet.kind==='webcam'&&packet.image instanceof ImageBitmap){live.webcam?.image?.close();live.webcam={image:packet.image,time:packet.time};}
    if(packet.kind==='mic'&&packet.bytes instanceof Uint8Array&&packet.bytes.length===1024)live.mic={bytes:packet.bytes,time:packet.time};
    if(packet.kind==='webcam'||packet.kind==='mic')report('input-ack',packet.kind);
   });
   setInterval(()=>report('heartbeat'),1000);
   const fail=error=>report('error',error.message);
   const monitor=createFrameRateMonitor();
   document.addEventListener('visibilitychange',()=>monitor.reset());
   const onFrame=time=>{
    if(document.hidden)return;
    const sample=monitor.frame(time);
    if(sample)report('fps',sample.fps,{low:sample.low});
   };
   globalThis.WenShuGpuCase.start(data.shader,canvas,input,live,{onError:fail,onFrame}).then(()=>report('running')).catch(fail);
   return;
  }
  trackGpuFrames(report,createFrameRateMonitor);
  // An inline script belongs to this opaque document. Executing via Function in
  // the cross-origin bootstrap would mute asynchronous exception/rejection events.
  window.__wenshuRuntimeInput=input;
  const script=document.createElement('script');
  script.textContent=`((canvas,input)=>{\n'use strict';\n${data.source}\n})(document.getElementById('canvas'),window.__wenshuRuntimeInput);`;
  document.body.append(script);delete window.__wenshuRuntimeInput;script.remove();report('running');
  setInterval(()=>report('heartbeat'),1000);
 });
})();
