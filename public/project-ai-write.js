import {enforceAiWrite, auditsFiles} from './core/ai-audit.js';

// UI drafts still use the structural checks below. Content commands also
// have an explicit preview/apply pair, including in offline projects.
const previews=new WeakMap();
export async function checkBrowserAiWrite(session,proposed,ops,command) {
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
  if(!command||!project.aiRules.instructions)return;
  const {action,args,dryRun}=command;
  const key=JSON.stringify([project.id,project.revision,project.aiRules,action,args]);
  if(dryRun){
    previews.set(session,{key,expires:Date.now()+5*60_000});
    return;
  }
  const preview=previews.get(session);
  if(preview?.key!==key||preview.expires<=Date.now())
    throw Object.assign(Error('请用相同内容先执行 dryRun，按项目规范复核后在 5 分钟内提交。'),{code:'AI_PREVIEW_REQUIRED'});
  previews.delete(session);
}
