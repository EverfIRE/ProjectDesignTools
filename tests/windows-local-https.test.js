import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadServerTls } from '../server/local-tls.js';
import { installLocalHttpsTrust, localHttpsOrigins, setupWindowsLocalHttps } from '../server/windows-local-https.js';

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'luojian-windows-https-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return loadServerTls(directory, '127.0.0.1', {});
}

test('desktop setup keeps both workspace browser origins available', () => {
  assert.deepEqual(localHttpsOrigins('0.0.0.0', 3210), ['https://127.0.0.1:3210', 'https://localhost:3210']);
  assert.deepEqual(localHttpsOrigins('::', 3210), ['https://[::1]:3210', 'https://localhost:3210']);
  assert.deepEqual(localHttpsOrigins('0.0.0.0', 443), ['https://127.0.0.1', 'https://localhost']);
  assert.deepEqual(localHttpsOrigins('192.168.0.2', 4321), ['https://192.168.0.2:4321']);
  assert.deepEqual(localHttpsOrigins('0.0.0.0', 3210, 'https://example.test'), ['https://example.test']);
});

test('Windows HTTPS prompts before importing and verifies the actual leaf after adding its own CA', async t => {
  const tls = await fixture(t);
  const leaf = tls.options.cert;
  const cert = new X509Certificate(await readFile(tls.caPath));
  let trusted = false;
  const events = [];
  const ready = await setupWindowsLocalHttps({
    caPath: tls.caPath, caFingerprint: tls.caFingerprint, leaf,
    isTrusted(value) { assert.equal(value, leaf); events.push('check'); return trusted; },
    ask(message) { assert.match(message, /当前 Windows 用户/); events.push('consent'); return 'y'; },
    addTrust(der) { assert.deepEqual(der, cert.raw); events.push('import'); trusted = true; },
  });
  assert.equal(ready, true);
  assert.deepEqual(events, ['check', 'consent', 'import', 'check']);
});

test('Windows HTTPS skips import when declined or when the exact leaf is already trusted', async t => {
  const tls = await fixture(t);
  const options = {
    caPath: tls.caPath, caFingerprint: tls.caFingerprint, leaf: tls.options.cert,
    addTrust() { assert.fail('No import should be attempted'); },
  };
  assert.equal(await setupWindowsLocalHttps({ ...options, isTrusted: () => false, ask: () => 'n' }), false);
  assert.equal(await setupWindowsLocalHttps({ ...options, isTrusted: () => true, ask: () => assert.fail('A trusted CA needs no prompt') }), true);
  assert.equal(await setupWindowsLocalHttps({ ...options, isTrusted: () => false }), false);
});

test('Windows HTTPS will neither enroll a substituted CA nor report success without trust', async t => {
  const tls = await fixture(t);
  const foreign = await fixture(t);
  const options = {
    caPath: tls.caPath, caFingerprint: tls.caFingerprint, leaf: tls.options.cert,
    isTrusted: () => false, ask: () => 'y',
  };
  await assert.rejects(setupWindowsLocalHttps({ ...options, addTrust: () => {} }), /仍不信任/);
  await writeFile(tls.caPath, await readFile(foreign.caPath));
  await assert.rejects(setupWindowsLocalHttps({
    ...options, addTrust: () => assert.fail('Substituted certificate must never be passed to Windows'),
  }), /根证书.*不匹配/);
});

test('Windows enrollment stages the verified DER and scopes certutil to the current user', async t => {
  const tls = await fixture(t);
  const der = new X509Certificate(await readFile(tls.caPath)).raw;
  let staged;
  await installLocalHttpsTrust(der, async (executable, args) => {
    assert.equal(path.basename(executable), 'certutil.exe');
    assert.deepEqual(args.slice(0, -1), ['-user', '-addstore', 'Root']);
    staged = args.at(-1);
    assert.deepEqual(await readFile(staged), der);
  });
  await assert.rejects(readFile(staged), { code: 'ENOENT' });
});

test('the real Windows trust check rejects a freshly generated CA without enrollment', { skip: process.platform !== 'win32' }, async t => {
  const tls = await fixture(t);
  assert.equal(await setupWindowsLocalHttps({
    caPath: tls.caPath, caFingerprint: tls.caFingerprint, leaf: tls.options.cert,
    addTrust: () => assert.fail('Trust must not be added without consent'),
  }), false);
});
