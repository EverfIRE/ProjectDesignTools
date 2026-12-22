import { X509Certificate } from 'node:crypto';
import { get } from 'node:https';
import { isLanIPv4 } from '../server/lan-domain.js';

export function checkPublicCA(bytes, expected) {
  const ca = new X509Certificate(bytes);
  const fingerprint = ca.fingerprint256.replaceAll(':', '').toLowerCase();
  if (!ca.ca || !ca.verify(ca.publicKey) || bytes.toString().includes('PRIVATE KEY')) {
    throw Error('请只使用服务器提供的公开 local-ca.crt 文件。');
  }
  if (expected && expected.replace(/[:\s]/g, '').toLowerCase() !== fingerprint) throw Error('根证书 SHA-256 与服务器不匹配，已停止。');
  return { ca, fingerprint };
}

export async function checkServer(origin, ca, address, onStage) {
  // An explicit adapter must never change the identity authenticated by TLS.
  if (address && !isLanIPv4(address) && address!=='127.0.0.1') throw Error('请使用本机或局域网 IPv4。');
  return new Promise((resolve, reject) => {
    const request = get(origin + '/api/v1/health', {
      ...(address?{family:4,autoSelectFamily:false,
        lookup:(_host,options,done)=>done(null,options.all?[{address,family:4}]:address,4)}:{}),
      ...(ca ? {ca:ca.toString()} : {}), agent: false, rejectUnauthorized: true, signal: AbortSignal.timeout(10000)
    }, response => {
      const leaf = response.socket.getPeerCertificate().raw;
      onStage?.('TLS',leaf);
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        if ((size += chunk.length) > 4096) response.destroy(Error('健康检查响应过大。'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks));
          if (response.statusCode !== 200 || data.ok!==true || typeof data.version !== 'string' ||
            (ca && !new X509Certificate(leaf).verify(ca.publicKey))) throw Error();
          resolve({ leaf, version: data.version });
        } catch { reject(Error('服务或证书与预期不一致，请检查服务器地址。')); }
      });
    });
    if(onStage)request.on('socket',socket=>{
      socket.once('connect',()=>onStage('TCP'));
      socket.once('secureConnect',()=>onStage('TLS',socket.getPeerCertificate()?.raw));
    });
    request.on('error', reject);
  });
}
