// Shared by the HTTPS owner console and the local Windows elevation bridge.
// No hashes, salts or passwords are returned by the management API.
import {scrypt,randomBytes} from 'node:crypto';
import {promisify} from 'node:util';
import {appendFile,open,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const derivePassword=(password,salt)=>promisify(scrypt)(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
const validName=name=>typeof name==='string'&&/^[\p{L}\p{N}_.-]{1,40}$/u.test(name);
export function credentials(data,setup=false){
  if(!validName(data?.name))fail(400,'账号限 1–40 个字母、汉字、数字、点、下划线或短横线。');
  if(typeof data.password!=='string'||data.password.length>256||setup&&Array.from(data.password.trim()).length<6)
    fail(400,'密码至少 6 个字符，首尾空格不计入最短长度。');
  return data;
}
export function checkAccountInput(action,input){
  if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'账号参数无效。');
  if(action==='read'){
    if(Object.keys(input).length)fail(400,'读取账号列表不接受其他参数。');
    return;
  }
  if(!['account','remove'].includes(action)||!validName(input.name))fail(400,'请填写有效的账号名称。');
  if(action==='account'){
    credentials(input,true);
    if(input.createOnly&&input.resetOnly)fail(400,'请选择新增账号或重置密码。');
    for(const key of ['manageAccounts','createOnly','resetOnly'])
      if(input[key]!==undefined&&typeof input[key]!=='boolean')fail(400,'账号参数无效。');
  }
}

export async function readAccounts(store){
  const values=await readFile(join(store,'administrators.json'),'utf8')
    .then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  if(!Array.isArray(values)||values.some(a=>!validName(a?.name)||!/^[a-f0-9]{64}$/.test(a.salt)||!/^[a-f0-9]{64}$/.test(a.hash)))
    fail(503,'维护账号记录损坏，请核对服务器上的原始备份。');
  return values;
}
export const directory=rows=>({accounts:rows.map(a=>a.name),managers:rows.filter(a=>a.manageAccounts===true).map(a=>a.name)});

export async function changeAccount(store,action,input,actor,valid=()=>true){
  checkAccountInput(action,input);
  if(action==='read')fail(400,'请选择要保存或撤销的账号。');
  const file=join(store,'administrators.json'),lock=file+'.lock',tmp=file+'.'+randomBytes(12).toString('hex')+'.tmp';
  const handle=await open(lock,'wx',0o600).catch(error=>{
    if(error.code==='EEXIST')fail(409,'另一个管理入口正在保存账号，请稍后刷新重试。');
    throw error;
  });
  try{
    const accounts=await readAccounts(store);
    const previous=accounts.find(a=>a.name===input.name);
    if(!actor.owner){
      const admin=accounts.find(a=>a.name===actor.name&&a.salt===actor.salt);
      if(admin?.manageAccounts!==true||input.manageAccounts||previous?.manageAccounts)
        fail(403,'只有服务器本机管理员可授予或变更账号管理权限。');
    }
    const next=accounts.filter(a=>a.name!==input.name);
    if(action==='account'){
      if(previous&&input.createOnly)fail(409,'该账号已存在，请刷新账号列表并确认是否重置。');
      if(!previous&&input.resetOnly)fail(409,'账号已被撤销，请刷新列表后重试。');
      if(next.length>=64)fail(400,'管理员数量已达上限。');
      const salt=randomBytes(32).toString('hex');
      const hash=(await derivePassword(input.password,salt)).toString('hex');
      next.push({name:input.name,salt,manageAccounts:actor.owner===true&&input.manageAccounts===true,hash});
    }else if(!previous)fail(400,'账号不存在。');
    if(!await valid())fail(401,'登录已过期。');
    await writeFile(tmp,JSON.stringify(next),{mode:0o600,flag:'wx'});
    if(!await valid())fail(401,'登录已过期。');
    await rename(tmp,file);
    return next;
  }finally{
    await rm(tmp,{force:true}).catch(()=>{});
    await handle.close();
    await rm(lock,{force:true});
  }
}

// The PS bridge starts this entry point only after checking the Windows
// administrator, registered service root and protected maintenance directory.
export async function localAccountAction(store,operation,input){
  checkAccountInput(operation,input);
  if(operation==='read')return directory(await readAccounts(store));
  const audit=result=>appendFile(join(store,'maintenance.log'),JSON.stringify({
    at:new Date().toISOString(),name:'Windows 本机管理员',ip:'127.0.0.1',action:operation,result,
  })+'\n',{mode:0o600});
  await audit('begin');
  let rows;
  try{rows=await changeAccount(store,operation,input,{owner:true});}
  catch(error){await audit('failed');throw error;}
  await audit(input.name);
  return {...directory(rows),result:input.name};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  let response;
  try{
    if(process.platform!=='win32')throw Error();
    let frame='';
    for await(const chunk of process.stdin){frame+=chunk;if(frame.length>65536)throw Error();}
    const {operation,input}=JSON.parse(Buffer.from(frame.trim(),'base64').toString('utf8'));
    response=await localAccountAction(join(process.env.ProgramFiles,'LuojianWorkspaceService','maintenance'),operation,input);
  }catch(error){
    response={error:'account',message:error.status?error.message:'未能确认账号变更，请重新读取账号列表并核对安装目录权限。'};
  }
  process.stdout.write(Buffer.from(JSON.stringify(response)).toString('base64')+'\n');
}
