import {X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {connect,createServer,rootCertificates} from 'node:tls';
import {intermediates} from './duckdns-intermediates.js';

// ACME returns the leaf first. Rebuild its issuer path from the response,
// supplementing missing intermediates only when their signatures match.
// A self-signed root never belongs in the chain sent to browsers.
export function completeChain(pem,extra=intermediates){
  const [leaf,...rest]=String(pem).match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)||[];
  const chain=[new X509Certificate(leaf)];
  const pool=[...rest,...extra].map(cert=>new X509Certificate(cert));
  const used=new Set();
  for(let child=chain[0];;){
    used.add(child.fingerprint256);
    const issuer=pool.find(c=>c.ca&&!used.has(c.fingerprint256)&&c.subject!==c.issuer&&
      child.checkIssued(c)&&child.verify(c.publicKey));
    if(!issuer)break;
    chain.push(issuer);
    child=issuer;
  }
  return chain.map(c=>c.toString().trim()+'\n').join('');
}

// Connect by address, check the DNS name and verify the exact leaf under
// Node's bundled public roots, independently of local CA installations.
export function verifyListener({address,domain,fingerprint},port=443,ca=rootCertificates,timeoutMs=6000){
  return new Promise((resolve,reject)=>{
    const socket=connect({host:address,port,servername:domain,ca,rejectUnauthorized:true,signal:AbortSignal.timeout(timeoutMs)});
    socket.once('error',reject);
    socket.once('secureConnect',()=>{
      const valid=socket.authorized&&socket.getPeerX509Certificate()?.fingerprint256===fingerprint;
      socket.destroy();
      if(valid)resolve();
      else reject(Object.assign(Error(),{code:'CERT_FINGERPRINT_MISMATCH'}));
    });
  });
}

// Exercise the actual SNI context in isolation before exposing it on a LAN
// listener. A blocked connection to the NIC cannot invalidate this check.
export async function validateChain(entry,ca=rootCertificates){
  const address='127.0.0.1';
  const server=createServer({handshakeTimeout:6000,SNICallback:(name,done)=>done(null,name===entry.domain?entry.context:null)},
    socket=>socket.destroy());
  try{
    server.listen(0,address);
    await once(server,'listening');
    await verifyListener({...entry,address},server.address().port,ca);
  }finally{server.close();}
}

const reasons=new Map([
  ['CERT_FINGERPRINT_MISMATCH','返回了另一张证书，请检查 443 监听程序和反向代理'],
  ['ERR_TLS_CERT_ALTNAME_INVALID','返回的证书不包含该域名，请检查域名与反向代理'],
  ['CERT_NOT_YET_VALID','证书尚未生效，请同步服务器时间'],
  ['CERT_HAS_EXPIRED','证书已过期，请核对服务器时间与证书有效期'],
  ['UNABLE_TO_VERIFY_LEAF_SIGNATURE','缺少签发证书或返回了本地证书'],
  ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY','证书链无法连接到受信任的公开根证书'],
  ['SELF_SIGNED_CERT_IN_CHAIN','证书链包含不受信任的自签名证书'],
  ['DEPTH_ZERO_SELF_SIGNED_CERT','返回了自签名证书'],
  ['ECONNREFUSED','连接被拒绝，请检查监听地址和端口'],
  ['ECONNRESET','连接被重置，请检查安全软件和反向代理'],
  ['EACCES','系统拒绝访问，请检查服务账户与网络策略'],
  ['EHOSTUNREACH','网卡地址不可达，请检查本机路由'],
  ['ETIMEDOUT','连接超时，请检查网络策略'],
  ['ABORT_ERR','握手超时，请检查网络策略']
]);
export function tlsReason(error){
  const code=error?.code;
  const reason=reasons.get(code);
  return reason?reason+'（'+code+'）':'TLS 握手失败，请检查监听程序和证书链';
}
