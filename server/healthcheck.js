import http from 'node:http';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { environmentTls, LOCAL_CA_CERTIFICATE, LOCAL_CA_DIRECTORY } from './local-tls.js';

const tls = environmentTls();
const port = process.env.PORT || 3210;
const boundHost = process.env.HOST || '0.0.0.0';
const host = boundHost === '0.0.0.0' ? '127.0.0.1' : boundHost === '::' ? '::1' : boundHost;
const url = `${tls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}/api/health`;
let options = {};
if (tls?.certFile) {
  const cert = await readFile(tls.certFile);
  const expectedFingerprint = new X509Certificate(cert).fingerprint256;
  options = {
    ca: cert, allowPartialTrustChain: true,
    checkServerIdentity: (_, peer) => peer.fingerprint256 === expectedFingerprint ? undefined : Error('证书与服务配置不一致'),
  };
} else if (tls) {
  const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('../data', import.meta.url));
  options.ca = await readFile(path.join(dataDir, LOCAL_CA_DIRECTORY, LOCAL_CA_CERTIFICATE));
}
const request = (tls ? https : http).get(url, options, response => {
  response.resume();
  if (response.statusCode !== 200) process.exitCode = 1;
});
request.on('error', () => { process.exitCode = 1; });
request.setTimeout(3500, () => request.destroy(Error('连接超时')));
