import {clientCheck} from './lan-check.mjs';
import {isLanIPv4} from '../server/lan-domain.js';

// Offline support kit. Only the client requests the existing HTTPS health URL.
// The return-path check never sends traffic to the employee's computer.
const crlf=s=>s.trim().replace(/\r?\n/g,'\r\n')+'\r\n';
function endpoints(role,{address,client}={}){
  const server=address;
  if(!isLanIPv4(server)||!isLanIPv4(client)||server===client)throw Error('请提供不同的服务器与客户端内网 IPv4 地址。');
  if(role==='client')return [client,server];
  if(role==='server')return [server,client];
  throw Error('请选择客户端或服务器。');
}

export function pathQuery(role,target){
  const [here,peer]=endpoints(role,target);
  // Find-NetRoute reports an IP object and a route object. Do not constrain
  // its default choice: that would hide a competing VPN / virtual adapter.
  const command=String.raw`
    $ErrorActionPreference='Stop'
    $env:PSModulePath=$PSHOME+'\Modules'
    $here='${here}'
    $peer='${peer}'
    try {
      $ips=@(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $here)
      if ($ips.Count -ne 1) {throw 'address'}
      $nic=$ips[0]
      $idx=$nic.InterfaceIndex
      Write-Output ('[LOCAL] '+$here+'/'+$nic.PrefixLength+' if='+$idx+' state='+$nic.AddressState)
      if ($nic.AddressState -ne 'Preferred') {Write-Output '[CHECK_ADAPTER]'}
    } catch {
      Write-Output '[LOCAL_UNKNOWN]'
      exit 1
    }
    try {
      $path=@(Find-NetRoute -RemoteIPAddress $peer)
      $route=@($path | Where-Object {$_.DestinationPrefix})
      $source=@($path | Where-Object {$_.IPAddress})
      if ($route.Count -ne 1 -or $source.Count -ne 1 -or !$route[0].NextHop -or !$route[0].InterfaceIndex) {throw 'route'}
      $r=$route[0]
      $s=$source[0]
      Write-Output ('[ROUTE] to='+$peer+' prefix='+$r.DestinationPrefix+' via='+$r.NextHop+' if='+$r.InterfaceIndex+' source='+$s.IPAddress)
      if ($r.InterfaceIndex -ne $idx -or $s.InterfaceIndex -ne $idx -or $s.IPAddress -ne $here) {
        Write-Output '[OTHER_PATH]'
      } elseif ($r.NextHop -ne '0.0.0.0') {
        Write-Output '[VIA_GATEWAY]'
      } else {
        Write-Output '[ON_LINK]'
      }
    } catch {
      Write-Output '[ROUTE_UNKNOWN]'
    }
    try {
      $n=@(Get-NetNeighbor -AddressFamily IPv4 -InterfaceIndex $idx -IPAddress $peer -ErrorAction Stop)
      if ($n.Count -ne 1 -or !$n[0].State.ToString()) {throw 'neighbor'}
      $state=$n[0].State.ToString()
      Write-Output ('[NEIGHBOR] peer='+$peer+' if='+$idx+' state='+$state)
      if ($state -in @('Incomplete','Unreachable')) {Write-Output '[UNRESOLVED]'}
    } catch {
      if ($_.CategoryInfo.Category -eq 'ObjectNotFound') {Write-Output '[NEIGHBOR_ABSENT]'} else {Write-Output '[NEIGHBOR_UNKNOWN]'}
    }
    Write-Output '[PATH_CHECKED]'
  `.trim().replace(/\s*\n\s*/g,(m,i,s)=>s[i-1]==='{'||s[i+m.length]==='}'?' ':'; ');
  if(/["%\r\n]/.test(command)||command.length>6500)throw Error('路径检查命令格式错误。');
  return command;
}

export function pathCheck(role,target){
  const [here,peer]=endpoints(role,target);
  const isClient=role==='client';
  const health=clientCheck('https://'+target.address+(target.port===443?'':':'+target.port));
  // Share the tested TLS / timeout logic and insert the read-only snapshot
  // at the common exit, including errors. Stop packaging if that seam changes.
  const marker='\r\n:done\r\n';
  if(health.split(marker).length!==2)throw Error('请核对 HTTPS 检查的报告入口。');
  const [head,tail]=health.split(marker);
  const serverStart=String.raw`@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%SystemRoot%\System32" || goto fail
set "work=%TEMP%\Luojian-Server-%RANDOM%-%RANDOM%"
mkdir "%work%" 2>nul || goto fail
set "report=%work%\Luojian-Server.txt"
>"%report%" echo 络简 服务器回程检查 %DATE% %TIME%
echo 正在读取本机到 ${peer} 的路由选择和邻居状态...`;
  const peerPattern=peer.replaceAll('.','\\.');
  const network=peer.split('.').slice(0,3).join('\\.');
  const snapshot=String.raw`>>"%report%" echo 本机 ${here}  对端 ${peer}  %TIME%
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "${pathQuery(role,target)}" >>"%report%" 2>nul
"%SystemRoot%\System32\findstr.exe" /l /c:"[PATH_CHECKED]" "%report%" >nul || goto fallback
"%SystemRoot%\System32\findstr.exe" /l /c:"[CHECK_ADAPTER]" "%report%" >nul && >>"%report%" echo 本机地址状态或掩码与现场信息不符，请先核对当前网卡。
"%SystemRoot%\System32\findstr.exe" /l /c:"[OTHER_PATH]" "%report%" >nul && >>"%report%" echo 系统默认选择了其他网卡或源地址。请网管核对 VPN、多网卡或静态路由。
"%SystemRoot%\System32\findstr.exe" /l /c:"[VIA_GATEWAY]" "%report%" >nul && >>"%report%" echo 系统默认选择经网关到达对端。请网管核对是否符合网络规划。
"%SystemRoot%\System32\findstr.exe" /l /c:"[ON_LINK]" "%report%" >nul || goto review
"%SystemRoot%\System32\findstr.exe" /l /c:"[UNRESOLVED]" "%report%" >nul && >>"%report%" echo 选路为直接相连，但邻居解析未完成或不可达。请网管核对接入隔离、ARP 与地址冲突。
:review
"%SystemRoot%\System32\findstr.exe" /l /c:"[ROUTE_UNKNOWN]" /c:"[NEIGHBOR_UNKNOWN]" "%report%" >nul && goto fallback
goto finish
:fallback
>>"%report%" echo [FALLBACK] 系统未能完整读取路径。下方仅为相关路由候选，无法判定实际出口。
"%SystemRoot%\System32\route.exe" print -4 2>nul | "%SystemRoot%\System32\findstr.exe" /r /c:"^ *${network}\.[0-9][0-9]* " >>"%report%"
"%SystemRoot%\System32\arp.exe" -a ${peer} -N ${here} 2>nul | "%SystemRoot%\System32\findstr.exe" /r /c:"^ *${peerPattern} " >nul
if errorlevel 1 goto unknown
>>"%report%" echo [ARP_ENTRY] 查到对端缓存记录，无法确认是否有效。
goto finish
:unknown
>>"%report%" echo [ARP_UNKNOWN] 无法确认对端缓存。
:finish
>>"%report%" echo 缓存和选路仅为本机快照，不能单独证明 HTTPS 可达或定位拦截位置。`;
  return crlf([isClient?head+marker:serverStart,snapshot,tail].join('\n'));
}
