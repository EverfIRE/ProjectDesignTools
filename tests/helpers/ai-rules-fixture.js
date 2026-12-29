import {readFile} from 'node:fs/promises';
import WebSocket from 'ws';
import {normalizeAiRules} from '../../public/core/ai-rules.js';

export const projectRules=normalizeAiRules({
  version:1,instructions:'先写结论，交付物归档到设计。',rootTitles:['设计','资料'],requiredPaths:['设计'],
  placements:[{kind:'document',path:'设计',prefix:'文档-'},{kind:'pdf',path:'设计',prefix:'附件-'}],intervalMinutes:60,
});

// Only a workspace editor can change policy. Use the real collaboration path
// over the isolated fixture's connection, including the revision guard.
export async function saveRulesFromWorkspace(app,owner,rules=projectRules) {
  const origin=app.protocol+'://127.0.0.1:'+app.port;
  const socket=new WebSocket(origin.replace(/^http/,'ws')+'/ws',{origin,...(app.caPath&&{ca:await readFile(app.caPath)})});
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>finish(new Error('Timed out saving project rules')),6000);
    function finish(error,revision){
      clearTimeout(timeout);
      socket.terminate();
      if(error)reject(error);else resolve(revision);
    }
    socket.once('error',finish);
    socket.once('open',()=>socket.send(JSON.stringify({type:'hello',projectId:owner.project.id,clientId:owner.clientId,token:owner.token})));
    let opId;
    socket.on('message',bytes=>{
      const message=JSON.parse(bytes);
      if(message.type==='error')return finish(new Error(message.code+' '+message.message));
      if(message.type==='snapshot'){
        const expectedRevision=message.project.revision;
        opId='rules_'+expectedRevision;
        socket.send(JSON.stringify({type:'op',opId,baseRevision:expectedRevision,ops:[{kind:'project:ai-rules',rules,expectedRevision}]}));
      }
      if(message.type==='update'&&message.opId===opId)finish(null,message.project?.revision??message.changes?.revision);
    });
  });
}
