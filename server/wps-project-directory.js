import { randomBytes } from 'node:crypto';
import { createBoundedCache } from '../public/core/bounded-cache.js';
import { normalizeWpsAvatarUrl } from '../public/core/wps-identity.js';
import { normalizeWpsGroups, sameWpsAccount, wpsPersonalRole, wpsPermission, contentRole, personalPermission, levels, wpsOwner } from './wps-policy.js';
import { directoryAdminMessage } from './wps-department-directory.js';

const valid = (s,n=256) => typeof s==='string' && !!s && s.length<=n && s===s.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(s);
const key = (session,kind,id) => JSON.stringify([session.clientId,kind,id]);
const directoryError = (status,code,message) => Object.assign(new Error(message),{status,code});

// Never send the provider's paging tokens to the browser. Browsing a directory
// proves a label came from WPS, but is not itself proof of group membership.
export function createWpsProjectDirectory({provider,signal,now=Date.now,RequestError}) {
  const available=typeof provider?.listAccessDirectory==='function';
  const handles=createBoundedCache({maxEntries:4096,maxWeight:4096});
  const labels=createBoundedCache({maxEntries:16384,maxWeight:16384});
  const fail=(status,code,message)=>{throw RequestError?new RequestError(status,code,message):directoryError(status,code,message);};
  const invalid=()=>fail(400,'INVALID_DIRECTORY_CURSOR','通讯录位置已失效，请重新打开访问设置。');
  const unavailable=()=>fail(503,'WPS_DIRECTORY_UNAVAILABLE','无法读取 WPS 组织架构，请检查企业目录配置和应用权限。');
  function remember(session,entry) {
    const id=randomBytes(16).toString('hex');
    handles.set(id,{...entry,session,expiresAt:now()+600000});
    return id;
  }
  function handle(session,id,kind) {
    const item=handles.get(id);
    if(!item||item.expiresAt<=now()||item.session!==session||item.kind!==kind)invalid();
    return item;
  }
  async function read(identity,kind,parentId,cursor,readSignal) {
    if(!available)unavailable();
    let page;
    try {
      page=await provider.listAccessDirectory({identity,kind,parentId,cursor,signal:readSignal});
      readSignal?.throwIfAborted();
    } catch(error) {
      const detail=kind!=='myGroups'&&directoryAdminMessage(error);
      if(detail)fail(error.code==='WPS_DIRECTORY_FORBIDDEN'?403:503,error.code,detail);
      if(error.code==='WPS_DIRECTORY_FORBIDDEN')fail(403,error.code,'WPS 账号或应用没有此目录的访问权限。');
      if(error.code==='WPS_DIRECTORY_CURSOR_INVALID')invalid();
      unavailable();
    }
    if(!Array.isArray(page?.items)||page.items.length>50||
      page.items.some(item=>!valid(item?.id)||!valid(item.name,128)||item.companyId!==undefined&&item.companyId!==identity.companyId)||
      page.nextCursor!==undefined&&(!valid(page.nextCursor)||page.nextCursor===cursor))unavailable();
    return page;
  }
  async function browse(session,query,readSignal,authorize) {
    const kind=query.get('kind');
    if(!['departments','users','groups','groupUsers'].includes(kind)||
      [...query.keys()].some(k=>!['kind','parentId','cursor'].includes(k)||query.getAll(k).length!==1))invalid();
    const parent=query.get('parentId'),cursor=query.get('cursor');
    if(kind==='groups'&&parent!==null||kind==='groupUsers'&&parent===null)invalid();
    const parentId=parent===null?undefined:handle(session,parent,kind==='groupUsers'?'groups':'departments').id;
    const paging=cursor===null?undefined:handle(session,cursor,'cursor');
    if(paging&&(paging.parent!==parent||paging.source!==kind))invalid();
    if(!available)return {available:false,items:[],message:'服务器尚未启用 WPS 企业通讯录，请联系管理员配置企业和根部门。'};
    const {companyId}=session.wpsIdentity;
    const page=await read(session.wpsIdentity,kind,parentId,paging?.cursor,readSignal);
    authorize();
    const items=page.items.map(({id,name,avatarUrl,memberCount})=>{
      const avatar=normalizeWpsAvatarUrl(avatarUrl);
      const item={id,name,companyId,...(avatar?{avatarUrl:avatar}:{})};
      if(kind==='departments'||kind==='groups')item.handle=remember(session,{kind,id});
      if(kind==='groups'&&Number.isSafeInteger(memberCount)&&memberCount>=0)item.memberCount=memberCount;
      const type=kind==='departments'?'department':kind==='groups'?'group':'user';
      labels.set(key(session,type,id),{name,expiresAt:now()+3600000});
      return item;
    });
    const nextCursor=page.nextCursor&&remember(session,{kind:'cursor',source:kind,parent,cursor:page.nextCursor});
    return {available:true,items,...(nextCursor?{nextCursor}:{})};
  }
  function selections(session,previous,members,owner,requested) {
    const lookup=(kind,id)=>{
      if(!session)return;
      const entry=labels.get(key(session,kind,id));
      if(entry&&entry.expiresAt>now())return entry.name;
    };
    const prior=previous?.groups??[];
    const groups=requested===undefined?prior:normalizeWpsGroups(requested,owner).map(group=>{
      const name=lookup(group.kind??'group',group.groupId)??prior.find(g=>g.kind===group.kind&&g.groupId===group.groupId)?.name;
      if(!name)throw Error('请在当前工程的 WPS 通讯录中重新选择部门或用户组。');
      return {...group,name};
    });
    const memberNames=[];
    for(const {companyId,userId} of members){
      const name=(companyId===owner.companyId&&lookup('user',userId))||
        previous?.memberNames?.find(item=>sameWpsAccount(item,{companyId,userId}))?.name;
      if(!name&&!previous?.members.some(item=>sameWpsAccount(item,{companyId,userId})))
        throw Error('请在当前工程的 WPS 通讯录中重新选择人员。');
      if(name)memberNames.push({companyId,userId,name});
    }
    return {groups,memberNames};
  }

  // Membership is scoped to the verified login object. No client-supplied
  // account, role, group list or saved snapshot is used as proof of access.
  const groups=new WeakMap(), departments=new WeakMap();
  // A saved policy must not accept a query started before that save. Other
  // projects can keep using the same login's unexpired membership evidence.
  const minimumGeneration=new WeakMap();
  let generation=0;
  function policyChanged(policy){
    minimumGeneration.set(policy,++generation);
  }
  function verified(cache,identity,policy){
    const item=cache.get(identity);
    return item?.expiresAt>now()&&item.generation>=(minimumGeneration.get(policy)??0)?item.ids:undefined;
  }
  function role(policy,identity){return contentRole(permission(policy,identity));}
  function permission(policy,identity){
    return wpsPermission(policy,identity,verified(groups,identity,policy),verified(departments,identity,policy));
  }
  const organizationGrants=policy=>[...(policy.groups??[]),...(policy.pages??[]).flatMap(p=>p.groups??[])];
  // Only describe this verified account. Do not disclose the project's roster.
  function denialMessage(policy,identity){
    const prefix='此 WPS 账号未获此项目授权。';
    if(identity.companyId!==policy.owner.companyId||identity.appId!==policy.appId)
      return prefix+'当前登录身份与工程所属企业或应用不一致，请核对 WPS 账号。';
    if(personalPermission(policy,identity)===null)
      return prefix+'个人权限为“不可见”，优先于部门和用户组权限。请联系管理员核对个人设置。';
    const grants=organizationGrants(policy);
    if(grants.length){
      const teams=verified(groups,identity,policy),depts=verified(departments,identity,policy);
      if(grants.every(g=>(g.kind==='department'?depts:teams)?.size===0))
        return prefix+'WPS 未返回可核实的组织归属，请管理员核对通讯录可见范围和账号归属。';
    }
    return prefix+'请管理员核对已保存的个人、部门或用户组权限。';
  }
  function scope(policy,identity){
    const base=permission(policy,identity);
    const pages=Object.create(null);
    let highest=base;
    if(!policy.pages?.length||wpsOwner(policy,identity)||!identity||policy.appId!==identity.appId)
      return {base,pages,role:contentRole(base)};
    const personal=personalPermission(policy,identity);
    if(personal===null)return {base,pages,role:null};
    const teams=verified(groups,identity,policy),depts=verified(departments,identity,policy);
    for(const rule of policy.pages){
      const pagePolicy={...rule,appId:policy.appId,owner:policy.owner};
      let level=personalPermission(pagePolicy,identity);
      if(level===undefined){
        level=base;
        if(personal===undefined&&rule.groups?.length){
          const matches=rule.groups.filter(g=>(g.kind==='department'?depts:teams)?.has(g.groupId));
          if(matches.length)level=wpsPermission(pagePolicy,identity,teams,depts);
          // Expired membership must never remove a page restriction.
          if(rule.groups.some(g=>!(g.kind==='department'?depts:teams)))level=null;
        }
      }
      if(level!==base)pages[rule.pageId]=level||'deny';
      if(levels.indexOf(level)>levels.indexOf(highest))highest=level;
    }
    return {base,pages,role:contentRole(highest)};
  }
  async function readGroups(identity,requestSignal){
    const ids=new Set(),seen=new Set();
    let cursor;
    do{
      if(seen.has(cursor)||seen.size>=100)unavailable();
      seen.add(cursor);
      const page=await read(identity,'myGroups',undefined,cursor,requestSignal);
      for(const item of page.items)ids.add(item.id);
      cursor=page.nextCursor;
    }while(cursor);
    return ids;
  }
  async function readDepartments(identity,requestSignal){
    if(!available||typeof provider.departmentMemberships!=='function')unavailable();
    try{
      const ids=await provider.departmentMemberships({identity,signal:requestSignal});
      if(ids instanceof Set&&[...ids].every(id=>valid(id,128)))return ids;
    }catch{}
    unavailable();
  }
  async function refresh(cache,lookup,identity,{renew,fresh,minimum}){
    const previous=cache.get(identity);
    if(previous?.flight&&previous.started>=minimum)return previous.flight;
    if(!fresh&&previous?.generation>=minimum&&previous.expiresAt>now()&&(!renew||previous.checkedAt+20000>now()))return;
    const entry={...previous,started:generation};
    cache.set(identity,entry);
    const timeout=AbortSignal.timeout(15000);
    const requestSignal=signal?AbortSignal.any([timeout,signal]):timeout;
    entry.flight=lookup(identity,requestSignal).then(ids=>{
      requestSignal.throwIfAborted();
      entry.ids=ids;
      entry.generation=entry.started;
      entry.checkedAt=now();
      entry.expiresAt=entry.checkedAt+60000;
    }).catch(error=>{
      if(cache.get(identity)===entry)cache.delete(identity);
      throw error;
    }).finally(()=>{delete entry.flight;});
    return entry.flight;
  }
  async function prepare(policy,identity,{renew=false,fresh=false}={}) {
    const grants=organizationGrants(policy);
    if(!identity||!grants.length||policy.appId!==identity.appId||
      identity.companyId!==policy.owner.companyId||wpsPersonalRole(policy,identity)!==undefined)return;
    // Verify independently. A failed source cannot grant a role or invalidate a
    // verified grant of the other type for this or another project.
    const requests=[],options={renew,fresh,minimum:minimumGeneration.get(policy)??0};
    if(grants.some(g=>g.kind!=='department'))requests.push(refresh(groups,readGroups,identity,options));
    if(grants.some(g=>g.kind==='department'))requests.push(refresh(departments,readDepartments,identity,options));
    const failed=(await Promise.allSettled(requests)).find(item=>item.status==='rejected');
    if(failed&&!scope(policy,identity).role)throw failed.reason;
  }
  return {browse,selections,role,permission,prepare,scope,policyChanged,denialMessage};
}
