import {randomBytes} from 'node:crypto';
import {smartAutomationContactId} from '../public/core/smart-document-contact-actor.js';
import {currentWpsParticipantNames,normalizeWpsAccess,normalizeWpsMembers} from './wps-policy.js';

// Local service management never issues a project session, impersonates a
// logged-in user, or returns project contents. Scope directory handles to the
// project and its *access* revision so normal edits do not interrupt browsing.
export function createWpsAdminAccess({rooms,getRoom,wps,accessDirectory,signal,RequestError,bodyJSON,json,rate,saveAccess}) {
  const contexts=new WeakMap();
  const fail=(status,code,message)=>{throw new RequestError(status,code,message);};
  function summary({project,wpsAccess:policy}) {
    return {id:project.id,name:project.name,appId:policy.appId,companyId:policy.owner.companyId,
      memberCount:policy.members.filter(item=>item.role!=='deny').length,
      deniedCount:policy.members.filter(item=>item.role==='deny').length,
      groupCount:policy.groups?.filter(item=>item.kind!=='department').length??0,
      departmentCount:policy.groups?.filter(item=>item.kind==='department').length??0};
  }
  function describe(record){
    const {wpsAccess:policy}=record;
    const named=person=>record.wpsParticipantNames?.[smartAutomationContactId({appId:policy.appId,...person})];
    const names=policy.members.flatMap(({companyId,userId})=>{
      const name=named({companyId,userId})||policy.memberNames?.find(m=>m.companyId===companyId&&m.userId===userId)?.name;
      return name?[{companyId,userId,name}]:[];
    });
    return {...summary(record),accessRevision:record.accessRevision??0,access:{
      wpsOwner:{...policy.owner,name:named(policy.owner)},wpsMembers:policy.members,
      wpsGroups:policy.groups??[],wpsMemberNames:names}};
  }
  return async function route(request,response,projectId,directory,query){
    const read=request.method==='GET';
    if(!read&&(!projectId||directory||request.method!=='PUT'))fail(405,'METHOD_NOT_ALLOWED','此请求方法不受支持。');
    if(!projectId){
      const projects=[];
      for(const {record} of rooms.values())if(record.accessMode==='wps')projects.push(summary(record));
      return json(response,200,{projects});
    }
    const room=getRoom(projectId);
    const revision=room.record.accessRevision??0;
    const authorize=()=>{
      if(getRoom(projectId)!==room||room.record.accessMode!=='wps'||(room.record.accessRevision??0)!==revision)
        fail(409,'ACCESS_CHANGED','项目权限已变化，请重新读取名单。');
      wps.assertPolicy(room.record.wpsAccess);
    };
    authorize();
    if(read&&!directory)return json(response,200,describe(room.record));
    const {appId,owner}=room.record.wpsAccess;
    let context=contexts.get(room);
    if(context?.revision!==revision){
      context={revision,clientId:randomBytes(16).toString('hex'),wpsIdentity:{appId,...owner}};
      contexts.set(room,context);
    }
    if(directory){
      rate('admin-directory:'+projectId,120);
      const stop=new AbortController(),cancel=()=>stop.abort();
      response.once('close',cancel);
      try{
        const result=await accessDirectory.browse(context,query,AbortSignal.any([stop.signal,signal]),authorize);
        authorize();
        return json(response,200,result);
      } finally {response.off('close',cancel);}
    }
    const input=await bodyJSON(request,512*1024);
    if(!Number.isSafeInteger(input.expectedAccessRevision)||!Array.isArray(input.wpsMembers)||!Array.isArray(input.wpsGroups)||
       Object.keys(input).some(k=>!['expectedAccessRevision','wpsMembers','wpsGroups'].includes(k)))
      fail(400,'INVALID_INPUT','请提交完整的人员、部门、用户组和权限版本。');
    if(input.expectedAccessRevision!==revision)fail(409,'ACCESS_CHANGED','项目权限已变化，请重新读取名单。');
    const result=await saveAccess(room,authorize,previous=>{
      try {
        const members=normalizeWpsMembers(input.wpsMembers,owner);
        const selections=accessDirectory.selections(context,previous.wpsAccess,members,owner,input.wpsGroups);
        // Preserve verified labels on older records when removing denied
        // users from non-administrative contact lists.
        for(const {companyId,userId,role} of members){
          if(role!=='deny'||selections.memberNames.some(item=>item.companyId===companyId&&item.userId===userId))continue;
          const name=previous.wpsParticipantNames?.[smartAutomationContactId({appId,companyId,userId})];
          if(name)selections.memberNames.push({companyId,userId,name});
        }
        const wpsAccess=normalizeWpsAccess({version:1,appId,owner,members,...selections});
        if(JSON.stringify(wpsAccess)===JSON.stringify(previous.wpsAccess))return null;
        return {wpsAccess,wpsParticipantNames:currentWpsParticipantNames(previous.wpsParticipantNames??{},wpsAccess)};
      } catch(error){fail(400,'INVALID_WPS_MEMBERS',error.message);}
    },describe);
    return json(response,200,result);
  };
}
