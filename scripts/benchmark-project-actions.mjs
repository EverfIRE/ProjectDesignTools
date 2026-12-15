import {performance} from 'node:perf_hooks';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {request} from 'node:https';
import {once} from 'node:events';
import WebSocket from 'ws';
import {compileAction} from '../public/automation-actions.js';
import {createDefaultHome} from '../public/core/home.js';
import {createResource,resourceReferenceBlock,compactProject} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {createApp} from '../server/app.js';

const now='2026-12-10T00:00:00.000Z';
const resource=createResource('webgl',{id:'renderer',content:'x'.repeat(75000),name:'渲染资料',createdAt:now});
const workbook=createResource('spreadsheet',{id:'workbook',name:'共享工作簿',createdAt:now});
workbook.workbook.sheets[0].rowCount=100;
workbook.workbook.sheets[0].cells=Object.fromEntries(Array.from({length:800},(_,i)=>[
  String.fromCharCode(65+i%8)+(Math.floor(i/8)+1),{value:i},
]));
const project={
  id:'P_benchmark',name:'项目批处理',revision:0,createdAt:now,updatedAt:now,
  documents:[{id:'doc',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],
  resources:[resource,workbook],home:createDefaultHome(),
  pages:[
    createPage('大资料引用',{id:'render_page',createdAt:now,blocks:Array.from({length:50},(_,index)=>resourceReferenceBlock(resource,{id:`render_${index}`}))}),
    createPage('工作簿引用',{id:'workbook_page',createdAt:now,blocks:Array.from({length:50},(_,index)=>resourceReferenceBlock(workbook,{id:`sheet_${index}`}))}),
    createPage('待编辑页',{id:'edit_page',createdAt:now}),
  ],
};

const contentSteps = {
  'page.update':(run,index)=>({pageId:'edit_page',patch:{summary:`批量步骤 ${run}/${index}`}}),
  'resource.update':(run,index)=>({resourceId:'workbook',patch:{name:`工作簿 ${run}/${index}`}}),
};
const stepsFor = (count, run=0, action='page.update') =>
  Array.from({length:count},(_,index)=>({action,args:contentSteps[action](run,index)}));
for (const action of Object.keys(contentSteps)) for (const count of [1,16,64]) {
  const steps=stepsFor(count,0,action);
  const runs=[];
  for (let index=0;index<4;index++) {
    const start=performance.now();
    const result=compileAction(project,'project.batch',{steps},{actor:'性能测试'});
    if (result.ops.length !== count) throw new Error('批处理缺少操作');
    if (index) runs.push(Math.round(performance.now()-start));
  }
  console.log(JSON.stringify({action,steps:count,planMs:runs,compactBytes:Buffer.byteLength(JSON.stringify(compactProject(project)))}));
}

if (process.argv.includes('--server')) {
  const temporary=resolve(tmpdir());
  const dataDir=await mkdtemp(join(temporary,'wenshu-action-benchmark-'));
  let app, socket;
  try {
    const origin='https://localhost', redirectUri='https://benchmark.invalid/callback';
    app=await createApp({dataDir,automationTickMs:0,tls:{},publicUrl:origin,aiClients:[
      {id:'benchmark',name:'络简性能夹具',redirectUris:[redirectUri]},
    ]});
    const ca=await readFile(app.caPath);
    function call(path,{body,form,token,headers={}}={}) {
      const payload=form ? new URLSearchParams(form).toString() : body && JSON.stringify(body);
      return new Promise((resolve,reject)=>{
        const req=request(`https://127.0.0.1:${app.port}${path}`,{ca,method:payload?'POST':'GET',
          headers:{Host:'localhost','X-WenShu-Project-Encoding':'compact',
            ...(token && {Authorization:`Bearer ${token}`}),
            ...(payload && {'Content-Length':Buffer.byteLength(payload),
              'Content-Type':form?'application/x-www-form-urlencoded':'application/json'}),...headers}},async response=>{
          try {
            const chunks=[];
            for await (const chunk of response) chunks.push(chunk);
            const text=Buffer.concat(chunks).toString('utf8');
            resolve({status:response.statusCode,headers:response.headers,bytes:Buffer.byteLength(text),data:text?JSON.parse(text):null});
          } catch(error) { reject(error); }
        });
        req.once('error',reject);
        req.end(payload);
      });
    }
    function checked(result) {
      if (result.status >= 400) throw new Error(JSON.stringify(result.data));
      return result.data;
    }
    const password=randomUUID();
    const owner=checked(await call('/api/v1/projects',{body:{name:project.name,password,nickname:'脚本',
      documents:project.documents,resources:project.resources,pages:project.pages}}));
    const projectId=owner.project.id, base='/api/v1/projects/'+projectId;
    const editor=checked(await call(base+'/join',{body:{password,nickname:'并行编辑',role:'editor'}}));
    const link=`${origin}/?project=${projectId}`, resource=origin+'/api/ai/v1';
    const verifier=randomUUID()+randomUUID();
    const authorization=await call('/oauth/authorize?'+new URLSearchParams({
      response_type:'code',client_id:'benchmark',redirect_uri:redirectUri,resource,scope:'project:edit',state:'benchmark-state',
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',project_link:link,
    }));
    const consentId=new URL(authorization.headers.location,origin).searchParams.get('request');
    const consent=checked(await call('/api/ai/consent/'+consentId,{headers:{Origin:origin,Cookie:authorization.headers['set-cookie'][0].split(';')[0]},
      body:{decision:'approve',projectLink:link,nickname:'性能测试',password}}));
    const {access_token:token}=checked(await call('/oauth/token',{form:{grant_type:'authorization_code',client_id:'benchmark',redirect_uri:redirectUri,
      resource,code:new URL(consent.redirect).searchParams.get('code'),code_verifier:verifier}}));
    const apply = args => call('/api/ai/v1',{token,body:{method:'apply_changes',arguments:args}});
    socket=new WebSocket(`wss://127.0.0.1:${app.port}/ws`,{ca});
    const pending=new Set();
    socket.on('message',bytes=>{
      const message=JSON.parse(bytes);
      for (const waiter of pending) if (waiter.match(message)) {
        pending.delete(waiter);
        waiter.resolve({message,bytes:bytes.length});
      }
    });
    function next(match) {
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('等待协作消息超时')),5000);
        pending.add({match,resolve:value=>{clearTimeout(timer);resolve(value);}});
      });
    }
    await once(socket,'open');
    const snapshot=next(message=>message.type === 'snapshot');
    socket.send(JSON.stringify({type:'hello',projectId,token:editor.token,clientId:editor.clientId,projectEncoding:'compact'}));
    const starting=await snapshot;
    let revision=starting.message.project.revision;
    for (const count of [1,16,64]) {
      const durations=[], broadcasts=[], aiDurations=[], aiBroadcasts=[], aiReceipts=[];
      let conflicts=0;
      for (let index=0;index<20;index++) {
        const opId=`interactive_${count}_${index}`;
        const requestId=`batch_${count}_${index}`;
        const args={requestId,expectedRevision:revision,action:'project.batch',args:{steps:stepsFor(count,index,'resource.update')}};
        const aiUpdate=next(message=>message.type==='update' && message.opId===requestId);
        let aiStart=performance.now();
        const action=apply(args);
        const notification=next(message=>message.type === 'update' && message.opId===opId);
        const start=performance.now();
        socket.send(JSON.stringify({type:'op',opId,baseRevision:revision,ops:[{kind:'project:rename',
          name:`并行编辑 ${count}/${index}`}]}));
        const update=await notification;
        durations.push(performance.now()-start);
        broadcasts.push(update.bytes);
        let result=await action;
        revision=update.message.changes.revision;
        if (result.data?.code === 'STALE_REVISION') {
          conflicts++;
          aiStart=performance.now();
          result=await apply({...args,expectedRevision:revision});
        }
        checked(result);
        const event=await aiUpdate;
        aiDurations.push(performance.now()-aiStart);
        aiBroadcasts.push(event.bytes);
        aiReceipts.push(result.bytes);
        revision=Math.max(revision,result.data.revision);
      }
      const p95 = values => Math.round(values.sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1]);
      console.log(JSON.stringify({steps:count,concurrentSaveP95Ms:p95(durations),saveBroadcastP95Bytes:p95(broadcasts),
        aiSaveP95Ms:p95(aiDurations),aiBroadcastP95Bytes:p95(aiBroadcasts),aiReceiptP95Bytes:p95(aiReceipts),
        aiSuccessful:aiDurations.length,aiConflicts:conflicts,snapshotBytes:starting.bytes}));
    }
  } finally {
    socket?.terminate();
    await app?.close();
    if (dirname(dataDir)===temporary && basename(dataDir).startsWith('wenshu-action-benchmark-')) await rm(dataDir,{recursive:true,force:true});
  }
}
