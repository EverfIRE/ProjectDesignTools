// A name is only a suggested collaboration signature. It never grants access.
const han = /\p{Script=Han}/u;
export function cleanLoginName(value, limit = 48) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value)) return '';
  const name = value.normalize('NFC').trim().slice(0,limit).replace(/[\ud800-\udbff]$/, '').trimEnd();
  return /^(?:SYSTEM|LOCAL SERVICE|NETWORK SERVICE|DWM-\d+|UMFD-\d+)$/i.test(name) ? '' : name;
}
export function computerName(login, display) {
  const user = cleanLoginName(login), full = cleanLoginName(display);
  if (!user && login) return '';
  return han.test(full) ? full : user || full;
}

// Keep the native script constant. No account name is interpolated into a command.
export const windowsDisplayName = "$full='';try{$full=[string]([ADSI]('WinNT://'+$env:USERDOMAIN+'/'+$env:USERNAME+',user')).FullName.Value}catch{}";
export function loginLauncher(platform, origin, nonce) {
  if (!/^[a-f0-9]{32}$/.test(nonce) || !/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/i.test(origin) ||
      new URL(origin).origin !== origin) throw Error('当前地址无法生成启动器。');
  const url = origin + '/#luojian-login=' + nonce + '.';
  if (platform === 'windows') {
    const script = windowsDisplayName +
      "function EncodeName([string]$value){[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($value))};" +
      "Start-Process -FilePath ('" + url + "'+(EncodeName $env:USERNAME)+'.'+(EncodeName $full))";
    return {name:'Luojian.cmd', text:'@echo off\r\nsetlocal DisableDelayedExpansion\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -Command "' + script + '"\r\n'};
  }
  const mac = platform === 'mac';
  const text = [
    '#!/bin/sh', 'set -eu', 'PATH=/usr/bin:/bin', 'user=$(id -un)',
    mac ? 'full=$(id -F 2>/dev/null || true)' : 'full=$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f5 | cut -d, -f1)',
    "encode_name() { printf '%s' \"$1\" | base64 | tr -d '\\r\\n'; }",
    (mac ? 'open' : 'xdg-open') + ' "' + url + '$(encode_name "$user").$(encode_name "$full")"', ''
  ].join('\n');
  return {name:'Luojian.sh', text};
}

function decodeName(value) {
  return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
}

// Remove the transient fragment before the router, history or share controls see it.
// A copied link cannot choose another browser's signature.
export function takeLoginFragment(win) {
  const hash = win.location.hash;
  if (!/^#luojian-(?:login|device)=/.test(hash)) return null;
  win.history.replaceState(win.history.state,'',win.location.pathname + win.location.search);
  if (hash.startsWith('#luojian-device=')) {
    const ticket = /^#luojian-device=([a-f0-9]{48})$/.exec(hash)?.[1];
    return ticket ? {ticket} : null;
  }
  const parts = /^#luojian-login=([a-f0-9]{32})\.([a-zA-Z0-9+/=]{1,512})\.([a-zA-Z0-9+/=]{0,1024})$/.exec(hash);
  if (!parts) return null;
  try {
    return {nonce:parts[1], name:computerName(decodeName(parts[2]),decodeName(parts[3]))};
  } catch { return null; }
}

export async function localComputerName() {
  if (!['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return '';
  try {
    const response = await fetch('/api/local-profile',{method:'POST',cache:'no-store',
      headers:{'X-Luojian-Local-Profile':'1'},signal:AbortSignal.timeout(2200)});
    return response.ok ? cleanLoginName((await response.json()).nickname) : '';
  } catch { return ''; }
}

export async function claimDeviceName(ticket) {
  try {
    const response = await fetch('/api/device-profile/claim',{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json','X-Luojian-Device':'claim'},
      body:JSON.stringify({ticket}),signal:AbortSignal.timeout(3000)});
    return response.ok ? cleanLoginName((await response.json()).nickname) : '';
  } catch { return ''; }
}
