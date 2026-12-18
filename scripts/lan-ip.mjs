#!/usr/bin/env node
import {createInterface} from 'node:readline/promises';
import {get} from 'node:http';
import {once} from 'node:events';
import {parseArgs} from 'node:util';
import {readStatus,control,validateSettings} from './server-admin.mjs';

async function showAddress(runtime){
  const entry=runtime?.lanHttp;
  if(!entry?.url)throw Error('IP 入口尚未监听，请检查当前网卡和端口。'+(entry?.error||''));
  const req=get(entry.url+'/api/v1/health',{agent:false,signal:AbortSignal.timeout(5000)});
  const [res]=await once(req,'response');
  let body='';for await(const chunk of res)body+=chunk;
  if(res.statusCode!==200||JSON.parse(body).version!==runtime.version)throw Error('未通过当前服务的健康检查。');
  if(entry.standardError)console.warn('TCP 80 不可用，已改用 3212。请保留链接中的端口。');
  console.log('\n本机已验证，请将下方完整地址发给同一子网的用户\n\n    '+entry.url+'\n');
  console.log('无需安装客户端。请在另一台电脑验证网络可达性。若有问题，在服务器运行 diagnose-lan.cmd。');
}
async function main(){
  const {values}=parseArgs({options:{check:{type:'boolean'}}});
  const {settings,adapters,runtime,state}=await readStatus();
  if(state!=='running'||!runtime)throw Error('请先在服务安装目录运行 start.bat，等服务启动后重试。');
  console.log('络简 '+runtime.version+'  同子网 IP 直连');
  console.log('当前入口  '+(runtime.lanHttp?.url||'尚未开启'));
  adapters.forEach((o,i)=>console.log('  '+(i+1)+'. '+o.label+'  '+o.address));
  if(values.check){if(runtime.lanHttp?.url)await showAddress(runtime);return;}
  if(!process.stdin.isTTY)throw Error('启用 IP 直连需由服务器管理员交互确认。');
  const prompt=createInterface({input:process.stdin,output:process.stdout});
  let httpAddress;
  try{
    console.log('  0. 关闭 IP 直连，保留 HTTPS');
    const choice=(await prompt.question('输入同事能访问的以太网或 Wi-Fi 编号，直接回车取消  ')).trim();
    if(!choice)return;
    if(!/^\d+$/.test(choice)||Number(choice)>adapters.length)throw Error('无效的网卡编号。');
    httpAddress=adapters[Number(choice)-1]?.address||'';
    if(httpAddress){
      console.log('\n仅限可信的专用或域网络。HTTP 未加密，密码、会话和项目内容可能被截取。');
      console.log('保留 HTTPS，仅对 '+httpAddress+' 的同子网用户提供 HTTP。为本程序设置入站规则，优先 80，被占用时使用 3212。');
      if(settings.host==='127.0.0.1')console.log('将同时把 HTTPS 监听范围从本机改为允许局域网访问。');
    }
    if(!/^y(es)?$/i.test((await prompt.question('保存并重启络简服务？现有协作连接将短暂中断 [y/N]  ')).trim()))return;
  }finally{prompt.close();}
  const fields=validateSettings({...settings,httpAddress,...(httpAddress?{host:'0.0.0.0'}:{})},3211,settings);
  await control('configure',fields);
  const next=await readStatus();
  if(!next.runtime||next.settings.httpAddress!==httpAddress)throw Error('运行状态与所选设置不一致，请重新检查。');
  if(httpAddress)await showAddress(next.runtime);
  else console.log('IP 直连已关闭。');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
