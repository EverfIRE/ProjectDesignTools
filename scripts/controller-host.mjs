// The listener and its entire module graph live in one disposable worker.
// The Windows launcher, console lifetime and firewall lease stay with the host.
import {isMainThread,Worker,parentPort,workerData} from 'node:worker_threads';

export async function runController(entry, start){
  if(!isMainThread){
    let server,draining=false;
    const restart=()=>{
      if(draining)return;
      draining=true;
      // Do not drop the reply or interrupt other in-flight HTTP requests.
      server.close(()=>parentPort.postMessage('reload'));
    };
    server=await start({restart,reloaded:!!workerData?.reloaded});
    return;
  }
  let reloaded=false;
  for(;;){
    const worker=new Worker(new URL(entry),{workerData:{reloaded}});
    // Let pending audit writes finish before loading another listener.
    let requested=false;
    await new Promise((resolve,reject)=>{
      worker.once('error',reject);
      worker.once('exit',code=>code?reject(Error('管理进程退出，代码 '+code)):resolve());
      worker.on('message',message=>{if(message==='reload')requested=true;});
    });
    if(!requested)return;
    reloaded=true;
  }
}
