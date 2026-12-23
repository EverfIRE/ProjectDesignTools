import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createZipWriter} from '../server/zip.js';
import {clientCheck} from './lan-check.mjs';
import {policyCommand} from './lan-policy.mjs';
import {pathCheck} from './lan-path-check.mjs';

export function serverCheck(target){
  const {address,port,subnet,action}=target;
  const command=policyCommand(target);
  const label={allow:'核对并添加专用规则',check:'仅检查',revoke:'撤销专用规则'}[action];
  const shell=String.raw`@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%SystemRoot%\System32" || goto fail
echo 络简  ${label}  ${subnet} 到 ${address} TCP ${port}
echo 请在服务器上右键选择以管理员身份运行。
set "work=%TEMP%\Luojian-Server-%RANDOM%-%RANDOM%"
mkdir "%work%" 2>nul || goto fail
set "report=%work%\Luojian-Server.txt"
>"%report%" echo 络简  ${label}  ${subnet} 到 ${address} TCP ${port}  %DATE% %TIME%
${action==='check'?'':String.raw`"%SystemRoot%\System32\choice.exe" /C YN /N /M "按 Y 确认，按 N 取消   "
if not "%ERRORLEVEL%"=="1" goto cancelled`}
echo 正在核实网卡、监听进程和 Windows 防火墙规则...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "${command}" >>"%report%" 2>&1
if errorlevel 1 goto problem
"%SystemRoot%\System32\findstr.exe" /l /c:"[${action==='revoke'?'REVOKED':'RULE_OK'}]" "%report%" >nul || goto problem
>>"%report%" echo ${action==='revoke'?'已核实撤销结果。':'专用规则已启用。请在同事电脑运行客户端检测。仍超时请核对阻止规则、掩码和双向路由。'}
goto done
:cancelled
>>"%report%" echo [CANCELLED] 已取消，未执行修改。
goto done
:problem
>>"%report%" echo 操作未通过核实。请核对上方错误和管理员权限。
>>"%report%" echo MISSING 表示未发现专用规则。POLICY_BLOCK 表示组织策略不允许本机规则。NETWORK_PROFILE 表示网络类型不符。
:done
type "%report%"
echo 报告位置 "%report%"
start "" "%SystemRoot%\System32\notepad.exe" "%report%"
pause
exit /b
:fail
echo 无法创建报告，请检查系统临时目录权限。
pause
exit /b 1`;
  return shell.replace(/\r?\n/g,'\r\n');
}

async function pack(name,items){
  const chunks=[];
  const archive=createZipWriter({writeFile:b=>chunks.push(b),sync:()=>{}},{maxBytes:1024*1024});
  for(const [file,content] of Object.entries(items))await archive.add(name+'/'+file,content);
  await archive.finish();
  const out=fileURLToPath(new URL('../dist/',import.meta.url));
  await mkdir(out,{recursive:true});
  await writeFile(path.join(out,name+'.zip'),Buffer.concat(chunks));
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [address,subnet,client,portText='443',...extra]=process.argv.slice(2);
  if(!client||extra.length)throw Error('用法：node scripts/package-lan-check.mjs <服务器IPv4> <来源网段/24> <客户端IPv4> [HTTPS端口]');
  const target={address,subnet,client,port:Number(portText)};
  const serverRules=Object.fromEntries(['check','allow','revoke'].map(action=>[action,serverCheck({...target,action})]));
  const pathChecks={client:pathCheck('client',target),server:pathCheck('server',target)};
  const origin='https://'+address+(target.port===443?'':':'+target.port);
  await pack('Luojian-Client-Check',{'Check-HTTPS.cmd':clientCheck(origin),
    '使用说明.txt':'\uFEFF解压后双击 Check-HTTPS.cmd，等记事本打开。报告含内网 IP，仅提供给本单位管理员。使用 Windows 自带 curl.exe，只检查 HTTPS 健康接口。不会修改代理、证书或脚本策略。\r\n'});
  await pack('Luojian-Server-Check',{
    '1-Check.cmd':serverRules.check,
    '2-Allow.cmd':serverRules.allow,
    '3-Revoke.cmd':serverRules.revoke,
    '使用说明.txt':`\uFEFF只在 ${address} 服务器上使用。解压后右键以管理员身份运行 1-Check.cmd。\r\n仅当显示 [FAILED] MISSING 且管理员同意时，右键以管理员身份运行 2-Allow.cmd，按 Y 确认。3-Revoke.cmd 会撤销这条规则，包括前一版创建的同名同范围规则。\r\n[RULE_OK] 只表示 Windows 专用规则存在并已启用，仍须同事复测。请核对公司网络策略、服务器回程路由和显式阻止规则。\r\n仅使用 Windows 内置管理命令，不修改脚本策略、HTTP 或管理端口。报告仅供本单位管理员核对。\r\n`
  });
  await pack('Luojian-Path-Check',{
    '1-Client.cmd':pathChecks.client,
    '2-Server.cmd':pathChecks.server,
    '使用说明.txt':'\uFEFF'+[
      '络简 HTTPS 直连和回程核对',
      '两台 Windows 电脑各自解压，双击对应文件。无需管理员权限，无需部署或重启服务。',
      `1. 在 ${client} 运行 1-Client.cmd。只请求一次 ${origin}/api/v1/health，等待记事本打开。`,
      `2. 随即在 ${address} 运行 2-Server.cmd。只查本机记录，不向同事电脑发起连接。`,
      '3. 将两份记事本中的结果交给本单位管理员。报告含内网地址和时间，仅保存在本机临时目录。',
      '',
      '工具不抓包、不上传报告，不修改脚本策略、系统代理、路由、防火墙或证书。读取系统网络信息使用 Windows 内置命令，无需运行 .ps1 文件。',
      '如需手动核对，可在客户端先用浏览器访问上述健康地址。两端分别在 Windows PowerShell 中执行下方只读命令。',
      '客户端',
      `Find-NetRoute -RemoteIPAddress ${address} | Format-List IPAddress,InterfaceIndex,DestinationPrefix,NextHop`,
      `Get-NetNeighbor -IPAddress ${address} | Format-Table IPAddress,InterfaceIndex,State`,
      '服务器',
      `Find-NetRoute -RemoteIPAddress ${client} | Format-List IPAddress,InterfaceIndex,DestinationPrefix,NextHop`,
      `Get-NetNeighbor -IPAddress ${client} | Format-Table IPAddress,InterfaceIndex,State`,
      '',
      '结果判读',
      'HTTPS_OK 代表健康检查通过。TLS_TRUST 代表已进入证书校验，请先向管理员核实信任配置，再登录。',
      'TCP_TIMEOUT 代表未确认握手。OTHER_PATH 或 VIA_GATEWAY 时，请核对对应方向的源地址、网卡和路由策略。',
      'ON_LINK 表示系统默认选择本机局域网网卡直接到达对方。若客户端同时出现 UNRESOLVED，请网管核对邻居解析、交换机接入、隔离及地址冲突。',
      'NEIGHBOR_ABSENT 表示当时没有查到缓存条目。Stale 表示近期未验证，单独出现都不能认定网络被拦截。',
      `若双方均为 ON_LINK 且邻居正常，连接仍然超时，请网管按复测时间核对 ${client} 到 ${address} TCP ${target.port} 的双向策略和终端防护记录。`,
      'FALLBACK 表示无法读取全部系统信息。此时路由表只显示部分候选，不能判定实际出口。请勿自行更改网络配置。',
    ].join('\r\n')+'\r\n',
  });
}
