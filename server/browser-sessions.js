import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {lstat,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {accessMode} from './project-access.js';

// Called under the storage directory's exclusive lock. Only this signing key
// survives a process restart. Never store user passwords, tokens or a session DB.
async function signingKey(directory) {
  const file=path.join(directory,'.browser-session-key');
  const info=await lstat(file).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if (!info) {
    const key=randomBytes(32), temp=file+'.'+randomBytes(8).toString('hex');
    await writeFile(temp,key,{flag:'wx',mode:0o600,flush:true});
    await rename(temp,file);
    return key;
  }
  if (!info.isFile() || info.size!==32 || info.nlink!==1)
    throw new Error('浏览器会话密钥文件无效。请将数据目录中的 .browser-session-key 移出后重启，原登录需要重新验证。');
  return readFile(file);
}

export async function createBrowserSessions({directory,workspaceId}) {
  const key=await signingKey(directory);
  const processKey=randomBytes(32);
  // Bind the proof to both the original bearer and the current disk policy.
  // The clear part of the ticket contains only the holder's own profile and deadline.
  function mac(record,token,clientId,payload) {
    return createHmac('sha256',key).update(JSON.stringify([
      'browser-v1',workspaceId,record.project.id,record.project.createdAt,record.accessRevision??0,
      accessMode(record),record.password?.hash,record.readerPassword?.hash,token,clientId,payload,
    ])).digest();
  }
  // Ordinary projects have no account identity. Bind creation to a signed,
  // HttpOnly browser credential, never to a nickname or a shared password.
  function creatorProof(request,response){
    const secure=request.socket.encrypted||request.headers['x-forwarded-proto']==='https';
    const name=secure?'__Host-lw_creator':'lw_creator';
    const sign=nonce=>createHmac('sha256',key).update('creator:'+nonce).digest('base64url');
    const value=(request.headers.cookie||'').split(';').map(item=>item.trim()).find(item=>item.startsWith(name+'='))?.slice(name.length+1);
    const match=/^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(value||'');
    let nonce;
    if(match&&timingSafeEqual(Buffer.from(match[2]),Buffer.from(sign(match[1]))))nonce=match[1];
    else if(response)nonce=randomBytes(32).toString('base64url');
    else return null;
    if(response)response.appendHeader('Set-Cookie',name+'='+nonce+'.'+sign(nonce)+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000'+(secure?'; Secure':''));
    return createHmac('sha256',key).update('owner:'+nonce).digest('hex');
  }
  function issue(record,session) {
    if (session.authProvider || accessMode(record)==='wps') return {};
    const payload=Buffer.from(JSON.stringify([session.role,session.nickname,session.expiresAt,session.creator===true])).toString('base64url');
    return {resumeTicket:payload+'.'+mac(record,session.token,session.clientId,payload).toString('base64url')};
  }
  function verify(record,token,{clientId,resumeTicket}) {
    if (accessMode(record)==='wps'||typeof token!=='string'||typeof clientId!=='string'||!/^c_[a-f0-9]{24}$/.test(clientId)
        ||typeof resumeTicket!=='string') return null;
    const parts=/^([A-Za-z0-9_-]{1,1024})\.([A-Za-z0-9_-]{43})$/.exec(resumeTicket);
    if (!parts || !timingSafeEqual(Buffer.from(parts[2]),Buffer.from(mac(record,token,clientId,parts[1]).toString('base64url')))) return null;
    const [role,nickname,expiresAt,creator]=JSON.parse(Buffer.from(parts[1],'base64url'));
    if (expiresAt<=Date.now()) return null;
    // Returning the same token on retries avoids duplicate sessions if the
    // original response was lost. The old bearer stays invalid after restart.
    const next=createHmac('sha256',processKey).update(clientId).digest('base64url');
    return {token:next,clientId,projectId:record.project.id,role,nickname,expiresAt,...(creator&&{creator:true}),accessRevision:record.accessRevision??0};
  }
  // Separate the two protocols. A complete data-directory migration keeps
  // MCP approvals, while copying one project to another server does not.
  const mcpScope=createHmac('sha256',key).update('luojian:local-mcp:v1').digest('base64url');
  return {issue,verify,mcpScope,creatorProof};
}
