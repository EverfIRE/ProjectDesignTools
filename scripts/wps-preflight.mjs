#!/usr/bin/env node
// Test either the current process environment or a running server, never both.
// Do not send credentials, follow redirects, or print provider responses.
import {createWpsAuthentication} from '../server/wps-auth.js';

async function checkEnvironment(){
 const keys=['WENSHU_WPS_APP_ID','WENSHU_WPS_APP_SECRET','WENSHU_WPS_REDIRECT_URI'];
 const missing=keys.filter(key=>!process.env[key]?.trim());
 if(missing.length)throw Error('缺少配置项 '+missing.join('、'));
 const wps=createWpsAuthentication({workspaceOrigin:()=>process.env.WENSHU_PUBLIC_URL||''});
 if(!wps.available)throw Error(wps.configurationError);
 const {WENSHU_WPS_DIRECTORY_COMPANY_ID:companyId,WENSHU_WPS_DIRECTORY_ROOT_ID:rootDepartmentId,
  WENSHU_WPS_ENTERPRISE_CONTACTS:contacts,WENSHU_WPS_DIRECTORY_MAILBOX:mailbox,WENSHU_WPS_PARTNER_CONTACTS:partners}=process.env;
 if([contacts,mailbox,partners].some(value=>value && !['0','1'].includes(value)))throw Error('WPS 通讯录和邮箱开关应填 0 或 1。');
 if(companyId || rootDepartmentId || [contacts,mailbox,partners].includes('1')){
  if(!companyId || !rootDepartmentId || companyId.trim()!==companyId)
   throw Error('请同时配置有效的 WENSHU_WPS_DIRECTORY_COMPANY_ID 和 WENSHU_WPS_DIRECTORY_ROOT_ID。');
  const {createWpsDepartmentDirectory}=await import('../server/wps-department-directory.js');
  createWpsDepartmentDirectory({appId:process.env.WENSHU_WPS_APP_ID,appSecret:process.env.WENSHU_WPS_APP_SECRET,
    companyId,rootDepartmentId,readEnterpriseMailbox:mailbox==='1'});
  console.log(contacts==='1'?'企业通讯录配置格式有效。':'已配置部门目录，联系人企业通讯录未开启。');
 }
 const callback=wps.domainRedirectUri()||process.env.WENSHU_WPS_REDIRECT_URI;
 console.log('当前环境的 WPS 登录配置格式有效。请从 '+new URL(callback).origin+' 打开络简。');
 if(wps.domainRedirectUri())console.log('请在 WPS 开放平台登记域名回调，并更新服务器配置。');
}

async function checkService(origin){
 const url=URL.parse(origin);
 if(!url||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash){
  throw Error('请只提供访问来源，如 https://luojian.example.com');
 }
 let status;
 try{
  const response=await fetch(new URL('/api/auth/wps/status',url),{
   signal:AbortSignal.timeout(8000),redirect:'error',credentials:'omit',cache:'no-store',
  });
  if(!response.ok)throw Error();
  status=await response.json();
 }catch{throw Error('无法读取服务状态，请核对地址、服务、证书信任和反向代理。');}
 if(status?.available!==true||status.authenticated!==false){
  throw Error('此入口的 WPS 登录尚未就绪。请在浏览器查看 /api/auth/wps/status 并核对配置。');
 }
 console.log('服务已在该入口启用 WPS 登录。');
}

try{
 if(process.argv.length>3)throw Error('用法 node scripts/wps-preflight.mjs [访问来源]');
 if(process.argv.length===3)await checkService(process.argv[2]);
 else await checkEnvironment();
 console.log('尚未向 WPS 发起授权。密钥、权限和用户范围仍需通过实际登录确认。');
}catch(error){
 console.error(error.message);
 process.exitCode=1;
}
