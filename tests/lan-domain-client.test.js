import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {X509Certificate} from 'node:crypto';
import {rootCertificates} from 'node:tls';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {openPortableZip} from '../public/core/portable-archive.js';
import {deploymentKit} from '../scripts/lan-access.mjs';
import {buildDomainDiagnosticKit,verifiedDomainUrl} from '../scripts/export-lan-client.mjs';
import {diagnoseDomain} from '../scripts/lan-client.mjs';
import {loadServerTls} from '../server/local-tls.js';
import {knownCertificate} from '../third-party/luojian-mcp/dist/server-ca.mjs';

const domain='fixture-public.duckdns.org',url='https://'+domain,address='192.168.7.18';
// Two distinct, parseable public certificates stand in for leaves in mock
// probe results. The separate TLS fixture exercises actual chain checks.
const [leaf,otherLeaf]=rootCertificates;
const fingerprint=new X509Certificate(leaf).fingerprint256;
const status={
  state:'running',settings:{host:'0.0.0.0',port:3210,enabled:false},
  runtime:{duckdns:{domain,url,address},mcpCaFingerprint:'a'.repeat(64)},
  adapters:[{label:'LAN',address},{label:'Wi-Fi',address:'10.0.0.2'}],
};

test('a public domain kit must match the active verified domain and selected adapter',async()=>{
  assert.equal(verifiedDomainUrl(status.runtime,address),url);
  assert.equal(verifiedDomainUrl(status.runtime,'10.0.0.2'),'');
  assert.equal(verifiedDomainUrl({duckdns:{domain,address,url:''}},address),'');
  for(const value of ['https://other.duckdns.org',url+':3210',url+'/path','http://'+domain,'https://'+address]){
    assert.throws(()=>verifiedDomainUrl({duckdns:{domain,address,url:value}},address));
  }
  await assert.rejects(deploymentKit(status,address,null),/网卡/);
  await assert.rejects(deploymentKit(status,'10.0.0.2',url),/网卡/);
  await assert.rejects(deploymentKit({...status,runtime:{...status.runtime,duckdns:{}}},address,url),/网卡/);
  const pending={...status,runtime:{...status.runtime,duckdns:{configured:true,domain,address,url:''}}};
  await assert.rejects(deploymentKit(pending,address,null),/DuckDNS/);
  const diagnostic={...status,runtime:{mcpCaFingerprint:status.runtime.mcpCaFingerprint,lanDomainTarget:{domain,address}}};
  await assert.rejects(deploymentKit(diagnostic,address,null),/DuckDNS/);
  for(const current of [pending,status,diagnostic]){
    const sameDomain={...current,settings:{...status.settings,enabled:true,domain},
      runtime:{...current.runtime,publicUrl:url+':3210'}};
    await assert.rejects(deploymentKit(sameDomain,'10.0.0.2',url+':3210'),/DuckDNS/);
  }
});

test('a standalone domain checker includes only the validated target, instructions and read-only commands',async()=>{
  for(const bad of [{domain:'other.example'}, {domain:'host.duckdns.org/x'}, {address:'127.0.0.1'}, {address:'8.8.8.8'}])
    await assert.rejects(buildDomainDiagnosticKit({domain,address,...bad}),/域名/);
  const archive=await openPortableZip(new Blob([await buildDomainDiagnosticKit({domain,address,token:'synthetic'})]));
  const prefix='Luojian-Domain-Check/';
  assert.deepEqual([...archive.entries.keys()].sort(),['Clash-Verge.txt','README.txt','diagnose-domain.cmd','diagnose-domain.sh','domain-check.json','scripts/diagnose-domain.ps1'].map(s=>prefix+s));
  const contents=async file=>(await archive.read(prefix+file)).text();
  assert.deepEqual(JSON.parse(await contents('domain-check.json')),{domain,address});
  const guide=(await contents('Clash-Verge.txt')).split(/\r?\n/);
  assert.deepEqual(guide.filter(line=>/^(hosts:|  ")/.test(line)),['hosts:',`  "${domain}": "${address}"`]);
  assert.match(guide.join(' '),/仅当 DNS 解析失败且网管确认.*固定内网地址.*已有 hosts.*保留其他设置，不改系统 hosts.*撤销旧映射/);
  const rules=guide.filter(line=>line.includes(',DIRECT'));
  assert.deepEqual(rules,['DOMAIN,'+domain+',DIRECT','IP-CIDR,'+address+'/32,DIRECT,no-resolve']);
  const shell=await contents('diagnose-domain.sh');
  assert.ok(shell.includes(`set -- '${domain}' '${address}'`));
  assert.match(shell,/--resolve "\$domain:443:\$address"/);
  assert.doesNotMatch(shell,/--insecure|--location| -k\b|synthetic/);
  const commands=await contents('diagnose-domain.cmd')+await contents('scripts/diagnose-domain.ps1');
  assert.doesNotMatch(commands,/synthetic|\bBypass\b|Import-Certificate|certutil|Set-Content|RunAs|CertificateValidationCallback|Invoke-Expression/i);
  for(const check of ['AuthenticateAsClientAsync($domain)','AllowAutoRedirect=$false','DNS_MISMATCH','TCP_FAIL','TLS_FAIL','DOMAIN_OK','HEALTH_FAIL','Find-NetRoute','VIRTUAL_DNS','PROXY_USED','TLS_LOCAL_CA','TLS_DIFFERENT','ServicePoint.Certificate','GetRawCertData'])
    assert.ok(commands.includes(check));
  for(const value of ['bad',fingerprint+'\n',fingerprint.slice(0,-3),[fingerprint]])
    await assert.rejects(buildDomainDiagnosticKit({domain,address,fingerprint:value}),/SHA-256/);
  const withReference=await openPortableZip(new Blob([await buildDomainDiagnosticKit({domain,address,fingerprint})]));
  assert.deepEqual(JSON.parse(await (await withReference.read(prefix+'domain-check.json')).text()),{domain,address,fingerprint});
  assert.ok((await (await withReference.read(prefix+'diagnose-domain.sh')).text()).includes(fingerprint));
});

test('virtual DNS and direct HTTPS failures stay separate from the regular domain request',async()=>{
  const resolve=async()=>[{address:'198.18.0.42'}];
  for(const step of ['TCP','TLS','HEALTH']){
    const result=await diagnoseDomain({domain,address,fingerprint},{resolve,probe:async(origin,ca,ip,progress)=>{
      assert.equal(origin,url);
      assert.equal(ca,null);
      if(!ip)return {version:'1.0.0',leaf};
      assert.equal(ip,address);
      if(step!=='TCP')progress('TCP');
      if(step==='HEALTH')progress('TLS',leaf);
      throw Error('private-response');
    }});
    assert.equal(result.ok,true);
    const lines=result.lines.join('\n');
    assert.match(lines,/DNS_MISMATCH.*198\.18\.0\.42.*代理/);
    assert.match(lines,/DOMAIN_OK/);
    assert.ok(lines.includes('['+step+'_FAIL]'));
    assert.doesNotMatch(lines,/private-response/);
  }
  const normalFail=await diagnoseDomain({domain,address},{resolve:async()=>[],probe:async(_url,_ca,ip)=>{
    if(ip)return {version:'1.0.0',leaf};
    throw Error('private-response');
  }});
  assert.equal(normalFail.ok,false);
  assert.match(normalFail.lines.join(' '),/DNS_FAIL.*TCP_OK.*TLS_OK.*HEALTH_OK.*DOMAIN_FAIL/);
});

test('diagnostics refuse false success for a different, missing or stale leaf even when HTTPS health returns ok',async()=>{
  const probePair=(direct,normal,expected)=>diagnoseDomain({domain,address,fingerprint:expected},{
    resolve:async()=>[{address}],probe:async(_url,_ca,ip)=>({leaf:ip?direct:normal,version:'1.0.0'}),
  });
  assert.ok((await probePair(leaf,leaf)).ok);
  assert.ok((await probePair(leaf,leaf,fingerprint)).ok);
  for(const [first,second,expected,warning] of [
    [leaf,otherLeaf,undefined,'TLS_DIFFERENT'],[otherLeaf,otherLeaf,fingerprint,'TLS_DIFFERENT'],
    [leaf,null,fingerprint,'TLS_UNVERIFIED'],[null,otherLeaf,undefined,'TLS_UNVERIFIED'],
  ]){
    const {lines,ok}=await probePair(first,second,expected);
    assert.equal(ok,false);
    assert.ok(lines.some(line=>line.includes(warning)));
    assert.doesNotMatch(lines.join(' '),/DOMAIN_OK/);
  }
});

test('the Unix checker compares the same curl transaction and identifies limited curl builds', {
  skip:process.platform==='win32',
},async t=>{
  const shell=await readFile('scripts/diagnose-domain.sh','utf8');
  const run=async(first,second,expected='')=>{
    const script=`
      uname(){ echo Test; }
      curl(){
        case "$*" in *--resolve*) pem=$FIRST;; *) pem=$SECOND;; esac
        printf '{"ok":true,"version":"1.0.0"}\\nLJ_CHECK 200 %s\\nCert:%s\\n' "$address" "$pem"
      }
    `+shell;
    return promisify(execFile)('sh',['-c',script,'test',domain,address,expected],{
      env:{PATH:process.env.PATH,FIRST:first,SECOND:second},timeout:5000,
    }).then(({stdout})=>({stdout,code:0}),e=>({stdout:e.stdout,code:e.code}));
  };
  const noLeaf=await run('','',fingerprint);
  assert.match(noLeaf.stdout,/TLS_UNVERIFIED/);
  assert.doesNotMatch(noLeaf.stdout,/DOMAIN_OK/);
  assert.equal(noLeaf.code,1);
  if(!await promisify(execFile)('openssl',['version']).then(()=>true,()=>false))return;
  const trusted=await run(leaf,leaf,fingerprint);
  assert.match(trusted.stdout,/DOMAIN_OK/);
  assert.equal(trusted.code,0);
  const dir=await mkdtemp(join(tmpdir(),'luojian-domain-shell-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {options}=await loadServerTls(dir,'127.0.0.1',{names:domain});
  for(const [first,second,reference,warning] of [
    [leaf,otherLeaf,'',/TLS_DIFFERENT/],[otherLeaf,otherLeaf,fingerprint,/TLS_DIFFERENT/],
    [options.cert,options.cert,'',/TLS_LOCAL_CA/],
  ]){
    const result=await run(first,second,reference);
    assert.match(result.stdout,warning);
    assert.doesNotMatch(result.stdout,/DOMAIN_OK/);
    assert.equal(result.code,1);
  }
});

test('public domain ZIP and isolated installer use verified TLS with no IP, private CA or inherited MCP credentials',async t=>{
  const root=await mkdtemp(join(tmpdir(),'luojian-domain-client-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {options,caPath}=await loadServerTls(root,'127.0.0.1',{names:domain});
  const requests=[];
  const server=createServer(options,(req,res)=>{
    requests.push([req.socket.servername,req.headers.host,req.url]);
    res.end(JSON.stringify({ok:true,version:'fixture'}));
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());

  // Only change the socket destination in the child. Exercise Node's real
  // chain and name checks, without LAN/DNS traffic or a privileged 443 bind.
  const preload=join(root,'loopback.cjs');
  await writeFile(preload,`
    const https=require('node:https'),get=https.get;
    require('node:dns/promises').lookup=async()=>[{address:'198.18.0.88'}];
    https.get=(url,options,callback)=>{
      if(url!==${JSON.stringify(url+'/api/v1/health')} || options.ca || !options.rejectUnauthorized)throw Error('Unexpected TLS request');
      return get(url,{...options,port:${server.address().port},headers:{Host:${JSON.stringify(domain)}},
        lookup:(_name,options,done)=>done(null,options.all?[{address:'127.0.0.1',family:4}]:'127.0.0.1',4)},callback);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const home=join(root,'isolated-user');
  const run=(args,trust,cwd)=>promisify(execFile)(process.execPath,['--require',preload,...args],{
    cwd,windowsHide:true,timeout:15000,env:{...process.env,HOME:home,USERPROFILE:home,NODE_EXTRA_CA_CERTS:trust?caPath:undefined},
  });
  const kitPath=join(root,'kit.zip');
  const build=trust=>run(['--input-type=module','--eval',`
    import {deploymentKit} from './scripts/lan-access.mjs';
    import {writeFile} from 'node:fs/promises';
    const kit=await deploymentKit(${JSON.stringify(status)},'${address}','${url}');
    if(kit.fingerprint!==''||kit.version!=='fixture')throw Error('Unexpected domain kit');
    await writeFile(${JSON.stringify(kitPath)},kit.bytes);
  `],trust);
  await assert.rejects(build(false),/certificate|issuer|self.signed/i);
  await build(true);
  const archive=await openPortableZip(new Blob([await readFile(kitPath)]));
  const folder=join(root,'Luojian-LAN-Client');
  for(const name of archive.entries.keys()){
    assert.ok(name.startsWith('Luojian-LAN-Client/')&&!name.includes('..'));
    assert.doesNotMatch(name,/local-ca\.crt|lan-network\.json|lan-client-address\.txt|setup-browser\.cmd/);
    await mkdir(dirname(join(root,name)),{recursive:true});
    await writeFile(join(root,name),Buffer.from(await (await archive.read(name)).arrayBuffer()));
  }
  for(const name of ['open-luojian.cmd','open-luojian.sh','lan-client-url.txt','lan-mcp-url.txt','连接说明.txt']){
    const content=await readFile(join(folder,name),'utf8');
    assert.ok(content.includes(url),name);
    assert.ok(!content.includes(address)&&!content.includes('#sha256='),name);
    if(name.endsWith('-url.txt'))assert.equal(content.trim(),url);
  }

  const profiles=join(home,'.config','luojian-mcp');
  const diagnostic=trust=>run(['scripts/lan-client.mjs','--diagnose','--mcp'],trust,folder);
  await assert.rejects(diagnostic(false),e=>/TLS_FAIL/.test(e.stdout)&&/DOMAIN_FAIL/.test(e.stdout));
  // A machine that previously trusted the built-in CA can complete TLS.
  // The public-domain diagnostic must still warn before login.
  await assert.rejects(diagnostic(true),error=>{
    assert.match(error.stdout,/DNS_MISMATCH.*198\.18\.0\.88/);
    assert.match(error.stdout,/TLS_LOCAL_CA/);
    assert.doesNotMatch(error.stdout,/HEALTH_OK|DOMAIN_OK|TLS_OK/);
    return true;
  });
  assert.deepEqual(requests.splice(1),Array(2).fill([domain,domain,'/api/v1/health']));
  await assert.rejects(readdir(profiles),{code:'ENOENT'});
  await mkdir(profiles,{recursive:true});
  const old=join(profiles,'config.json');
  const original=JSON.stringify({url:'https://'+address,password:'synthetic'});
  await writeFile(old,original);
  const install=trust=>run(['scripts/lan-client.mjs','--mcp','--client','stdio'],trust,folder);
  await assert.rejects(install(false),/certificate|issuer|self.signed/i);
  assert.deepEqual(await readdir(profiles),['config.json']);
  await install(true);
  await install(true);
  const [descriptor]=await readdir(join(profiles,'connections'));
  const {mcpServers}=JSON.parse(await readFile(join(profiles,'connections',descriptor)));
  const config=mcpServers.luojian.env.LUOJIAN_CONFIG;
  assert.equal(dirname(config),profiles);
  assert.deepEqual(JSON.parse(await readFile(config)),{url});
  assert.equal(await readFile(old,'utf8'),original);
  assert.deepEqual(requests,Array(3).fill([domain,domain,'/api/v1/health']));
  const pin=knownCertificate(url,profiles);
  await mkdir(dirname(pin),{recursive:true});
  await writeFile(pin,'old-pin');
  await assert.rejects(install(true),/已有本地证书绑定/);
  assert.equal(await readFile(pin,'utf8'),'old-pin');
  assert.equal(await readFile(old,'utf8'),original);
});
