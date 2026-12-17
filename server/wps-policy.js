import { smartAutomationContactId, wpsContactId } from '../public/core/smart-document-contact-actor.js';

const check=(condition,message)=>{if(!condition)throw new Error(message);};
const text=(value,max=256)=>{check(typeof value==='string'&&value.length>0&&value.length<=max&&value.trim()===value&&!/[\u0000-\u001f\u007f]/.test(value),'WPS 账号标识无效');return value;};
const object=(value,keys)=>{check(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value))&&Object.keys(value).every(key=>keys.includes(key)),'WPS 权限数据包含无效字段');return value;};
export const levels=['deny','reader','downloader','editor','manager'];
// Transport roles remain reader/editor for old clients and collaborative editing.
export const contentRole=level=>level==='manager'?'editor':level==='downloader'?'reader':level;
export const sameWpsAccount=(a,b)=>!!a&&!!b&&a.companyId===b.companyId&&a.userId===b.userId;
export function normalizeWpsMembers(value=[],owner){
 check(Array.isArray(value)&&value.length<=200,'WPS 成员最多 200 位');const seen=new Set();
 return value.map(member=>{object(member,['companyId','userId','role']);const clean={companyId:text(member.companyId),userId:text(member.userId),role:member.role};check(levels.includes(clean.role),'WPS 成员角色无效');const key=JSON.stringify([clean.companyId,clean.userId]);check(!seen.has(key),'WPS 成员账号不能重复');check(!sameWpsAccount(clean,owner),'WPS 所有者不需要添加为成员');seen.add(key);return clean;});
}
export function normalizeWpsGroups(value,owner,{stored=false}={}){
 check(Array.isArray(value)&&value.length<=50,'部门和用户组合计最多授权 50 个');
 const seen=new Set();
 return value.map(item=>{
  object(item,stored?['companyId','groupId','kind','name','role']:['companyId','groupId','kind','role']);
  // Legacy groups have no discriminator. Department IDs use a separate namespace.
  check(item.kind===undefined||item.kind==='department','授权对象类型无效');
  const companyId=text(item.companyId),groupId=text(item.groupId),role=item.role;
  const key=JSON.stringify([item.kind,groupId]);
  check(companyId===owner.companyId&&!seen.has(key),'部门和用户组必须来自所有者企业且不能重复');
  check(levels.includes(role),'部门或用户组角色无效');
  seen.add(key);
  return {companyId,groupId,role,...(item.kind?{kind:item.kind}:{}),...(stored?{name:text(item.name,128)}:{})};
 });
}

export function normalizeWpsAccess(value){
 object(value,['version','appId','owner','members','groups','memberNames','pages']);check(value.version===1,'WPS 权限版本无效');object(value.owner,['companyId','userId']);
 check(Object.hasOwn(value,'members')&&Array.isArray(value.members),'WPS 权限数据缺少有效的成员列表');
 const owner={companyId:text(value.owner.companyId),userId:text(value.owner.userId)},appId=text(value.appId,128);check(/^[A-Za-z0-9_-]+$/.test(appId),'WPS 应用标识无效');
 const members=normalizeWpsMembers(value.members,owner);
 const groups=normalizeWpsGroups(value.groups===undefined?[]:value.groups,owner,{stored:true});
 const names=value.memberNames===undefined?[]:value.memberNames;
 check(Array.isArray(names)&&names.length<=members.length,'WPS 成员姓名列表无效');
 const accounts=new Set(members.map(m=>JSON.stringify([m.companyId,m.userId])));
 const memberNames=names.map(item=>{
  object(item,['companyId','userId','name']);
  const companyId=text(item.companyId),userId=text(item.userId);
  check(accounts.delete(JSON.stringify([companyId,userId])),'成员姓名与账号不匹配');
  return {companyId,userId,name:text(item.name,128)};
 });
 const pages=value.pages??[];
 check(Array.isArray(pages)&&pages.length<=1000,'页面权限列表无效');
 const ids=new Set();
 const rules=pages.map(item=>{
  object(item,['pageId','members','groups','memberNames']);
  const {pageId,...rest}=item;
  check(typeof pageId==='string'&&/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(pageId)&&!ids.has(pageId),'页面权限标识无效');
  ids.add(pageId);
  const {members,groups,memberNames}=normalizeWpsAccess({version:1,appId,owner,...rest});
  return {pageId,members,...(groups&&{groups}),...(memberNames&&{memberNames})};
 });
 return {version:1,appId,owner,members,...(rules.length?{pages:rules}:{}),...(groups.length?{groups}:{}),...(memberNames.length?{memberNames}:{})};
}
// Only an absent personal rule (undefined) allows group inheritance.
// A denied user has no effective project role, even with cached group data.
export function personalPermission(policy,identity){
 if(!identity||policy.appId!==identity.appId)return null;
 if(sameWpsAccount(policy.owner,identity))return 'manager';
 const personal=policy.members.find(member=>sameWpsAccount(member,identity));
 if(personal)return personal.role==='deny'?null:personal.role;
}
export function wpsPersonalRole(policy,identity){
 return contentRole(personalPermission(policy,identity));
}
export function wpsRole(...args){return contentRole(wpsPermission(...args));}
export function wpsPermission(policy,identity,verifiedGroups,verifiedDepartments){
 const personal=personalPermission(policy,identity);
 if(personal!==undefined)return personal;
 if(policy.owner.companyId!==identity.companyId)return null;
 let role=null;
 for(const group of policy.groups??[]){
  const memberships=group.kind==='department'?verifiedDepartments:verifiedGroups;
  if(group.companyId!==identity.companyId||!memberships?.has(group.groupId))continue;
  if(group.role!=='deny' && levels.indexOf(group.role)>levels.indexOf(role))role=group.role;
 }
 return role;
}
export function wpsOwner(policy,identity){return !!identity&&policy.appId===identity.appId&&sameWpsAccount(policy.owner,identity);}

export function currentWpsParticipantNames(names, policy) {
  const retained = {};
  for (const person of [policy.owner, ...policy.members]) {
    if(person.role==='deny')continue;
    const id = smartAutomationContactId({ appId:policy.appId, ...person });
    if (Object.hasOwn(names, id)) retained[id] = names[id];
  }
  return retained;
}

export function normalizeWpsParticipantNames(value, policy) {
  check(policy && value && typeof value === 'object' && !Array.isArray(value), 'WPS 工程参与人数据无效');
  const entries = Object.entries(value);
  check(entries.length <= 201 && entries.every(([id, name]) =>
    wpsContactId.test(id) && typeof name === 'string' && name.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(name)),
  'WPS 工程参与人数据无效');
  return currentWpsParticipantNames(value, policy);
}

export function withWpsParticipantName(names, identity) {
  const id = smartAutomationContactId(identity);
  const name = identity.name === identity.userId ? '' : identity.name.slice(0, 128).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return names?.[id] === name ? names : { ...names, [id]:name };
}
