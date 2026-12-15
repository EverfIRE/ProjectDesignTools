import {windowsDisplayName} from '../public/computer-name.js';

// Only the administrator-selected HTTPS origin is part of the generated
// command. Names stay in process memory / POST bodies, never in a launch URL.
export function deviceLaunchers(origin) {
  if (!/^https:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/i.test(origin) ||
      new URL(origin).origin !== origin) throw Error('启动器需要有效的 HTTPS 工作空间地址。');
  const ps = [
    "$ErrorActionPreference='Stop';$url='"+origin+"/';",
    "try{",
    "if(![Environment]::UserInteractive -or !($env:USERNAME)){throw 'No user'};",
    windowsDisplayName,
    "$name=$env:USERNAME;if($full -match '[\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff]'){$name=$full};",
    "$value=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($name));",
    "$response=Invoke-RestMethod -UseBasicParsing -Uri ($url+'api/device-profile/offer') -Method Post -TimeoutSec 5 -MaximumRedirection 0 -ContentType 'application/json' -Headers @{'X-Luojian-Device'='1'} -Body (@{name=$value}|ConvertTo-Json -Compress);",
    "if($response.ticket -cmatch '^[a-f0-9]{48}$'){$url+='#luojian-device='+$response.ticket}",
    "}catch{Write-Warning 'Device name unavailable. Opening workspace.'};",
    "Start-Process -FilePath $url"
  ].join('');
  const windows = '@echo off\r\nsetlocal DisableDelayedExpansion\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -Command "' + ps + '"\r\n';
  const unix = [
    '#!/bin/sh', 'set -eu', 'PATH=/usr/bin:/bin', "url='"+origin+"/'",
    'case "$(uname -s)" in',
    '  Darwin) opener=open; full=$(id -F 2>/dev/null || true) ;;',
    '  *) opener=xdg-open; full=$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f5 | cut -d, -f1) ;;',
    'esac',
    'if [ "$(id -u)" != 0 ]; then',
    '  name=$(id -un)',
    // Compare UTF-8 byte ranges using the C locale without relying on a
    // particular installed Unicode locale or optional PCRE support.
    '  if printf "%s" "$full" | LC_ALL=C grep -Eq "$(printf \'(\\343[\\220-\\277]|\\344[\\200-\\266\\270-\\277]|[\\345-\\351][\\200-\\277]|\\357[\\244-\\253])[\\200-\\277]\')"; then name=$full; fi',
    '  value=$(printf "%s" "$name" | base64 | tr -d "\\r\\n")',
    '  ticket=$(curl -q -fsS --max-time 5 -H "Content-Type: application/json" -H "X-Luojian-Device: 1" \\',
    '    --data "{\\"name\\":\\"$value\\"}" "${url}api/device-profile/offer" | sed -n \'s/^{"ticket":"\\([a-f0-9]\\{48\\}\\)"}$/\\1/p\')',
    '  if [ -n "$ticket" ]; then url="${url}#luojian-device=$ticket"; fi',
    'fi', 'exec "$opener" "$url"', ''
  ].join('\n');
  return {windows,unix};
}
