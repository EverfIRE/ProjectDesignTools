// Only the local authenticated management server invokes this module. The
// PowerShell bridge transports credentials via stdin, never argv or the file system.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const script = fileURLToPath(new URL('./wps-admin.ps1', import.meta.url));
const messages = {
  admin: '未获得 Windows 管理员授权，请重新操作并确认提权。',
  service: '请在当前部署目录运行 start.bat 安装或更新络简服务。',
  busy: '服务正在启动或停止，请等状态稳定后重试。',
  stale: 'WPS 设置已被其他管理员修改，请重新读取。',
  changed: '更换应用 ID 后原 WPS 工程将无法使用，请先确认变更并输入新密钥。',
  secret: '首次配置或更换应用时必须输入应用密钥。',
  damaged: '无法读取原 WPS 配置。请检查服务权限和配置文件，确认损坏后可移除并重新配置。',
  restart: 'WPS 设置已更新，但服务重启未确认。请重新读取配置并查看服务日志。',
  failed: '无法确认 WPS 操作结果，请检查管理员权限、受保护配置和服务状态后重新读取。',
};

export class WpsAdminError extends Error {}
function check(condition, message) { if (!condition) throw new WpsAdminError(message); }
const text = (value, limit) => typeof value === 'string' && value.length <= limit && value.trim() === value && !/[\x00-\x1f\x7f-\x9f]/u.test(value);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const versionOk = value => typeof value === 'string' && (value === '' || /^[0-9a-f]{64}$/u.test(value));
const idOk = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
function callbackOk(value) {
  if (!text(value,2048) || !/^https?:\/\/[^\s\\/?#@]+\/api\/auth\/wps\/callback$/iu.test(value)) return false;
  const uri = URL.parse(value);
  return uri && uri.hostname && uri.port !== '0' && uri.pathname === '/api/auth/wps/callback' && !uri.username && !uri.password;
}

export function validateDirectoryCheck(input) {
  check(plain(input)&&Object.keys(input).every(k=>['appId','appSecret','companyId','rootDepartmentId'].includes(k)),'WPS 检测参数无效。');
  const {appId,appSecret='',companyId='',rootDepartmentId=''}=input;
  check(idOk(appId),'请填写有效的 WPS 应用 ID。');
  check(text(appSecret,2048),'请检查应用密钥的长度和首尾空格。');
  check(text(companyId,256)&&text(rootDepartmentId,128)&&!['0','.','..'].includes(rootDepartmentId)
    &&!/[\\/?#%]/u.test(rootDepartmentId),'请核对企业和部门 ID，或清空这两项后重新检测。');
  return {appId,appSecret,companyId,rootDepartmentId};
}

export function validateWpsSettings(input) {
  check(plain(input) && ['save','remove'].includes(input.action),'请选择有效的 WPS 配置操作。');
  const {action,version} = input;
  check(versionOk(version),'请先读取 WPS 配置，再保存修改。');
  if (action === 'remove') {
    check(version && Object.keys(input).every(k=>k==='action'||k==='version'),'请先确认要移除的 WPS 配置。');
    return {action,version};
  }
  const {appId,redirectUri,appSecret='',directory=false,companyId='',rootDepartmentId='',mailbox=false,confirmAppChange=false} = input;
  const fields = {action,version,appId,redirectUri,appSecret,directory,companyId,rootDepartmentId,mailbox,confirmAppChange};
  check(Object.keys(input).every(k=>Object.hasOwn(fields,k)) && [directory,mailbox,confirmAppChange].every(v=>typeof v==='boolean'),'WPS 配置字段无效。');
  check(idOk(appId),'请填写有效的 WPS 应用 ID。');
  check(callbackOk(redirectUri),'回调地址须使用完整的 HTTP 或 HTTPS 地址，以 /api/auth/wps/callback 结尾，不含查询参数。');
  check(text(appSecret,2048),'应用密钥格式无效，请检查前后空格和长度。');
  check(appSecret || version, messages.secret);
  if (directory) {
    check(companyId && text(companyId,256),'启用组织架构时请填写企业 ID。');
    check(rootDepartmentId && text(rootDepartmentId,128) && !['0','.','..'].includes(rootDepartmentId) &&
      !/[\\/?#%]/u.test(rootDepartmentId),'请填写实际的根部门 ID。');
  } else {
    check(!mailbox,'查询企业邮箱前请启用组织架构。');
    fields.companyId = fields.rootDepartmentId = '';
  }
  return fields;
}

export function invokePowerShell(input) {
  check(process.platform === 'win32' && process.env.SystemRoot,'仅支持在 Windows 服务器本机管理受保护的 WPS 设置。');
  const exe = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(new WpsAdminError(messages.failed));
    const child=execFile(exe,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script],
      {windowsHide:true,timeout:300000,maxBuffer:65536},(error,stdout)=>{
        if(error)return fail();
        try { resolve(JSON.parse(Buffer.from(stdout.trim(),'base64').toString('utf8'))); }
        catch { fail(); }
      });
    child.stdin?.on('error',fail);
    child.stdin?.end(Buffer.from(JSON.stringify(input),'utf8').toString('base64')+'\n','ascii');
  });
}

async function transact(input,invoke) {
  let state;
  try { state=await invoke(input); }
  catch(error) { throw error instanceof WpsAdminError?error:new WpsAdminError(messages.failed); }
  if(typeof state?.error==='string')throw new WpsAdminError(Object.hasOwn(messages,state.error)?messages[state.error]:messages.failed);
  check(plain(state) && versionOk(state.version) && state.configured===!!state.version,messages.failed);
  const {configured,version}=state;
  const unreadable=configured && (state.unreadable===true || !idOk(state.appId) || !callbackOk(state.redirectUri) ||
    (state.directory===true && (!text(state.companyId,256) || !text(state.rootDepartmentId,128))));
  const ready=configured && !unreadable;
  const directory=ready && state.directory===true;
  if (input.action!=='read') {
    check(typeof state.restarted==='boolean',messages.failed);
    check(input.action==='remove' ? !configured : ready && state.appId===input.appId &&
      state.redirectUri===input.redirectUri && directory===input.directory &&
      (!directory || state.companyId===input.companyId && state.rootDepartmentId===input.rootDepartmentId &&
        state.mailbox===input.mailbox),messages.failed);
  }
  // Never forward raw process output or include the stored/encrypted key.
  return {configured,version,unreadable,
    appId:ready?state.appId:'',redirectUri:ready?state.redirectUri:'',
    directory,companyId:directory?state.companyId:'',rootDepartmentId:directory?state.rootDepartmentId:'',
    mailbox:directory && state.mailbox===true,
    ...(input.action==='read'?{}:{restarted:state.restarted===true})};
}
export function readWpsSettings(invoke=invokePowerShell) { return transact({action:'read'},invoke); }
export async function saveWpsSettings(input,invoke=invokePowerShell) { return transact(validateWpsSettings(input),invoke); }
