import {enforceAiWrite, auditsFiles} from './core/ai-audit.js';

export async function checkBrowserAiWrite(session,proposed,ops) {
  if(ops.some(op=>op.kind==='project:ai-rules'))throw Object.assign(Error('自动化不能更改项目 AI 写入规则。'),{code:'AI_RULES_FORBIDDEN'});
  const project=session.project;
  if(!project.aiRules)return;
  let assets=[];
  if(auditsFiles(project.aiRules)){
    if(session.isShared){
      const response=await fetch('/api/projects/'+encodeURIComponent(project.id)+'/assets',{
        headers:{Authorization:'Bearer '+session.room.token},redirect:'error',signal:AbortSignal.timeout(15000),
      });
      if(!response.ok)throw Error('无法检查附件归档要求，请重新读取工程。');
      assets=(await response.json()).assets;
    }else assets=await session.localRepository.listAssetMetadata(session.activeLocalProjectId);
    if(session.project!==project)throw Error('工程已变化，请重新预演。');
  }
  enforceAiWrite(project,proposed,assets);
}
