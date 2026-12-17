import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import path from 'node:path';
import { domainToASCII } from 'node:url';

export const LOCAL_CA_DIRECTORY = '.tls';
export const LOCAL_CA_CERTIFICATE = 'local-ca.crt';
const DAY = 86_400_000;

// RFC 5280 certificate fields used by the local CA and server certificate.
// Node's crypto implementation generates the keys and signs the DER payload.
function der(tag, ...parts) {
  const payload = Buffer.concat(parts);
  const bytes = [];
  for (let size = payload.length; size; size = Math.floor(size / 256)) bytes.unshift(size % 256);
  const length = payload.length < 128 ? [payload.length] : [0x80 | bytes.length, ...bytes];
  return Buffer.concat([Buffer.from([tag, ...length]), payload]);
}

const sequence = (...parts) => der(0x30, ...parts);
const oid = hex => der(0x06, Buffer.from(hex, 'hex'));
const octets = bytes => der(0x04, bytes);
const bits = (bytes, unused = 0) => der(0x03, Buffer.from([unused]), bytes);
const integer = bytes => der(0x02, bytes);
const signatureAlgorithm = sequence(oid('2a8648ce3d040302')); // ecdsa-with-SHA256
const serverAuth = sequence(oid('2b06010505070301'));
const usedFor = (byte, unused) => bits(Buffer.from([byte]), unused);
const extension = (id, content, critical = false) =>
  sequence(oid(id), ...(critical ? [der(0x01, Buffer.from([0xff]))] : []), octets(content));
const commonName = name => sequence(der(0x31, sequence(oid('550403'), der(0x0c, Buffer.from(name)))));
const spki = key => key.export({ type: 'spki', format: 'der' });
const keyIdentifier = publicKey => createHash('sha1').update(spki(publicKey)).digest();
const privatePem = key => key.export({ type: 'pkcs8', format: 'pem' });
const newKeys = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

function dateValue(date) {
  const iso = new Date(date).toISOString().slice(0, 19).replace(/[-T:]/g, '');
  const year = Number(iso.slice(0, 4));
  return year >= 1950 && year < 2050 ?
    der(0x17, Buffer.from(iso.slice(2) + 'Z')) : der(0x18, Buffer.from(iso + 'Z'));
}

function certificate({ subject, issuer, publicKey, signer, expiry, extensions }) {
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) || 1;
  const unsigned = sequence(der(0xa0, integer(Buffer.from([2]))), integer(serial), signatureAlgorithm,
    issuer, sequence(dateValue(Date.now() - DAY), dateValue(expiry)), subject, spki(publicKey),
    der(0xa3, sequence(...extensions)));
  const encoded = sequence(unsigned, signatureAlgorithm, bits(sign('sha256', unsigned, signer)));
  return new X509Certificate(encoded).toString();
}

function normalizedName(value) {
  const name = value.trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (isIP(name) === 6) return new URL(`https://[${name}]`).hostname.slice(1, -1);
  if (isIP(name) === 4) return name;
  const dns = domainToASCII(name).replace(/\.$/, '');
  return dns && dns.length <= 253 && dns.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ? dns : '';
}

function ipBytes(address) {
  if (isIP(address) === 4) return Buffer.from(address.split('.').map(Number));
  const [left, right] = address.split('::');
  const leading = left ? left.split(':') : [];
  const trailing = right ? right.split(':') : [];
  const pieces = [...leading, ...Array(8 - leading.length - trailing.length).fill('0'), ...trailing];
  return Buffer.from(pieces.map(piece => piece.padStart(4, '0')).join(''), 'hex');
}

function serverNames(host, extraNames) {
  const explicit = extraNames.split(',').map(name => name.trim()).filter(Boolean);
  if (explicit.some(name => !normalizedName(name))) throw Error('WENSHU_TLS_NAMES 包含无效的主机名或 IP 地址');
  let addresses = [];
  try { addresses = Object.values(networkInterfaces()).flatMap(entries => (entries ?? []).map(entry => entry.address)); }
  catch { /* Loopback and configured names still work when interfaces are unavailable. */ }
  return [...new Set(['localhost', '127.0.0.1', '::1', host, hostname(), ...addresses, ...explicit]
    .map(normalizedName).filter(name => name && !['0.0.0.0', '::'].includes(name)))];
}

function alternativeNames(names) {
  return extension('551d11', sequence(...names.map(name =>
    isIP(name) ? der(0x87, ipBytes(name)) : der(0x82, Buffer.from(name, 'ascii')))));
}

export async function replaceFile(file, content, mode) {
  const pending = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    await writeFile(pending, content, { flag: 'wx', mode });
    await rename(pending, file);
  } finally { await rm(pending, { force: true }); }
}

export function tlsPin(cert) {
  return createHash('sha256').update(spki(new X509Certificate(cert).publicKey)).digest('base64');
}

export function publicHttpsOrigin(value,certificate) {
  if(!value)return '';
  let url;
  try{url=new URL(value);}catch{throw Error('WENSHU_PUBLIC_URL 需要有效的 HTTPS 地址');}
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.href!==url.origin+'/'){
    throw Error('WENSHU_PUBLIC_URL 需要 HTTPS 站点地址，不能含路径或查询参数');
  }
  if(certificate){
    const name=url.hostname.replace(/^\[|\]$/g,''),cert=new X509Certificate(certificate);
    const matchingName=isIP(name)?cert.checkIP(name):cert.checkHost(name,{subject:'never'});
    if(!matchingName)throw Error('WENSHU_PUBLIC_URL 的主机名或 IP 地址不在 HTTPS 证书的 SAN 中');
    const now=Date.now();
    if(now<Date.parse(cert.validFrom)||now>=Date.parse(cert.validTo))throw Error('HTTPS 证书未到生效日期或已过期');
  }
  return url.origin;
}

export function environmentTls(env = process.env) {
  if (env.WENSHU_HTTP === '1') return undefined;
  return {certFile:env.WENSHU_TLS_CERT,keyFile:env.WENSHU_TLS_KEY,names:env.WENSHU_TLS_NAMES};
}

/** Called under the project data-directory lock. Only the CA certificate is public. */
export async function loadServerTls(dataDir, host, { certFile, keyFile, names = '', existingOnly = false }) {
  if (certFile || keyFile) {
    if (!certFile || !keyFile) throw Error('请同时配置 WENSHU_TLS_CERT 和 WENSHU_TLS_KEY');
    const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)]);
    return { options: { cert, key }, pin: tlsPin(cert) };
  }

  const directory = path.join(dataDir, LOCAL_CA_DIRECTORY);
  const rootFile = path.join(directory, 'local-ca.pem');
  const caPath = path.join(directory, LOCAL_CA_CERTIFICATE);
  if(!existingOnly) await mkdir(directory, { recursive: true, mode: 0o700 });
  let caKey, caCert;
  try {
    const pem = await readFile(rootFile, 'utf8');
    caKey = createPrivateKey(pem);
    caCert = new X509Certificate(pem);
    if (!caCert.ca || !caCert.checkPrivateKey(caKey) || !caCert.verify(caCert.publicKey)) {
      throw Error('络简本机证书与私钥不匹配');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const caName = commonName('Luojian Workspace Local CA');
  if (!caCert || Date.parse(caCert.validTo) <= Date.now()) {
    if(existingOnly)throw Error('请先从服务器本机启动服务并确认 HTTPS 证书有效');
    const { publicKey, privateKey } = newKeys();
    caKey = privateKey;
    const pem = certificate({ subject: caName, issuer: caName, publicKey, signer: caKey,
      expiry: Date.now() + 3650 * DAY, extensions: [
        extension('551d13', sequence(der(0x01, Buffer.from([0xff])), integer(Buffer.from([0]))), true),
        extension('551d0f', usedFor(0x06, 1), true), extension('551d25', serverAuth),
        extension('551d0e', octets(keyIdentifier(publicKey))),
      ] });
    caCert = new X509Certificate(pem);
    await replaceFile(rootFile, privatePem(caKey) + pem, 0o600);
  }
  const publicCertificate = caCert.toString();
  if (await readFile(caPath, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  }) !== publicCertificate) {
    if(existingOnly)throw Error('本机证书不匹配，请在服务器本机检查 HTTPS 配置');
    await replaceFile(caPath, publicCertificate, 0o644);
  }

  const { publicKey, privateKey } = newKeys();
  const cert = certificate({ subject: commonName('Luojian Workspace'), issuer: caName, publicKey, signer: caKey,
    expiry: Math.min(Date.now() + 365 * DAY, Date.parse(caCert.validTo)), extensions: [
      extension('551d13', sequence(), true), extension('551d0f', usedFor(0x80, 7), true),
      extension('551d25', serverAuth), alternativeNames(serverNames(host, names)),
      extension('551d23', sequence(der(0x80, keyIdentifier(caCert.publicKey)))),
    ] });
  return { options: { cert, key: privatePem(privateKey) }, caPath, publicCertificate,
    caFingerprint:createHash('sha256').update(caCert.raw).digest('hex'),pin:tlsPin(cert) };
}
