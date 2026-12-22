import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {accessMode} from './project-access.js';
import {wpsPersonalRole,contentRole} from './wps-policy.js';
import {smartAutomationContactId} from '../public/core/smart-document-contact-actor.js';

const secret=()=>randomBytes(32).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest('base64url');
const id=value=>typeof value==='string'&&/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value);
const opaque=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
const grantId=value=>typeof value==='string'&&/^mg_[a-f0-9]{32}$/.test(value);
const roleOk=role=>role==='reader'||role==='editor';
const clean=(s,max)=>typeof s==='string'&&s&&s.length<=max&&s.trim()===s&&!/[\u0000-\u001f\u007f]/u.test(s);
const personalName=value=>clean(value,48)&&!/^(?:[络洛]简\s*mcp|访客|本机用户)$/iu.test(value);
const nickname=name=>name.slice(0,48).replace(/[\uD800-\uDBFF]$/u,'').trimEnd();
const limit=128;
const fits=(actual,requested)=>actual==='editor'||actual==='reader'&&requested==='reader';

// The database contains only hashes. The opaque device credential cannot be
// used as a project bearer, a WPS cookie or a management credential.
export function normalizeMcpGrants(value,mode,appId){
  if(value===undefined)return {};
  const invalid=()=>{throw Error('本机 MCP 授权记录无效');};
  if(!Array.isArray(value)||value.length>limit)invalid();
  const seen=new Set();
  const grants=value.map(item=>{
    if(!item||!grantId(item.id)||seen.has(item.id)||!opaque(item.hash)||seen.has(item.hash)||
       !roleOk(item.role)||!clean(item.nickname,48)||!Number.isSafeInteger(item.issuedAt)||item.issuedAt<0||
       item.mode!==mode||Boolean(item.identity)!==(mode==='wps'))invalid();
    seen.add(item.id);seen.add(item.hash);
    const {id,hash,role,nickname,issuedAt,identity}=item;
    const grant={id,hash,role,nickname,issuedAt,mode};
    if(identity){
      if(identity.appId!==appId||!clean(identity.companyId,256)||!clean(identity.userId,256)||!clean(identity.name,256))invalid();
      grant.identity={appId,companyId:identity.companyId,userId:identity.userId,name:identity.name};
      if(item.pageScope!==undefined){
        if(!opaque(item.pageScope))invalid();
        grant.pageScope=item.pageScope;
      }
    }
    return grant;
  });
  return grants.length?{mcpGrants:grants}:{};
}

// Password changes and mode changes invalidate every device. A WPS update
// preserves unrelated personal approvals but cannot reinstate a removed user.
export function retainMcpGrants(previous,next){
  if(!previous.mcpGrants)return;
  if(!previous.wpsAccess&&!next.wpsAccess&&accessMode(previous)===accessMode(next)&&
     previous.password===next.password&&previous.readerPassword===next.readerPassword)return;
  delete next.mcpGrants;
  if(!previous.wpsAccess||!next.wpsAccess)return;
  const before=previous.wpsAccess,after=next.wpsAccess;
  const retainedGroups=(before.groups??[]).every(group=>after.groups?.some(nextGroup=>
    nextGroup.groupId===group.groupId&&nextGroup.companyId===group.companyId&&nextGroup.kind===group.kind&&fits(contentRole(nextGroup.role),contentRole(group.role))));
  const grants=previous.mcpGrants.filter(({role,identity,pageScope})=>{
    // A page-only consent is bound to the approved policy. Changing that
    // policy requires fresh consent, without revoking other project grants.
    if(pageScope)return false;
    const personal=wpsPersonalRole(after,identity);
    if(personal!==undefined)return fits(personal,role);
    return wpsPersonalRole(before,identity)===undefined&&retainedGroups;
  });
  if(grants.length)next.mcpGrants=grants;
}

export function mcpActor(session,request,delegated){
  const remote=delegated?.grant;
  if(remote&&!remote.resource.endsWith('/mcp'))return;
  if(!remote&&!session.mcpGrantId&&request?.headers['x-luojian-client']!=='mcp')return;
  const subjectId=remote?.subjectId||(session.wpsIdentity&&smartAutomationContactId(session.wpsIdentity));
  return {kind:'mcp',clientId:remote?.clientId||session.mcpGrantId||session.clientId,
    name:session.nickname,at:Date.now(),...(subjectId&&{subjectId})};
}

export function createMcpLogin({rooms,getRoom,mcpScope,wps,accessDirectory,bodyJSON,json,RequestError,rate,
  verifyProjectPassword,sessionFor,issue,saveState,disconnect,trustedProxy}){
  const pending=new Map();
  const fail=(status,code,message)=>{throw new RequestError(status,code,message);};
  const invalid=()=>fail(400,'MCP_INVALID_INPUT','MCP 授权参数无效。');
  const expired=()=>fail(401,'MCP_LOGIN_REQUIRED','本机 MCP 授权失效，请重新登录并授权。');
  const stale=()=>fail(410,'MCP_LOGIN_EXPIRED','授权请求已过期或已处理，请从 MCP 重新发起。');
  const exact=(input,keys)=>{if(Object.keys(input).some(k=>!keys.includes(k)))invalid();};
  const hash=(record,secret)=>digest(JSON.stringify(['local-mcp-v1',mcpScope,record.project.id,record.project.createdAt,secret]));
  function prune(){
    for(const [key,item] of pending)if(item.expiresAt<=Date.now())pending.delete(key);
  }
  function transaction(key){
    const item=pending.get(key);
    if(!item||item.expiresAt<=Date.now()||rooms.get(item.projectId)!==item.room||
      item.revision!==(item.room.record.accessRevision??0))stale();
    return item;
  }
  function start(input,ip){
    rate('mcp-start:'+ip,30);
    exact(input,['projectId','challenge','role']);
    if(!id(input.projectId)||!opaque(input.challenge)||input.role!==undefined&&!roleOk(input.role))invalid();
    const room=getRoom(input.projectId);
    prune();
    if(pending.size>=512)fail(429,'MCP_LOGIN_BUSY','待授权请求较多，请稍后重试。');
    const requestId=secret(),expiresAt=Date.now()+300000;
    pending.set(requestId,{...input,room,expiresAt,revision:room.record.accessRevision??0});
    return {requestId,expiresAt};
  }
  function info(requestId,request){
    const tx=transaction(requestId);
    if(tx.approved||tx.denied)stale();
    const record=tx.room.record,mode=accessMode(record);
    const entry=mode==='wps'?wps.loginEntry(request):null;
    const loginOrigin=entry?.loginOrigin?.startsWith('https://')?entry.loginOrigin:undefined;
    const loginError=!loginOrigin&&entry?.problem;
    return {projectId:tx.projectId,projectName:record.discoverable===false?'':record.project.name,
      accessMode:mode,role:tx.role??'auto',expiresAt:tx.expiresAt,loginOrigin,...(entry?.entryMode&&{entryMode:entry.entryMode}),...(loginError&&{loginError})};
  }
  async function browserIdentity(tx,request){
    const record=tx.room.record;
    if(accessMode(record)==='wps'){
      wps.assertPolicy(record.wpsAccess);
      const user=wps.current(request,false);
      if(!user)return;
      rate('mcp-wps-check:'+user.id,60);
      await accessDirectory.prepare(record.wpsAccess,user.identity,{fresh:true});
      const scope=accessDirectory.scope(record.wpsAccess,user.identity),actual=scope.role;
      if(!actual)fail(403,'WPS_NOT_MEMBER',accessDirectory.denialMessage(record.wpsAccess,user.identity));
      if(tx.role==='editor'&&actual!=='editor')fail(403,'READ_ONLY','当前账号只有阅读权限，请以阅读身份发起授权。');
      const {appId,companyId,userId}=user.identity;
      const name=user.identity.name||'WPS 用户';
      const role=tx.role??actual;
      const pageScope=fits(contentRole(scope.base),role)?undefined:digest(JSON.stringify(scope));
      return {binding:user.id,role,pageScope,avatarUrl:user.identity.avatarUrl,
        nickname:nickname(name),identity:{appId,companyId,userId,name}};
    }
    // The existing httpOnly media cookie is scoped to this project's assets.
    // The consent page never has to read a bearer or scan another browser tab.
    const prefix='lw_media_'+tx.projectId+'=';
    const cookies=(request.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));
    if(cookies.length!==1)return;
    let session;
    try{session=sessionFor(cookies[0].slice(prefix.length),tx.projectId);}catch{return;}
    if(session.mcpGrantId||!personalName(session.nickname)||!fits(session.role,tx.role??session.role))return;
    return {binding:session.token,role:tx.role??session.role,nickname:session.nickname};
  }
  async function decide(request,input,projectId,ip){
    if(!request.headers.origin||request.headers.authorization||request.headers['sec-fetch-site']&&request.headers['sec-fetch-site']!=='same-origin')
      fail(403,'ORIGIN_FORBIDDEN','请从本机浏览器中的络简授权页面确认。');
    const {requestId,decision}=input,tx=transaction(requestId);
    if(tx.projectId!==projectId||tx.denied||tx.approved)stale();
    if(tx.busy)fail(409,'MCP_LOGIN_BUSY','授权正在处理。');
    if(decision==='deny'){tx.denied=true;delete tx.candidate;return {approved:false};}
    if(!['check','approve'].includes(decision))invalid();
    exact(input,['requestId','decision','identityKey','nickname','password','role']);
    tx.busy=true;
    try{
      const record=tx.room.record;
      if(decision==='check'){
        const candidate=await browserIdentity(tx,request);
        transaction(requestId);
        tx.candidate=candidate&&{...candidate,key:secret()};
        return candidate?{signedIn:true,nickname:candidate.nickname,role:candidate.role,identityKey:tx.candidate.key,
          ...(candidate.pageScope&&{pageScoped:true}),...(candidate.avatarUrl&&{avatarUrl:candidate.avatarUrl})}:{signedIn:false};
      }
      rate('auth:'+ip,30);
      let approved;
      if(input.identityKey!==undefined){
        exact(input,['requestId','decision','identityKey']);
        const current=await browserIdentity(tx,request);
        if(!current||!tx.candidate||tx.candidate.key!==input.identityKey||
           current.binding!==tx.candidate.binding||current.nickname!==tx.candidate.nickname||current.role!==tx.candidate.role||current.pageScope!==tx.candidate.pageScope)
          fail(409,'MCP_IDENTITY_CHANGED','登录身份或权限已变化，请刷新授权页面。');
        approved=current;
      }else{
        if(record.accessMode==='wps')fail(401,'WPS_LOGIN_REQUIRED','请先登录 WPS 账号。');
        if(!roleOk(input.role)||tx.role&&input.role!==tx.role)invalid();
        if(!personalName(input.nickname))fail(400,'NICKNAME_REQUIRED','请填写本人的协作昵称，不能使用通用署名。');
        await verifyProjectPassword(record,input.role,input.password);
        approved={role:input.role,nickname:input.nickname};
      }
      transaction(requestId);
      tx.approved=approved;
      delete tx.candidate;
      return {approved:true,nickname:approved.nickname,role:approved.role};
    }finally{tx.busy=false;}
  }
  function validate(record,grant){
    if(!grant||grant.mode!==accessMode(record))expired();
    if(grant.identity){
      wps.assertPolicy(record.wpsAccess);
      const scope=accessDirectory.scope(record.wpsAccess,grant.identity);
      if(!fits(scope.role,grant.role))expired();
      if(grant.pageScope&&grant.pageScope!==digest(JSON.stringify(scope)))expired();
    }
  }
  async function exchange(tx,requestId,request){
    const {nickname,role,identity,binding}=tx.approved;
    if(identity){
      const principal=wps.get(binding);
      if(!principal)expired();
      await accessDirectory.prepare(tx.room.record.wpsAccess,identity);
    }
    const credential=secret();
    const record=tx.room.record;
    const grant={id:'mg_'+randomBytes(16).toString('hex'),hash:hash(record,credential),role,nickname,
      issuedAt:Date.now(),mode:accessMode(record),...(identity&&{identity})};
    if(tx.approved.pageScope)grant.pageScope=tx.approved.pageScope;
    function guard(current){
      transaction(requestId);
      if(identity&&!wps.get(binding))expired();
      if(binding&&!identity&&sessionFor(binding,tx.projectId).nickname!==nickname)expired();
      validate(current,grant);
    }
    await saveState(tx.projectId,previous=>{
      guard(previous);
      const grants=previous.mcpGrants??[];
      if(grants.length>=limit)fail(409,'MCP_GRANT_LIMIT','此工程的本机授权已满，请在服务管理页撤销闲置授权。');
      return {...previous,mcpGrants:[...grants,grant]};
    },guard);
    pending.delete(requestId);
    try{return {state:'approved',grant:credential,...issue(tx.projectId,grant,request)};}
    catch(error){
      await revoke(tx.projectId,grant.id).catch(()=>{});
      throw error;
    }
  }
  async function poll(input,request){
    exact(input,['requestId','verifier']);
    const tx=transaction(input.requestId);
    if(!opaque(input.verifier)||!timingSafeEqual(Buffer.from(tx.challenge),Buffer.from(digest(input.verifier))))
      fail(403,'MCP_PROOF_INVALID','MCP 授权校验失败。');
    if(tx.denied){pending.delete(input.requestId);fail(403,'MCP_LOGIN_DENIED','已取消授权。');}
    if(!tx.approved||tx.busy)return {state:'pending'};
    tx.busy=true;
    try{return await exchange(tx,input.requestId,request);}finally{tx.busy=false;}
  }
  async function revoke(projectId,id){
    if(!grantId(id))invalid();
    await saveState(projectId,previous=>{
      const remaining=previous.mcpGrants?.filter(item=>item.id!==id);
      if(!remaining||remaining.length===previous.mcpGrants.length)expired();
      const next={...previous,mcpGrants:remaining};
      if(!remaining.length)delete next.mcpGrants;
      return next;
    });
    await disconnect(id);
    return {revoked:true};
  }
  function list(){
    const grants=[];
    for(const {record} of rooms.values())for(const grant of record.mcpGrants??[]){
      const {id,nickname,role,issuedAt,identity}=grant;
      grants.push({projectId:record.project.id,projectName:record.project.name,id,nickname,role,issuedAt,
        ...(identity&&{subjectId:smartAutomationContactId(identity)})});
    }
    return {grants};
  }
  async function route(request,response,url,decision){
    const ip=request.socket.remoteAddress;
    if(!request.socket.encrypted&&!(trustedProxy(ip)&&request.headers['x-forwarded-proto']==='https'))
      fail(403,'HTTPS_REQUIRED','请通过 HTTPS 登录并授权本机 MCP。');
    if(url.search)invalid();
    const infoPath=/^\/api\/mcp-login\/info\/([\w-]{43})$/.exec(url.pathname);
    if(infoPath&&request.method==='GET')return json(response,200,info(infoPath[1],request));
    if(request.method!=='POST')fail(405,'METHOD_NOT_ALLOWED','请使用 POST。');
    const input=await bodyJSON(request,4096);
    if(decision)return json(response,200,await decide(request,input,decision,ip));
    const operation=url.pathname.slice('/api/mcp-login/'.length);
    if(operation==='start')return json(response,200,start(input,ip));
    if(operation==='poll')return json(response,200,await poll(input,request));
    if(!['resume','revoke'].includes(operation))invalid();
    exact(input,['projectId','grant']);
    if(!id(input.projectId)||!opaque(input.grant))invalid();
    rate('mcp-resume:'+ip,120);
    const room=getRoom(input.projectId),record=room.record;
    const proof=hash(record,input.grant);
    const grant=record.mcpGrants?.find(item=>item.hash===proof);
    if(!grant)expired();
    if(operation==='revoke')return json(response,200,await revoke(input.projectId,grant.id));
    if(grant.identity)await accessDirectory.prepare(record.wpsAccess,grant.identity);
    if(getRoom(input.projectId)!==room||!room.record.mcpGrants?.includes(grant))expired();
    validate(room.record,grant);
    return json(response,200,issue(input.projectId,grant,request));
  }
  return {route,prune,list,revoke};
}
