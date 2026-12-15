export function compileGpuCase(model,{signal}={}){
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return;}
  const worker=new Worker(new URL('./gpu-compiler-worker.js',import.meta.url));
  const timer=setTimeout(()=>done(reject,Error('着色器或 C++ 编译超时')),60000);
  function done(callback,result){
   clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();callback(result);
  }
  const abort=()=>done(reject,signal.reason);
  signal?.addEventListener('abort',abort,{once:true});
  worker.onmessage=({data})=>data.error?done(reject,Error(data.error)):done(resolve,data.model);
  worker.onerror=event=>done(reject,Error(event.message||'编译器初始化失败'));
  worker.postMessage(model);
 });
}
