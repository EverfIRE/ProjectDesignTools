import { execFile } from 'node:child_process';
import { userInfo } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { computerName, windowsDisplayName } from '../public/computer-name.js';

const run = promisify(execFile);

// Used only by an interactive desktop launch, never by a service or LAN client.
export async function desktopNickname() {
  const {username, uid} = userInfo();
  if (uid === 0) return '';
  const display = async () => {
    const options = {timeout:1500, maxBuffer:4096, windowsHide:true};
    if (process.platform === 'win32') {
      const shell = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
      const command = windowsDisplayName + '[Console]::OutputEncoding=[Text.Encoding]::UTF8;[Console]::Write($full)';
      return (await run(shell,['-NoProfile','-NonInteractive','-Command', command],options)).stdout;
    }
    if (process.platform === 'darwin') return (await run('/usr/bin/id',['-F'],options)).stdout.trim();
    return (await run('/usr/bin/getent',['passwd',String(uid)],options)).stdout.split(':')[4]?.split(',')[0];
  };
  return computerName(username, await display().catch(()=>''));
}

export function isLocalProfileRequest(request) {
  const {headers, socket} = request;
  if (request.method !== 'POST' || headers['x-luojian-local-profile'] !== '1' ||
      !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(socket.remoteAddress) ||
      !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(socket.localAddress) ||
      Object.keys(headers).some(name => /^(?:forwarded|via|x-real-ip|x-forwarded-.*)$/.test(name))) return false;
  const protocol = socket.encrypted ? 'https:' : 'http:';
  return ['localhost','127.0.0.1','[::1]'].some(host => {
    const target = new URL(protocol+'//'+host+':'+socket.localPort);
    return headers.origin === target.origin && headers.host === target.host;
  });
}
