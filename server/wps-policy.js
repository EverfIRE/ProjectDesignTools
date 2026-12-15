import { smartAutomationContactId, wpsContactId } from '../public/core/smart-document-contact-actor.js';

const check=(condition,message)=>{if(!condition)throw new Error(message);};
const text=(value,max=256)=>{check(typeof value==='string'&&value.length>0&&value.length<=max&&value.trim()===value&&!/[\u0000-\u001f\u007f]/.test(value),'WPS 账号标识无效');return value;};
const object=(value,keys)=>{check(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value))&&Object.keys(value).every(key=>keys.includes(key)),'WPS 权限数据包含无效字段');return value;};
export const sameWpsAccount=(a,b)=>!!a&&!!b&&a.companyId===b.companyId&&a.userId===b.userId;
export function normalizeWpsMembers(value=[],owner){
 check(Array.isArray(value)&&value.length<=200,'WPS 成员最多 200 位');const seen=new Set();
 return value.map(member=>{object(member,['companyId','userId','role']);const clean={companyId:text(member.companyId),userId:text(member.userId),role:member.role};check(['reader','editor'].includes(clean.role),'WPS 成员角色无效');const key=JSON.stringify([clean.companyId,clean.userId]);check(!seen.has(key),'WPS 成员账号不能重复');check(!sameWpsAccount(clean,owner),'WPS 所有者不需要添加为成员');seen.add(key);return clean;});
}
export function normalizeWpsAccess(value){
 object(value,['version','appId','owner','members']);check(value.version===1,'WPS 权限版本无效');object(value.owner,['companyId','userId']);
 check(Object.hasOwn(value,'members')&&Array.isArray(value.members),'WPS 权限数据缺少有效的成员列表');
 const owner={companyId:text(value.owner.companyId),userId:text(value.owner.userId)},appId=text(value.appId,128);check(/^[A-Za-z0-9_-]+$/.test(appId),'WPS 应用标识无效');
 return {version:1,appId,owner,members:normalizeWpsMembers(value.members,owner)};
}
export function wpsRole(policy,identity){if(!identity||policy.appId!==identity.appId)return null;return sameWpsAccount(policy.owner,identity)?'editor':policy.members.find(member=>sameWpsAccount(member,identity))?.role||null;}
export function wpsOwner(policy,identity){return !!identity&&policy.appId===identity.appId&&sameWpsAccount(policy.owner,identity);}

export function currentWpsParticipantNames(names, policy) {
  const retained = {};
  for (const person of [policy.owner, ...policy.members]) {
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
