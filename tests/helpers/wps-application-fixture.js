import {fixtureGrants} from './wps-access-fixture.js';
import http from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {createApp} from '../../server/app.js';

/** Local OAuth authority for application tests; no WPS account or network used. */
export async function hostWpsApplication({configured=true,wpsDepartmentDirectory,wpsEnterpriseContacts=false,wpsPartnerContacts=false,wpsCloudFiles,wpsCloudDbsheet,wpsCloudRelationFiles,wpsCloudWiki=false,wpsMessageProvider,wpsMessageGroups,wpsCardCallback,automationNow,automationTickMs,profileAvatars={},profileNames={}}={}){
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-wps-browser-'));
 let actor='owner',application;const codes=new Map(),tokens=new Map();
 const authority=http.createServer((request,response)=>{
  const url=new URL(request.url,'http://127.0.0.1');
  if(url.pathname==='/authorize'){
   const state=url.searchParams.get('state');if(!/^(?:cloud_|relation_|wiki_)?[A-Za-z0-9_-]{43}$/.test(state||'')){response.writeHead(400);return response.end();}
   response.setHeader('Content-Type','text/html; charset=utf-8');return response.end(`<!doctype html><meta charset="utf-8"><title>本机 WPS 协议夹具</title><form action="/accept"><input type="hidden" name="state" value="${state}"><p>合成测试身份：${actor}</p><button data-test-wps-approve>确认测试登录</button></form>`);
  }
  if(url.pathname==='/accept'){
   const state=url.searchParams.get('state');if(!/^(?:cloud_|relation_|wiki_)?[A-Za-z0-9_-]{43}$/.test(state||'')){response.writeHead(400);return response.end();}
   const code=randomBytes(16).toString('hex');codes.set(code,actor);const callback=new URL('/api/auth/wps/callback',`http://127.0.0.1:${application.port}`);callback.search=new URLSearchParams({state,code});response.writeHead(303,{Location:callback.href});return response.end();
  }
  response.writeHead(404);response.end();
 });
 await new Promise(resolve=>authority.listen(0,'127.0.0.1',resolve));
 const authorityUrl=`http://127.0.0.1:${authority.address().port}`;
 const client={appId:'browser_fixture_app',redirectUri:'http://127.0.0.1/api/auth/wps/callback',authorizationUrl(state){return `${authorityUrl}/authorize?state=${state}`;},async exchangeCode(code){const id=codes.get(code);if(!id)throw Error('invalid test authorization');codes.delete(code);const token=randomBytes(24).toString('hex');tokens.set(token,id);return {accessToken:token,expiresIn:3600,tokenType:'bearer'};},async fetchUser(token){const id=tokens.get(token);if(!id)throw Error('invalid test token');tokens.delete(token);return {id,companyId:'company',name:profileNames[id]||`WPS测试${id}`,...(profileAvatars[id]?{avatar:profileAvatars[id]}:{})};}};
 if(wpsCloudFiles)client.cloudFilesAuthorizationUrl=state=>`${authorityUrl}/authorize?state=${state}&flow=cloud-files`;
 if(wpsCloudDbsheet)client.cloudRelationsAuthorizationUrl=state=>`${authorityUrl}/authorize?state=${state}&flow=cloud-relations`;
 if(wpsCloudWiki)client.cloudWikiAuthorizationUrl=state=>`${authorityUrl}/authorize?state=${state}&flow=cloud-wiki`;
 const grants=fixtureGrants();
 try{application=await createApp({...grants.options,dataDir,wpsOAuthClient:configured?client:null,wpsDepartmentDirectory,wpsEnterpriseContacts,wpsPartnerContacts,wpsCloudFiles,wpsCloudDbsheet,wpsCloudRelationFiles,wpsCloudWiki,wpsMessageProvider,wpsMessageGroups,wpsCardCallback,automationNow,automationTickMs});}
 catch(error){await new Promise(resolve=>authority.close(resolve));await rm(dataDir,{recursive:true,force:true});throw error;}
 const url=`http://127.0.0.1:${application.port}`;client.redirectUri=url+'/api/auth/wps/callback';
 const request=async(route,{body,token,cookie,method=body===undefined?'GET':'POST'}={})=>{
  if(route==='/api/projects')body=grants.seed(body);
  const response=await fetch(url+route,{method,redirect:'manual',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`} : {}),...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const source=await response.text();let data;try{data=JSON.parse(source);}catch{data=source;}return {status:response.status,data,headers:response.headers};
 };
 return {url,dataDir,authorityUrl,request,updateGrants:(projectId,members,groups)=>grants.update(application,projectId,members,groups),
  browseDirectory:(projectId,kind)=>grants.request(application,'/'+projectId+'/directory?kind='+kind),
  tickSmartNotifications:application.tickSmartNotifications,setActor(id){if(!['owner','reader','editor','outsider'].includes(id))throw Error('unknown fixture identity');actor=id;},
  async nodeLogin(id='owner'){
   actor=id;const start=await request('/api/auth/wps/start'),binding=start.headers.getSetCookie()[0].split(';')[0],state=new URL(start.headers.get('location')).searchParams.get('state');
   const accepted=await fetch(`${authorityUrl}/accept?state=${state}`,{redirect:'manual'}),target=new URL(accepted.headers.get('location'));
   const complete=await request(target.pathname+target.search,{cookie:binding});const value=complete.headers.getSetCookie().find(value=>value.startsWith('lw_wps_identity='));if(!value)throw Error('fixture login did not create identity');return value.split(';')[0];
  },
  async nodeAuthorizeCloud(cookie,{relation=false,wiki=false}={}){
   const start=await request(`/api/auth/wps/${wiki?'cloud-wiki':relation?'cloud-relations':'cloud-files'}/start`,{cookie});
   if(start.status!==302)throw Error(`fixture cloud authorization did not start (${start.status})`);
   const binding=start.headers.getSetCookie()[0].split(';')[0],state=new URL(start.headers.get('location')).searchParams.get('state');
   const accepted=await fetch(`${authorityUrl}/accept?state=${state}`,{redirect:'manual'}),target=new URL(accepted.headers.get('location'));
   return request(target.pathname+target.search,{cookie:`${cookie}; ${binding}`});
  },
  async close(){await application.close();await new Promise(resolve=>{authority.close(resolve);authority.closeAllConnections();});await rm(dataDir,{recursive:true,force:true});}
 };
}
