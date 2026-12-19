/** Observe real persistence outcomes without replacing the UI's existing callbacks. */
const observers=new WeakMap();
export function observePersistenceOutcomes(session,listener){
  let listeners=observers.get(session);
  if(!listeners){
    listeners=new Set();observers.set(session,listeners);
    const previous=session.callbacks.onOutcome;
    session.callbacks.onOutcome=value=>{try{previous?.(value);}finally{for(const item of [...listeners])item(value);}};
  }
  listeners.add(listener);return()=>listeners.delete(listener);
}

export function commitAutomation({session,ops,commit,enforceAiRules=false,contactReminders,timeoutMs=15000,sharedBoard=false,sharedWorkbook=false,sharedSmartTable=false}){
  const automationId=`ai_${globalThis.crypto?.randomUUID?.().replaceAll('-','')??Date.now().toString(36)+Math.random().toString(36).slice(2)}`;
  const projectId=session.project?.id;
  return new Promise((resolve,reject)=>{
    let timer,settled=false,remove=()=>{};
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);remove();if(error)reject(error);else resolve(value);};
    remove=observePersistenceOutcomes(session,outcome=>{
      if(outcome.context?.automationId!==automationId)return;
      if(outcome.status==='ack')finish(null,{
        status:'saved',projectId,revision:outcome.project.revision,requestId:outcome.opId??automationId,savedTo:outcome.savedTo??(session.isShared?'server':'browser'),
        ...(sharedBoard&&outcome.skippedBoardRemovals?{skippedBoardRemovals:outcome.skippedBoardRemovals}:{}),
        ...(sharedSmartTable&&outcome.ops?.[0]?.patch?.smartTable?{smartTable:outcome.ops[0].patch.smartTable}:{}),
        ...(sharedWorkbook&&outcome.ops?.[0]?.patch?.workbook?{workbook:outcome.ops[0].patch.workbook}:{}),
        ...(outcome.contactReminder?{contactReminder:outcome.contactReminder}:{}),
      });
      else {const error=new Error(outcome.message||'修改没有获得保存确认，请查看草稿与同步状态');error.code='SAVE_REJECTED';error.reason=outcome.reason;finish(error);}
    });
    timer=setTimeout(()=>finish(null,{status:'pending',projectId,revision:session.authoritative?.revision,requestId:session.pending.find(item=>item.context?.automationId===automationId)?.opId??automationId}),timeoutMs);
    try{
      const accepted=(commit??((value,context)=>session.commit(value,context)))(ops,{
        kind:'automation',automationId,...(enforceAiRules?{enforceAiRules:true}:{}),...(sharedSmartTable?{sharedSmartTable:true}:{}),...(sharedWorkbook?{sharedWorkbook:true}:{}),...(sharedBoard?{sharedBoard:true}:{}),...(contactReminders?.length?{contactReminders}:{}),
      });
      if(accepted===false){const error=new Error('修改未提交，请检查权限、草稿或项目状态');error.code='SAVE_REJECTED';finish(error);}
    }catch(error){finish(error);}
  });
}
