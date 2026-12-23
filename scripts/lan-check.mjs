import {isLanIPv4,validateLanDomain} from '../server/lan-domain.js';

const batch = text=>text.trim().replace(/\r?\n/g,'\r\n')+'\r\n';

// Do not pass anything read from disk to cmd as code. Bake the verified
// endpoint into the client package. No elevation, PowerShell, redirects or cookies.
export function clientCheck(url){
  const endpoint=new URL(url);
  const host=endpoint.hostname,port=endpoint.port||'443';
  if(endpoint.protocol!=='https:'||endpoint.origin!==url||(!isLanIPv4(host)&&validateLanDomain(host)!==host))
    throw Error('请使用工作空间的 HTTPS 地址。');
  // The TCP source may be blank on a timeout. Include only matching LAN
  // interfaces/prefixes, without dumping adapter names or unrelated routes.
  const prefix=isLanIPv4(host)?host.split('.').slice(0,2).join('\\.')+'\\.':'';
  const adapter=prefix?String.raw`"%SystemRoot%\System32\netsh.exe" interface ipv4 show addresses 2>nul | "%SystemRoot%\System32\findstr.exe" /r /c:"${prefix}" >>"%report%"`:'';
  return batch(String.raw`@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%SystemRoot%\System32" || goto fail
set "work=%TEMP%\Luojian-Client-%RANDOM%-%RANDOM%"
mkdir "%work%" 2>nul || goto fail
set "report=%work%\Luojian-Client.txt"
echo 正在直连 ${url} ，最长等待 12 秒...
>"%report%" echo 络简 客户端检测 %DATE% %TIME%
>>"%report%" echo HTTPS ${host} TCP ${port}   仅本次检测直连
${adapter}
if not exist "%SystemRoot%\System32\curl.exe" goto missing
"%SystemRoot%\System32\curl.exe" -q --noproxy "${host}" --proto "=https" --connect-timeout 6 --max-time 12 --max-filesize 4096 --silent --show-error --output "%work%\health.tmp" --write-out "HTTP=%%{http_code}\nTCP=%%{time_connect}\nTLS=%%{time_appconnect}\nLOCAL=%%{local_ip}\nREMOTE=%%{remote_ip}\n" "${url}/api/v1/health" >"%work%\status.txt" 2>"%work%\error.txt"
set "rc=%ERRORLEVEL%"
type "%work%\status.txt" >>"%report%"
>>"%report%" echo CURL=%rc%
if not "%rc%"=="0" type "%work%\error.txt" >>"%report%"
if "%rc%"=="28" goto timeout
if "%rc%"=="7" goto unreachable
if "%rc%"=="6" goto dns
if "%rc%"=="60" goto cert
if "%rc%"=="35" goto tls
if not "%rc%"=="0" goto other
"%SystemRoot%\System32\findstr.exe" /x /c:"HTTP=200" "%work%\status.txt" >nul || goto bad
"%SystemRoot%\System32\findstr.exe" /r /x /c:"{\"ok\":true,\"version\":\"[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\"}" "%work%\health.tmp" >nul || goto bad
>>"%report%" echo [HTTPS_OK] 直连通过。若浏览器仍超时，请核对浏览器、代理或 VPN 对该地址的规则。
type "%work%\health.tmp" >>"%report%"
>>"%report%" echo.
goto done
:timeout
"%SystemRoot%\System32\findstr.exe" /r /x /c:"TCP=0\.000000" "%work%\status.txt" >nul || goto late
>>"%report%" echo [TCP_TIMEOUT] 未确认 TCP 握手。请管理员核对两端掩码、网关、路由、网络隔离及防火墙。
goto done
:late
>>"%report%" echo [TIMEOUT] 连接或读取超时。若 TCP 时间非零，请核对 TLS 握手及服务响应。
goto done
:unreachable
>>"%report%" echo [TCP_ERROR] 无法建立连接。请核对工作空间端口、监听和网络策略。
goto done
:dns
>>"%report%" echo [DNS_ERROR] 域名未能解析。
goto done
:cert
>>"%report%" echo [TLS_TRUST] 已连接，证书校验未通过。请管理员核对证书和信任设置，暂停登录。
goto done
:tls
>>"%report%" echo [TLS_ERROR] 安全握手失败。请管理员核对证书和网络策略。
goto done
:missing
>>"%report%" echo [NO_CURL] 未找到 Windows 自带的 curl.exe 。请在浏览器打开 ${url}/api/v1/health
goto done
:bad
>>"%report%" echo [SERVICE_ERROR] 未收到预期的络简健康响应。
goto done
:other
>>"%report%" echo [CHECK_ERROR] 检查未完成，请将 CURL 编号告知管理员。
:done
>>"%report%" echo 报告仅保存在本机，含内网地址。仅发给本单位管理员。
type "%report%"
echo 报告位置 "%report%"
start "" "%SystemRoot%\System32\notepad.exe" "%report%"
pause
exit /b 0
:fail
echo 无法创建检测目录，请核对本机临时目录权限。
pause
exit /b 1`);
}
