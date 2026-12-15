import {Worker, isMainThread, parentPort} from 'node:worker_threads';
import {compileAction} from './automation-actions.js';
import {compactProject} from '../public/core/resources.js';
import {validateAiAction} from './ai-action-policy.js';

if (!isMainThread) {
  parentPort.on('message', ({project,action,args,context}) => {
    try {
      if (context?.guardAi) context.validateAction = validateAiAction;
      parentPort.postMessage({value:compileAction(project,action,args,context)});
    }
    catch (error) { parentPort.postMessage({error:{message:error.message,code:error.code,status:error.status}}); }
  });
}

/** CPU-heavy plans are prepared outside the room queue. The room rechecks the revision at commit. */
export function createActionPreparation() {
  const workers = new Set();
  const active = new Set();
  let closed = false;
  function prepare(project,action,args,context) {
    if (closed || active.size >= 2) throw Object.assign(new Error('正在准备其他操作，请稍后重试'), {code:'ACTION_PREPARATION_BUSY',status:429});
    let worker = [...workers].find(candidate=>!active.has(candidate));
    if (!worker) {
      worker = new Worker(new URL(import.meta.url),{execArgv:[]});
      workers.add(worker);
      worker.on('exit',()=>workers.delete(worker));
      worker.unref();
    }
    active.add(worker);
    worker.ref();
    return new Promise((resolve,reject)=>{
      const finish = () => {
        clearTimeout(timer);
        worker.off('message',received);
        worker.off('error',failed);
        worker.off('exit',stopped);
        active.delete(worker);
        worker.unref();
      };
      function failed(error) {
        finish();
        workers.delete(worker);
        worker.terminate().catch(()=>{});
        reject(error);
      }
      function stopped() { failed(new Error('操作准备已停止')); }
      function received({error,value}) {
        finish();
        if (error) reject(Object.assign(new Error(error.message),error));
        else resolve(value);
      }
      const timer = setTimeout(()=>failed(Object.assign(new Error('准备操作超时，请缩小批次'),{code:'ACTION_PREPARATION_TIMEOUT',status:503})),15000);
      worker.once('message',received);
      worker.once('error',failed);
      worker.once('exit',stopped);
      try { worker.postMessage({project:compactProject(project),action,args,context}); }
      catch (error) { failed(error); }
    });
  }
  async function close() {
    closed=true;
    await Promise.allSettled([...workers].map(worker=>worker.terminate()));
  }
  return {prepare,close};
}
