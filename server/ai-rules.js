import {createHash} from 'node:crypto';
import {auditAiRules, auditsFiles} from '../public/core/ai-audit.js';

const signature = rules=>createHash('sha256').update(JSON.stringify(rules)).digest('hex');
const nonnegative = value=>Number.isSafeInteger(value)&&value>=0;
const short = value=>typeof value==='string'&&value.length<=700;

// Reports are replaceable private metadata. A corrupt report is never allowed
// to prevent a valid project opening and is never trusted as an access grant.
export function normalizeAiRulesReport(value) {
  if(!value||!nonnegative(value.checkedAt)||!nonnegative(value.revision)||!nonnegative(value.total)
    ||typeof value.signature!=='string'||!/^[a-f0-9]{64}$/.test(value.signature)
    ||!Array.isArray(value.issues)||value.issues.length!==Math.min(value.total,300))return;
  const issues=[];
  for(const row of value.issues){
    if(!row||!['directory','page','resource','file'].includes(row.kind)||![row.id,row.path,row.reason,row.code].every(short)
      ||(row.pageId!==undefined&&!short(row.pageId)))return;
    const {kind,id,pageId,path,reason,code}=row;
    const issue={kind,id,...(pageId?{pageId}:{}),path,reason,code};
    if(code==='duplicate.high'||code==='duplicate.review'){
      if(!['resource','page'].includes(kind)||!short(row.matchId)||!row.scores)return;
      issue.matchId=row.matchId;
      issue.scores={};
      for(const field of ['title','tags','content']){
        const score=row.scores[field];
        if(score!==null&&(!nonnegative(score)||score>100))return;
        issue.scores[field]=score;
      }
    }
    issues.push(issue);
  }
  const {signature,revision,total,checkedAt}=value;
  return {signature,revision,total,checkedAt,issues};
}

export function createAiChecks({rooms,getRoom,media,enqueue,savePrivateRecord,now,closing,RequestError}) {
  const current = record=>record.project.aiRules&&record.aiRulesReport?.signature===signature(record.project.aiRules)
    ? record.aiRulesReport : null;
  function due(record,time) {
    const minutes=record.project.aiRules?.intervalMinutes;
    if(!minutes)return false;
    const last=current(record)?.checkedAt;
    return last===undefined||time<last||time-last>=minutes*60000;
  }
  function run(id,authorize) {
    const room=getRoom(id);
    return enqueue(room,async()=>{
      if(closing()||getRoom(id)!==room||room.storageError)throw new RequestError(503,'STORAGE_ERROR','工程暂时无法保存检查结果');
      authorize?.();
      const record=room.record, project=record.project, checkedAt=now();
      if(!authorize&&!due(record,checkedAt))return;
      if(!project.aiRules)throw new RequestError(409,'RULES_UNSET','请先保存项目 AI 写入规则');
      const assets=auditsFiles(project.aiRules)?await media.list(id):[];
      const result=auditAiRules(project,assets,checkedAt,authorize?Infinity:300);
      const report={...result,issues:result.issues.slice(0,300),signature:signature(project.aiRules)};
      // Keep a bounded report without touching project revision, authors,
      // collaboration history, or scheduling another change notification.
      await savePrivateRecord(room,record,{...record,aiRulesReport:report},authorize);
      authorize?.();
      return result;
    },()=>new RequestError(429,'RATE_LIMITED','待处理的项目操作较多，请稍后再试'));
  }
  let running;
  function tick() {
    if(!running)running=(async()=>{
      for(const [id,room] of rooms){
        if(closing())return;
        if(room.storageError||room.queued>=64||!due(room.record,now()))continue;
        try{await run(id);}catch(error){if(!closing())console.warn('项目 AI 规则检查未完成',id,error.code);}
      }
    })().finally(()=>{running=undefined;});
    return running;
  }
  return {current,run,tick};
}
