/* Shared by the sandbox bootstrap and the Node regression tests. */
(() => {
 function createFrameRateMonitor(){
  let windowStart,previous,frames=0,slowWindows=0,warmingUp=true;
  return {
   reset(){windowStart=previous=undefined;frames=slowWindows=0;warmingUp=true;},
   frame(now){
    if(previous===undefined||now<=previous){this.reset();windowStart=previous=now;return null;}
    previous=now;
    frames++;
    const elapsed=now-windowStart;
    if(elapsed<1000)return null;
    const fps=Math.round(frames*1000/elapsed);
    windowStart=now;frames=0;
    if(warmingUp){warmingUp=false;return null;}
    slowWindows=fps<24?slowWindows+1:0;
    return {fps,low:slowWindows>=2};
   },
  };
 }

 // This function is also serialized into the document-replacement bootstrap for HTML cases.
 function trackGpuFrames(report,createMonitor){
  const monitor=createMonitor();
  const request=window.requestAnimationFrame.bind(window);
  let pageVisible=!document.hidden;
  document.addEventListener('visibilitychange',()=>{pageVisible=!document.hidden;monitor.reset();});
  function tick(time){
   const sample=pageVisible?monitor.frame(time):null;
   if(sample)report('fps',sample.fps,{low:sample.low});
   request(tick);
  }
  request(tick);
 }
 globalThis.WenShuFrameMonitor={createFrameRateMonitor,trackGpuFrames};
})();
