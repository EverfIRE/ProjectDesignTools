import {smartAutomationContactId,wpsContactId} from '../public/core/smart-document-contact-actor.js';

// Keep only display metadata in memory. Client hints never participate in authorization.
const label=value=>typeof value==='string'?value.slice(0,128):'';
function sourceOf(request){
  if(!request)return 'system';
  const path=request.url.split('?',1)[0],h=request.headers;
  if(path.startsWith('/api/local-admin/'))return 'system';
  if(path==='/mcp')return 'mcp';
  if(path.startsWith('/api/ai/v1'))return 'ai';
  if(h['x-luojian-client']==='mcp')return 'mcp';
  return h.origin||h['sec-fetch-site']||h['sec-fetch-dest']||h['x-wenshu-resume']==='1'?'web':'api';
}

const localMcp=session=>typeof session?.mcpGrantId==='string'&&/^mg_[a-f0-9]{32}$/.test(session.mcpGrantId);
const accountTags=new WeakMap();
function accountTag(session){
  const identity=session?.wpsIdentity;
  if(identity?.appId&&identity.companyId&&identity.userId){
    if(!accountTags.has(identity))accountTags.set(identity,smartAutomationContactId(identity).slice(4,14));
    return accountTags.get(identity);
  }
  if(typeof session?.subjectId==='string'&&wpsContactId.test(session.subjectId))return session.subjectId.slice(4,14);
}
function displayActor(session,source){
  if(!session)return {};
  const account=accountTag(session);
  const raw=label(session.wpsIdentity?.name||session.nickname||session.actor);
  const nickname=source==='mcp'?raw.replace(/（(?:AI|MCP)）$/u,''):raw;
  return {nickname,...(account&&{account}),
    ...(source!=='system'&&nickname&&{authProvider:account||session.authProvider==='wps'?'wps':'local'}),
    ...(['reader','editor'].includes(session.role)&&{role:session.role})};
}

// Collect only the bounded project deduplication history. Never copy the
// operation itself, request IDs, grant IDs, project bodies or credentials.
function previousMcpWrites(rooms){
  const items=[];
  for(const {record} of rooms.values()){
    const {project,appliedOperations=[]}=record;
    for(const {actor,revision} of appliedOperations){
      if(actor?.kind!=='mcp'||!Number.isSafeInteger(actor.at)||actor.at<=0||!Number.isSafeInteger(revision))continue;
      if(items.length===100&&actor.at<=items[0].at)continue;
      const row={projectId:project.id,projectName:label(project.name),source:'mcp',action:'修改项目',at:actor.at,
        revision,restored:true,...displayActor({nickname:actor.name,subjectId:actor.subjectId},'mcp')};
      if(items.length===100)items.shift();
      let index=items.length;
      while(index>0&&items[index-1].at>row.at)index--;
      items.splice(index,0,row);
    }
  }
  return items;
}

export function wpsSummary(env,wps,directory){
  let redirectUri='';
  try{
    const url=new URL(env.WENSHU_WPS_REDIRECT_URI);
    if(['https:','http:'].includes(url.protocol)&&url.pathname==='/api/auth/wps/callback')redirectUri=url.origin+url.pathname;
  }catch{}
  redirectUri=wps.effectiveRedirectUri?.()||redirectUri;
  const domainRedirectUri=wps.domainRedirectUri?.();
  return {available:wps.available,appId:label(env.WENSHU_WPS_APP_ID),redirectUri,...(domainRedirectUri&&{domainRedirectUri}),directory:!!directory,
    mailbox:env.WENSHU_WPS_DIRECTORY_MAILBOX==='1',companyId:label(env.WENSHU_WPS_DIRECTORY_COMPANY_ID),
    rootDepartmentId:label(env.WENSHU_WPS_DIRECTORY_ROOT_ID),message:wps.configurationError};
}

export function createRuntimeActivity(rooms,sessions){
  const events=[],recent=previousMcpWrites(rooms),writes=new Set(),visits=new Map(),actors=new WeakMap();
  function log(action,source,session,code,status){
    if(localMcp(session))source='mcp';
    const failed=!!code||status>=400;
    events.push({at:Date.now(),action,source,level:failed?(status>=500?'error':'warn'):'info',
      ...(session&&{...displayActor(session,source),projectId:session.projectId}),
      ...(Number.isInteger(status)&&{status}),...(typeof code==='string'&&/^[A-Z][A-Z0-9_]{1,63}$/.test(code)&&{code})});
    if(events.length>200)events.shift();
  }
  function error(request,failure){
    const path=request.url.split('?',1)[0];
    if(path.startsWith('/api/local-')||path.startsWith('/api/v1/local-'))return;
    const action=path.startsWith('/api/auth/wps/')?'WPS 登录':path.endsWith('/join')?'加入项目':
      path.includes('/assets')?'项目附件':path.endsWith('/actions')||path.endsWith('/operations')?'修改项目':'接口请求';
    log(action,sourceOf(request),actors.get(request),failure.code||'INTERNAL_ERROR',failure.status||500);
  }
  function visit(session,request,source=sourceOf(request),ai=false){
    if(localMcp(session))source='mcp';
    if(request)actors.set(request,session);
    const key=source+':'+session.clientId;
    const now=Date.now();
    const item=visits.get(key)??{since:now,source,ai};
    item.lastSeen=now;
    if(ai)item.session=session;
    else if(item.session?.deref()!==session)item.session=new WeakRef(session);
    visits.delete(key);
    visits.set(key,item);
    if(visits.size>10000)visits.delete(visits.keys().next().value);
    return item;
  }
  function begin(action,project,request,session=actors.get(request),source=sourceOf(request)){
    if(localMcp(session))source='mcp';
    const item={action,source,projectId:project?.id,projectName:label(project?.name),...displayActor(session,source),startedAt:Date.now()};
    writes.add(item);
    return (success,revision,created)=>{
      writes.delete(item);
      if(!success)return;
      if(created){item.projectId=created.id;item.projectName=label(created.name);}
      const at=Date.now();
      const visitor=session&&visits.get(source+':'+session.clientId);
      if(visitor)visitor.lastWrite=at;
      recent.push({...item,at,durationMs:at-item.startedAt,revision});
      if(recent.length>100)recent.shift();
    };
  }
  function snapshot(wps){
    const at=Date.now(),users=[],represented=new Set(),online=new Set();
    const webMembers=new Map(),accounts=new Set();
    const accountKey=identity=>identity&&JSON.stringify([identity.appId,identity.companyId,identity.userId]);
    let userCount=0;
    function add(session,source,item,connected){
      if(session.wpsSessionId)represented.add(session.wpsSessionId);
      const account=source==='web'&&accountKey(session.wpsIdentity);
      const key=account&&JSON.stringify([session.projectId,account]);
      if(account){
        accounts.add(account);
        const prior=webMembers.get(key);
        if(prior){
          prior.since=Math.min(prior.since,item.since);
          prior.lastSeen=Math.max(prior.lastSeen,item.lastSeen);
          if(item.lastWrite)prior.lastWrite=Math.max(prior.lastWrite||0,item.lastWrite);
          return;
        }
      }
      const row={source,...displayActor(session,source),projectId:session.projectId,
        projectName:label(rooms.get(session.projectId)?.record.project.name),
        connected,since:item.since,lastSeen:item.lastSeen,
        lastWrite:item.lastWrite,state:connected?'online':'recent'};
      if(account)webMembers.set(key,row);
      if(++userCount<=200)users.push(row);
    }
    const valid=session=>session&&session.expiresAt>at&&sessions.get(session.token)===session
      &&session.accessRevision===(rooms.get(session.projectId)?.record.accessRevision??0)
      &&(!session.wpsSessionId||wps.get(session.wpsSessionId));
    for(const room of rooms.values())for(const socket of room.clients.values()){
      const session=socket.session;
      if(socket.readyState!==1||!valid(session))continue;
      const source=localMcp(session)?'mcp':'web';
      online.add(source+':'+session.clientId);
      add(session,source,socket.activity,true);
    }
    const offline=[];
    for(const [key,item] of visits){
      const {source}=item,session=item.ai?item.session:item.session.deref();
      if(item.lastSeen<at-300000||(!item.ai&&!valid(session))||!rooms.has(session.projectId)){visits.delete(key);continue;}
      if(online.has(key))continue;
      offline.push([session,item]);
      if(source==='web'&&session.wpsIdentity)accounts.add(accountKey(session.wpsIdentity));
      if(session.wpsSessionId)represented.add(session.wpsSessionId);
    }
    wps.forEachLogin((id,name,since)=>{
      if(represented.has(id))return;
      const account=accountKey(wps.get(id)?.identity);
      if(account&&accounts.has(account))return;
      if(account)accounts.add(account);
      if(++userCount<=200)users.push({source:'web',...displayActor({nickname:name,authProvider:'wps',wpsIdentity:wps.get(id)?.identity},'web'),
        connected:false,since,lastSeen:since,state:'signed-in'});
    });
    for(const [session,item] of offline.reverse())add(session,item.source,item,false);
    const active=[];
    for(const item of writes){
      active.push({...item,durationMs:at-item.startedAt});
      if(active.length===100)break;
    }
    return {at,userCount,users,writeCount:writes.size,writes:active,
      recent:recent.slice().reverse(),events:events.slice().reverse()};
  }
  log('服务启动','system');
  function track(promise,action,project,request,session,source,revision){
    const end=begin(action,project,request,session,source);
    promise.then(result=>end(true,revision,result?.project),error=>{
      end(false);
      if(!request&&(!source||source==='system'))log(action,'system',{projectId:project?.id},error?.code||'STORAGE_ERROR',error?.status||500);
    });
  }
  return {visit,track,snapshot,log,error};
}
