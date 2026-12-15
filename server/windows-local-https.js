import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const windowsBinary = name => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);

export function localHttpsOrigins(host, port, publicUrl) {
  if (publicUrl) return [publicUrl];
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
  const origin = new URL(`https://${displayHost.includes(':') ? `[${displayHost}]` : displayHost}:${port}`).origin;
  return host === '0.0.0.0' || host === '::' ? [origin, new URL(`https://localhost:${port}`).origin] : [origin];
}

async function windowsTrustsLeaf(leaf) {
  const script = `
    $ErrorActionPreference = 'Stop'
    $bytes = [Convert]::FromBase64String($env:LUOJIAN_LOCAL_TLS_LEAF)
    $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes)
    $chain = [System.Security.Cryptography.X509Certificates.X509Chain]::new()
    try {
      # The built-in private CA has no published revocation endpoint.
      $chain.ChainPolicy.RevocationMode = 'NoCheck'
      $null = $chain.ChainPolicy.ApplicationPolicy.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
      if ($chain.Build($cert)) { 'trusted' } else { 'untrusted' }
    } finally {
      $chain.Dispose()
      $cert.Dispose()
    }
  `;
  const { stdout } = await runFile(windowsBinary('WindowsPowerShell\\v1.0\\powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 15000,
      env: { ...process.env, LUOJIAN_LOCAL_TLS_LEAF: new X509Certificate(leaf).raw.toString('base64') },
    });
  const verdict = stdout.trim();
  if (verdict !== 'trusted' && verdict !== 'untrusted') throw new Error('无法读取 Windows 证书信任状态');
  return verdict === 'trusted';
}

/** Install the same bytes that were verified, independent of later changes to the generated CRT. */
export async function installLocalHttpsTrust(der, run = runFile) {
  const directory = await mkdtemp(path.join(tmpdir(), 'luojian-enroll-'));
  const staged = path.join(directory, 'local-ca.cer');
  try {
    await writeFile(staged, der, { flag: 'wx', mode: 0o600 });
    await run(windowsBinary('certutil.exe'), ['-user', '-addstore', 'Root', staged], { windowsHide: true, timeout: 120000 });
  } finally {
    await rm(staged, { force: true });
    await rmdir(directory);
  }
}

export async function setupWindowsLocalHttps({
  caPath, publicCertificate, caFingerprint, leaf, ask, explicit = false,
  isTrusted = windowsTrustsLeaf, addTrust = installLocalHttpsTrust,
}) {
  const ca = new X509Certificate(publicCertificate ?? await readFile(caPath));
  if (!ca.ca || !ca.verify(ca.publicKey) ||
      ca.fingerprint256.replaceAll(':', '').toLowerCase() !== caFingerprint ||
      !new X509Certificate(leaf).verify(ca.publicKey)) {
    throw new Error('络简根证书与本次启动的证书不匹配，请重新启动服务');
  }

  if (await isTrusted(leaf)) return true;
  if (!explicit && !/^y(?:es)?$/i.test((await ask?.('允许将这张络简根证书加入当前 Windows 用户的受信任根证书存储吗？[y/N] '))?.trim() || '')) {
    return false;
  }
  await addTrust(ca.raw);
  if (!await isTrusted(leaf)) throw new Error('Windows 仍不信任络简站点证书，请检查证书确认框或设备策略');
  return true;
}

export function openWindowsHttps(origin) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('无法打开无效的 HTTPS 地址');
  return runFile(windowsBinary('rundll32.exe'), ['url.dll,FileProtocolHandler', url.href], { windowsHide: true, timeout: 10000 });
}
