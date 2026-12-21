import {randomBytes,timingSafeEqual} from 'node:crypto';
import {createWpsOAuthClient} from './wps-oauth-client.js';
import {createWpsAvatarStore} from './wps-avatar.js';
import {isWorkspaceDomain,wpsOriginMismatch} from '../public/core/workspace-origin.js';

const DAY=86400000,STATE_TTL=600000,COMPLETE='/wps-auth-complete.html';
const LOGIN_STATE='lw_wps_state';
const stateTokenPattern=/^[A-Za-z0-9_-]{43}$/u;
const callbackErrors=new Set(['WPS_CONFIG_INVALID','WPS_TIMEOUT','WPS_NETWORK_ERROR','WPS_HTTP_ERROR','WPS_OAUTH_REJECTED','WPS_USER_REJECTED','WPS_UNAVAILABLE','WPS_STATE_INVALID','WPS_AUTH_DENIED','WPS_CODE_INVALID','WPS_RESPONSE_INVALID',
 'WPS_IDENTITY_INVALID','WPS_SESSION_EXPIRED','SERVER_BUSY','WPS_CLOUD_FILES_UNAVAILABLE','WPS_CLOUD_WIKI_UNAVAILABLE','WPS_CLOUD_SESSION_INVALID','WPS_CLOUD_IDENTITY_MISMATCH']);
const token=()=>randomBytes(32).toString('base64url');
function fail(status,code,message){throw Object.assign(new Error(message),{status,code});}
function cookie(request,name){const matches=(request.headers.cookie||'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(name+'='));return matches.length===1?matches[0].slice(name.length+1):'';}
function setCookie(request,response,name,value,maxAge){const secure=request.socket.encrypted||request.headers['x-forwarded-proto']==='https',cookiePath=name==='lw_wps_identity'?'/api':'/api/auth/wps',valueText=`${name}=${value}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`,previous=response.getHeader('Set-Cookie');response.setHeader('Set-Cookie',[...(Array.isArray(previous)?previous:previous?[previous]:[]),valueText]);}
function redirect(response,url,status=303){response.writeHead(status,{Location:url,'Cache-Control':'no-store'});response.end();}
const validString=(value,max=256)=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);

function browserOrigin(request){
 const scheme=request.socket.encrypted||request.headers['x-forwarded-proto']==='https'?'https:':'http:';
 const host=request.headers.host;
 if(!host||/[\s@/?#\\%]/.test(host))return null;
 return URL.parse(scheme+'//'+host);
}

/** Opaque browser login sessions. Provider codes/tokens are never persisted or returned. */
export function createWpsAuthentication({client,env=process.env,workspaceOrigin=()=>'',canonicalOrigin,entryMode,isReservedDomain,onAuthResult,onLogout=async()=>{},onCloudRelationsAuthorized,now=Date.now,maxIdentities=10000,cloudFilesEnabled=false,cloudRelationsEnabled=false,wikiEnabled=false}={}){
 if(typeof now!=='function'||!Number.isSafeInteger(maxIdentities)||maxIdentities<1||maxIdentities>10000)throw new Error('WPS 身份会话配置无效');
 const avatars=createWpsAvatarStore();
 let configured=client,callback,domainClient,createClient,message='WPS 登录未配置。';
 if(client===undefined){
  const appId=env.WENSHU_WPS_APP_ID,appSecret=env.WENSHU_WPS_APP_SECRET,redirectUri=env.WENSHU_WPS_REDIRECT_URI;
  if(appId||appSecret||redirectUri)try{
   createClient=uri=>createWpsOAuthClient({appId,appSecret,redirectUri:uri});
   configured=createClient(redirectUri);
   const url=new URL(redirectUri);
   if(url.pathname!=='/api/auth/wps/callback'||['code','state','error'].some(key=>url.searchParams.has(key))){
    configured=null;message='WPS 回调地址应使用 /api/auth/wps/callback，不能预设授权参数。';
   }else callback=url;
  }catch{configured=null;message='请检查服务器的 WPS 应用 ID、密钥和回调地址配置。';}
 }
 let available=false;
 try{const url=new URL(configured?.redirectUri);available=!!configured&&validString(configured.appId,128)&&/^[A-Za-z0-9_-]+$/.test(configured.appId)&&['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.hash&&['authorizationUrl','exchangeCode','fetchUser'].every(method=>typeof configured[method]==='function');}catch{}
 const states=new Map(),identities=new Map(),loginAttempts=new Map();
 // Only explicit server configuration can nominate an external OAuth origin.
 function effectiveRedirectUri(){
  const origin=canonicalOrigin?.();
  return available&&origin?origin+'/api/auth/wps/callback':'';
 }
 function domainRedirectUri(request){
  if(canonicalOrigin)return '';
  if(!available||!callback||callback.search)return '';
  const site=URL.parse(workspaceOrigin(request));
  if(site?.protocol!=='https:'||!isWorkspaceDomain(site)||site.origin===callback.origin)return '';
  return site.origin+'/api/auth/wps/callback';
 }
 function loginEntry(request){
  if(!available)return {problem:message};
  if(canonicalOrigin){
   const loginOrigin=canonicalOrigin();
   if(!loginOrigin)return {problem:'服务访问地址不可用，请管理员检查网卡和端口。'};
   if(browserOrigin(request)?.origin===loginOrigin&&request.socket.encrypted)return {loginOrigin};
   return {problem:'访问地址已切换，请从 '+loginOrigin+' 重新登录 WPS。',loginOrigin,secureOrigin:loginOrigin,entryMode};
  }
  if(!callback)return {loginOrigin:new URL(configured.redirectUri).origin};
  const current=browserOrigin(request);
  if(!workspaceOrigin(request)&&current&&!isWorkspaceDomain(current)&&isWorkspaceDomain(callback)){
   return {problem:'WPS 回调仍使用旧站点（'+callback.origin+'）。请管理员在「WPS 配置」和 WPS 开放平台登记相同的 HTTPS 内网 IP 回调地址。'};
  }
  // Keep a deliberately registered HTTPS domain working while a second
  // trusted entry is being rolled out. Never prefer a legacy IP this way.
  if(current?.origin===callback.origin&&callback.protocol==='https:'&&isWorkspaceDomain(callback)&&!isReservedDomain?.(callback.hostname)){
   return {loginOrigin:callback.origin};
  }
  const domainUri=domainRedirectUri(request);
  const destination=domainUri?new URL(domainUri):callback;
  const loginOrigin=destination.origin;
  // A saved callback alone cannot establish that the reserved hostname has
  // passed its TLS checks. The exact verified connection is also accepted.
  if(isReservedDomain?.(destination.hostname)&&workspaceOrigin(request)!==loginOrigin){
   return {problem:'WPS 回调地址尚未通过 HTTPS 验证，请管理员核对工作空间地址和证书。'};
  }
  if(current?.origin===loginOrigin)return {loginOrigin};
  if(!current||isWorkspaceDomain(current)&&(!isWorkspaceDomain(destination)||destination.protocol!=='https:')){
   return {problem:wpsOriginMismatch};
  }
  const problem='请从 '+loginOrigin+' 打开络简再登录 WPS，或联系管理员检查回调地址和反向代理配置。';
  return destination.protocol==='https:'?{problem,loginOrigin,secureOrigin:loginOrigin}:{problem};
 }
 function providerFor(entry){
  if(!callback||entry.loginOrigin+'/api/auth/wps/callback'===callback.href||!canonicalOrigin&&entry.loginOrigin===callback.origin)return configured;
  const uri=entry.loginOrigin+'/api/auth/wps/callback';
  if(domainClient?.redirectUri!==uri)domainClient=createClient(uri);
  return domainClient;
 }
 // Consume each OAuth state once, but retain its browser binding through provider I/O.
 function cancelLogins(request){
  const binding=cookie(request,LOGIN_STATE),id=cookie(request,'lw_wps_identity');
  for(const pending of loginAttempts.values()){
   if(pending.binding===binding||(id&&pending.previousId===id)){
    states.delete(pending.state);
    loginAttempts.delete(pending.binding);
   }
  }
 }
 const appId=available?configured.appId:'';
 const makeCloudFlow=(id,prefix,stateCookie,setting,method)=>({id,prefix,stateCookie,method,
  available:available&&setting===true&&typeof configured[method]==='function',states:new Map(),grants:new Map(),attempts:new Map()});
 const cloudFiles=makeCloudFlow('cloud-files','cloud_','lw_wps_cloud_files_state',cloudFilesEnabled,'cloudFilesAuthorizationUrl');
 const cloudRelations=makeCloudFlow('cloud-relations','relation_','lw_wps_cloud_relations_state',cloudRelationsEnabled,'cloudRelationsAuthorizationUrl');
 const cloudWiki=makeCloudFlow('cloud-wiki','wiki_','lw_wps_cloud_wiki_state',wikiEnabled,'cloudWikiAuthorizationUrl');
 const cloudFlows=[cloudFiles,cloudRelations,cloudWiki];
 function enabled(){if(!available)fail(503,'WPS_UNAVAILABLE',message);}
 function cloudEnabled(flow){
  if(flow.available)return;
  if(flow===cloudWiki)fail(503,'WPS_CLOUD_WIKI_UNAVAILABLE','当前 WPS 知识库授权未配置。');
  fail(503,'WPS_CLOUD_FILES_UNAVAILABLE','当前 WPS 云文件授权未配置。');
 }
 function get(id){const value=identities.get(id);return value&&value.expiresAt>now()&&value.identity.appId===appId?value:null;}
 function checkExpectedAccount(request,active){
  const expected=request.headers['x-wps-expected-principal'];
  if(expected!==undefined&&active&&encodeURIComponent(JSON.stringify([active.appId,active.companyId,active.userId]))!==expected){
   fail(409,'WPS_IDENTITY_CHANGED','WPS 登录账号已改变，请刷新后再操作。');
  }
 }
 function current(request,required=true){
  enabled();
  const value=get(cookie(request,'lw_wps_identity'));
  if(!value&&required)fail(401,'WPS_LOGIN_REQUIRED','请先登录 WPS 账号。');
  checkExpectedAccount(request,value?.identity);
  return value;
 }
 function removeIdentity(id){
  avatars.remove(identities.get(id)?.identity.avatarUrl);
  identities.delete(id);
  for(const flow of cloudFlows){
   flow.grants.delete(id);
   const attempt=flow.attempts.get(id);
   if(attempt)flow.states.delete(attempt.state);
   flow.attempts.delete(id);
  }
 }
 async function remove(id){if(!id)return;removeIdentity(id);await onLogout(id);}
 async function prune(){
  const time=now();
  const expired=[...identities].filter(([,value])=>value.expiresAt<=time);
  for(const [id]of expired)removeIdentity(id);
  for(const pending of [states,loginAttempts,...cloudFlows.flatMap(flow=>[flow.states,flow.grants,flow.attempts])]){
   for(const [key,value]of pending)if(value.expiresAt<=time)pending.delete(key);
  }
  await Promise.allSettled(expired.map(([id])=>onLogout(id)));
 }
 function cloudGrant(flow,id){
  const grant=flow.grants.get(id);
  if(grant&&grant.expiresAt>now()&&get(id))return grant;
  flow.grants.delete(id);
  return null;
 }
 function clearCloudGrant(flow,id,grant){return !!grant&&flow.grants.get(id)===grant&&flow.grants.delete(id);}

 function begin(request,response,url,flow,provider){
  if(flow)cloudEnabled(flow);
  else enabled();
  const principal=flow?current(request):null;
  const returnTo=url.searchParams.get('returnTo')||COMPLETE;
  if(url.searchParams.getAll('returnTo').length>1||returnTo!==COMPLETE)fail(400,'WPS_RETURN_INVALID','WPS 登录返回地址无效。');
  const flowStates=flow?.states??states;
  if((flow?flowStates:loginAttempts).size>=1000)fail(429,'RATE_LIMITED','WPS 登录请求较多，请稍后重试。');
  const state=(flow?.prefix??'')+token(),binding=token(),redirectUri=provider.redirectUri;
  let target;
  try { target=new URL(flow?provider[flow.method](state):provider.authorizationUrl(state)); }
  catch { fail(503,'WPS_CONFIG_INVALID','WPS 授权地址无效。'); }
  if(!['http:','https:'].includes(target.protocol)||target.username||target.password||target.hash)fail(503,'WPS_CONFIG_INVALID','WPS 授权地址无效。');
  const pending={state,binding,returnTo,redirectUri,workspace:!flow&&url.searchParams.get('workspace')==='1',expiresAt:now()+STATE_TTL,...(principal?{wpsSessionId:principal.id}:{})};
  if(principal){
   const previous=flow.attempts.get(principal.id);
   if(previous)flow.states.delete(previous.state);
   flow.attempts.set(principal.id,pending);
  }else{
   cancelLogins(request);
   pending.previousId=current(request,false)?.id;
   loginAttempts.set(binding,pending);
  }
  flowStates.set(state,pending);
  setCookie(request,response,flow?.stateCookie??LOGIN_STATE,binding,600);
  redirect(response,target.href,302);
 }

 async function finishAuthorization(request,response,url,provider){
  const state=url.searchParams.get('state')??'';
  const flow=cloudFlows.find(item=>state.startsWith(item.prefix)&&stateTokenPattern.test(state.slice(item.prefix.length)));
  const flowStates=flow?.states??states,stateCookie=flow?.stateCookie??LOGIN_STATE;
  const pending=flowStates.get(state);
  let returnTo=COMPLETE,stateVerified=false;
  function checkLogin(){
   if(loginAttempts.get(pending.binding)!==pending||pending.expiresAt<=now()){
    fail(400,'WPS_STATE_INVALID','WPS 登录已取消或被替换。');
   }
  }
  function finishLogin(){
   if(!flow&&stateVerified&&loginAttempts.get(pending.binding)===pending){
    loginAttempts.delete(pending.binding);
    setCookie(request,response,stateCookie,'',0);
   }
  }
  function complete(code){
   onAuthResult?.(code);
   finishLogin();
   if(flow&&stateVerified&&flow.attempts.get(pending.wpsSessionId)===pending){
    flow.attempts.delete(pending.wpsSessionId);
    setCookie(request,response,stateCookie,'',0);
   }
   const query=new URLSearchParams();
   if(flow)query.set('flow',flow.id);
   if(code)query.set('error',code);
   if(!code&&stateVerified&&pending.workspace)return redirect(response,'/?openWorkspace=1');
   redirect(response,query.size?`${returnTo}?${query}`:returnTo);
  }
  function cloudPrincipal(){
   const principal=get(pending.wpsSessionId);
   if(!principal||cookie(request,'lw_wps_identity')!==principal.id
      ||flow.attempts.get(principal.id)!==pending||pending.expiresAt<=now()){
    fail(401,'WPS_CLOUD_SESSION_INVALID','WPS 身份或授权窗口已改变，请重新发起授权。');
   }
   return principal;
  }
  try{
   if(flow)cloudEnabled(flow);
   else enabled();
   const binding=cookie(request,stateCookie),expected=pending&&Buffer.from(pending.binding),received=Buffer.from(binding);
   if(url.searchParams.getAll('state').length!==1||!pending||pending.expiresAt<=now()||pending.redirectUri!==provider.redirectUri
      ||received.length!==expected.length||!timingSafeEqual(received,expected)){
    fail(400,'WPS_STATE_INVALID','WPS 登录状态已失效，请重新登录。');
   }
   flowStates.delete(state);
   stateVerified=true;
   returnTo=pending.returnTo;
   if(flow)cloudPrincipal();
   else{
    checkLogin();
    if(current(request,false)?.id!==pending.previousId)fail(400,'WPS_STATE_INVALID','WPS 身份已改变。');
   }
   if(url.searchParams.has('error'))fail(401,'WPS_AUTH_DENIED','WPS 授权已取消。');
   const code=url.searchParams.get('code');
   if(url.searchParams.getAll('code').length!==1||!validString(code,8192))fail(400,'WPS_CODE_INVALID','WPS 授权码无效。');
   const startedAt=now(),credential=await provider.exchangeCode(code);
   if(!Number.isSafeInteger(credential?.expiresIn)||credential.expiresIn<1)fail(502,'WPS_RESPONSE_INVALID','WPS 凭证有效期无效。');
   if(flow)cloudPrincipal();else checkLogin();
   if(!validString(credential.accessToken,16384)||!/^[\x21-\x7e]+$/u.test(credential.accessToken))fail(502,'WPS_RESPONSE_INVALID','WPS 授权凭证无效。');
   const user=await provider.fetchUser(credential.accessToken);
   if(!flow)checkLogin();
   const identity={appId,companyId:user?.companyId,userId:user?.id,name:user?.name};
   if(!validString(identity.companyId)||!validString(identity.userId)||typeof identity.name!=='string'
      ||identity.name.length>256||/[\u0000-\u001f\u007f]/.test(identity.name)){
    fail(502,'WPS_IDENTITY_INVALID','WPS 返回的账号信息不完整。');
   }
   identity.name=identity.name.trim();
   const principal=flow?cloudPrincipal():null;
   const expiresAt=Math.min(startedAt+DAY,startedAt+credential.expiresIn*1000,principal?.expiresAt??Infinity);
   if(expiresAt<=now())fail(401,'WPS_SESSION_EXPIRED','WPS 身份已过期，请重新登录。');
   if(principal){
    if(identity.companyId!==principal.identity.companyId||identity.userId!==principal.identity.userId){
     fail(403,'WPS_CLOUD_IDENTITY_MISMATCH','请用当前已登录的 WPS 账号授权。');
    }
    flow.grants.set(principal.id,Object.freeze({accessToken:credential.accessToken,expiresAt}));
   }else{
    if(pending.previousId){
     await remove(pending.previousId);
     checkLogin();
     if(expiresAt<=now())fail(401,'WPS_SESSION_EXPIRED','WPS 身份已过期，请重新登录。');
    }
    if(identities.size>=maxIdentities)fail(503,'SERVER_BUSY','WPS 身份会话已满，请稍后重试。');
    finishLogin();
    const id=token();
    const avatarUrl=avatars.register(user.avatar,id);
    if(avatarUrl)identity.avatarUrl=avatarUrl;
    identities.set(id,{id,identity,expiresAt,since:now()});
    setCookie(request,response,'lw_wps_identity',id,Math.max(1,Math.floor((expiresAt-now())/1000)));
   }
   complete();
   if(flow===cloudRelations&&onCloudRelationsAuthorized){
    void Promise.resolve().then(()=>onCloudRelationsAuthorized(principal)).catch(()=>{});
   }
  }catch(error){
   complete(callbackErrors.has(error?.code)?error.code:'WPS_LOGIN_FAILED');
  }
 }

 return {available,loginEntry,domainRedirectUri,effectiveRedirectUri,configurationError:available?'':message,appId,get,current,prune,
  forEachLogin(visit){for(const [id,entry] of identities)if(get(id))visit(id,entry.identity.name,entry.since);},
  cloudFilesAvailable:cloudFiles.available,cloudFileGrant:id=>cloudGrant(cloudFiles,id),clearCloudFileGrant:(id,grant)=>clearCloudGrant(cloudFiles,id,grant),
  cloudRelationsAvailable:cloudRelations.available,cloudRelationGrant:id=>cloudGrant(cloudRelations,id),clearCloudRelationGrant:(id,grant)=>clearCloudGrant(cloudRelations,id,grant),
  cloudWikiAvailable:cloudWiki.available,cloudWikiGrant:id=>cloudGrant(cloudWiki,id),clearCloudWikiGrant:(id,grant)=>clearCloudGrant(cloudWiki,id,grant),
  assertPolicy(policy){enabled();if(policy?.appId!==appId)fail(409,'WPS_APP_MISMATCH','此项目绑定了不同的 WPS 应用，请恢复原应用配置后登录。');},
  async handle(request,response,url,json){
   if(!url.pathname.startsWith('/api/auth/wps/'))return false;
   await prune();
   const endpoint=url.pathname.slice('/api/auth/wps/'.length);
   const entry=loginEntry(request),{problem,secureOrigin}=entry;
   if(endpoint.startsWith('avatar/')&&request.method==='GET'){
    const viewer=!problem&&current(request,false);
    const image=viewer&&!url.search&&await avatars.read(url.pathname,get);
    response.setHeader('Cache-Control','private, no-store');
    response.setHeader('Cross-Origin-Resource-Policy','same-origin');
    response.setHeader('X-Content-Type-Options','nosniff');
    if(!image||!get(viewer.id)){response.writeHead(404);response.end();return true;}
    response.writeHead(200,{'Content-Type':image.mime,'Content-Length':image.bytes.length});
    response.end(image.bytes);
    return true;
   }
   if(endpoint==='status'&&request.method==='GET'){
    const value=problem?null:current(request,false);
    json(response,200,{available:!problem,authenticated:!!value,...(value?{identity:{...value.identity}}:{}),...(problem?{message:problem}:{}),...(secureOrigin&&{secureLogin:true,secureOrigin,entryMode})});
    return true;
   }
   // A secure session cookie must never be relayed back to an HTTP alias.
   // Start at the registered origin so both state and identity bind there.
   if(request.method==='GET'&&secureOrigin&&(endpoint==='workspace'||canonicalOrigin&&endpoint==='start'||
      endpoint==='start'&&request.headers['sec-fetch-mode']==='navigate'&&!url.searchParams.has('workspace'))){
    redirect(response,secureOrigin+'/api/auth/wps/start?workspace=1');return true;
   }
   if(available&&problem)fail(400,'WPS_CONFIG_INVALID',problem);
   if(endpoint==='workspace'&&request.method==='GET'){
    redirect(response,'/api/auth/wps/start?workspace=1');return true;
   }
   const flow=cloudFlows.find(item=>endpoint===item.id+'/start');
   if((endpoint==='start'||flow)&&request.method==='GET'){begin(request,response,url,flow,providerFor(entry));return true;}
   if(endpoint==='callback'&&request.method==='GET'){await finishAuthorization(request,response,url,providerFor(entry));return true;}
   if(endpoint==='logout'&&request.method==='POST'){
    request.resume();
    const active=get(cookie(request,'lw_wps_identity'))?.identity;
    checkExpectedAccount(request,active);
    cancelLogins(request);
    if(active)await remove(cookie(request,'lw_wps_identity'));
    for(const name of ['lw_wps_identity',LOGIN_STATE,...cloudFlows.map(item=>item.stateCookie)])setCookie(request,response,name,'',0);
    json(response,200,{ok:true});return true;
   }
   fail(405,'METHOD_NOT_ALLOWED','此 WPS 登录请求方法不受支持。');
  },
  close(){for(const store of [states,loginAttempts,identities,...cloudFlows.flatMap(flow=>[flow.states,flow.grants,flow.attempts])])store.clear();},
 };
}
