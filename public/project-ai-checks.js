import {auditAiRules,auditsFiles} from './core/ai-audit.js';

// Directory projects can only be read while the user has them open.
// Keep the report outside the project to avoid creating revisions on a timer.
export function localAiChecks(session) {
  const cache=new Map();
  const active=()=>!session.isShared&&session.activeLocalProjectId&&session.authoritative?.aiRules&&!session.blocked;
  const key=()=>session.storageKey('luojian:ai-check:'+session.activeLocalProjectId);
  function last(){
    if(!active())return null;
    let saved=cache.get(key());
    try {
      const persisted=JSON.parse(localStorage.getItem(key()));
      if(persisted&&(!saved||persisted.report?.checkedAt>saved.report.checkedAt))saved=persisted;
    } catch {}
    return saved?.rules===JSON.stringify(session.authoritative.aiRules)&&Array.isArray(saved.report?.issues)?saved.report:null;
  }
  async function run(){
    if(!active()||session.status!=='local')throw Error('请先保存工程并等待本地写入完成。');
    const id=session.activeLocalProjectId,project=session.authoritative;
    const assets=auditsFiles(project.aiRules)?await session.localRepository.listAssetMetadata(id):[];
    if(!active()||session.activeLocalProjectId!==id||session.authoritative!==project)throw Error('工程已变化，请重新检查。');
    const result=auditAiRules(project,assets,Date.now(),Infinity);
    const entry={rules:JSON.stringify(project.aiRules),report:{...result,issues:result.issues.slice(0,300)}};
    cache.clear();cache.set(key(),entry);
    try {localStorage.setItem(key(),JSON.stringify(entry));} catch {}
    return result;
  }
  let checking=false;
  async function tick(){
    if(checking||!active()||session.status!=='local')return;
    const minutes=session.authoritative.aiRules.intervalMinutes;
    if(!minutes)return;
    const previous=last()?.checkedAt;
    if(previous&&Date.now()>=previous&&Date.now()-previous<minutes*60000)return;
    checking=true;
    try{await run();}finally{checking=false;}
  }
  function clear(){
    const id=key();
    cache.delete(id);
    try{localStorage.removeItem(id);}catch{}
  }
  return {run,last,tick,clear};
}

export function startLocalAiChecks(session) {
  const checks=localAiChecks(session);
  if(typeof window!=='undefined'){
    const tick=()=>checks.tick().catch(error=>console.warn('本地 AI 规则检查未完成',error.message));
    window.setInterval(tick,30000);
    window.addEventListener('focus',tick);
  }
  return checks;
}
