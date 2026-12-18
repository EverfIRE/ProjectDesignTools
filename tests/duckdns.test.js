import {X509Certificate} from 'node:crypto';
import {createSecureContext} from 'node:tls';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import net from 'node:net';
import {once} from 'node:events';
import WebSocket,{WebSocketServer} from 'ws';
import {loadServerTls} from '../server/local-tls.js';
import {completeChain,validateChain,verifyListener} from '../server/duckdns-tls.js';
import {isolateDomainTls} from '../server/duckdns-https.js';
import {openRemoteAdmin} from '../scripts/remote-admin.mjs';
import {createManagementHttpsCheck} from '../scripts/server-admin.mjs';
import {createApp} from '../server/app.js';
import {createDuckDns,maintenanceDomain} from '../server/duckdns.js';
import {duckName,updateDuck,issuanceError} from '../server/duckdns-provider.js';

const domain='projectdoc.duckdns.org',address='10.128.33.180',token='example-token-12345678',txt='a'.repeat(43);
const apply={action:'apply',domain:'https://'+domain+'/',address,token,agree:true};
const settings={domain,address,token};

test('DuckDNS binds only one exact name and sends an explicit private IPv4, never a WAN inference',async()=>{
  assert.equal(duckName(apply.domain),domain);
  for(const name of ['x.duckdns.org:443','a.b.duckdns.org','a.duckdns.org/path','other.org','x@x.duckdns.org','https://.duckdns.org','a.duckdns.org.evil.org','-a.duckdns.org'])
    assert.throws(()=>duckName(name));
  const {signal}=new AbortController();
  const sent=[];
  const send=async(url,options)=>{
    assert.equal(url.origin,'https://www.duckdns.org');
    assert.equal(options.redirect,'error');
    sent.push(Object.fromEntries(url.searchParams));
    return new Response('OK\n'+address+'\n\nNOCHANGE');
  };
  await updateDuck(settings,signal,undefined,false,send);
  await updateDuck(settings,signal,txt,false,send);
  await updateDuck(settings,signal,txt,true,send);
  assert.deepEqual(sent,[{domains:'projectdoc',token,ip:address,verbose:'true'},
    {domains:'projectdoc',token,txt},{domains:'projectdoc',token,txt,clear:'true'}]);
  await assert.rejects(updateDuck(settings,signal,undefined,true,send),/参数/);
  await assert.rejects(updateDuck(settings,signal,undefined,false,async()=>new Response('KO')),/拒绝/);
  await assert.rejects(updateDuck(settings,signal,undefined,false,async()=>new Response('OK\n8.8.8.8')),/未确认/);
  await assert.rejects(updateDuck(settings,signal,undefined,false,async u=>{throw Error(u.href);}),e=>!e.message.includes(token));
});

async function fixture(t){
  const data=await mkdtemp(join(tmpdir(),'duck-'));
  const base=await loadServerTls(data,'127.0.0.1',{});
  const other=await loadServerTls(data,'127.0.0.1',{names:domain});
  const writes=[];
  let entries=[],clock=Date.now();
  const options={data,addresses:()=>[{address}],ensurePort:async()=>{},releasePort:()=>{},now:()=>clock,
    lookup:async type=>type==='TXT'?entries:[],matches:async()=>true,wait:async check=>check(),
    update:async(config,_signal,value,clear)=>{
      assert.equal(config.token,token);
      writes.push(value?clear?'clear':'txt':'ip');
      if(value)entries=clear?[]:[value];
    },
    validate:entry=>validateChain(entry,base.publicCertificate),verify:async()=>{},issue:async(_settings,_signal,present,remove)=>{
      await present(txt);await remove(txt);
      return other.options;
    }};
  const instances=[];
  function open(overrides={}){
    const instance=createDuckDns({...options,...overrides});
    instances.push(instance);
    return instance;
  }
  t.after(async()=>{for(const i of instances)await i.close();await rm(data,{recursive:true,force:true});});
  return {base,other,open,data,writes,time:value=>{clock=value;}};
}
test('DuckDNS binds only a listening adapter, requires consent, redacts secrets and blocks concurrent runs',async t=>{
  const {open,writes,other}=await fixture(t);
  const service=open({matches:async()=>false});
  for(const input of [{agree:false},{address:'192.168.0.5'},{address:'8.8.8.8'},{token:''},{domain:'evil.com'}])
    assert.throws(()=>service.submit({...apply,...input}));
  assert.deepEqual(writes,[]);
  assert.equal(service.submit(apply).busy,true);
  assert.throws(()=>service.submit(apply),/正在进行/);
  await service.idle();
  assert.equal(service.origin(),'');
  assert.match(service.status().message,/本机解析/);
  assert.ok(!JSON.stringify(service.status()).includes(token));
  assert.deepEqual(writes,['ip','txt','clear']);
  assert.ok(service.status().expires);
  assert.match(service.status().message,/443 已通过/);
  const socket={encrypted:true,localPort:443,servername:domain,getCertificate:()=>new X509Certificate(other.options.cert)};
  const fromClient=(host=domain,overrides={})=>service.servingOrigin({headers:{host},socket:{...socket,...overrides}});
  assert.equal(fromClient(),'https://'+domain);
  assert.equal(fromClient(domain+':443'),'https://'+domain);
  assert.equal(fromClient(domain+':3210'),'');
  assert.equal(fromClient('other.duckdns.org'),'');
  assert.equal(fromClient(domain,{servername:'other.duckdns.org'}),'');
  assert.equal(fromClient(domain,{servername:false}),'');
  assert.equal(fromClient(domain,{localPort:3210}),'');
  assert.equal(fromClient(domain,{getCertificate:()=>({fingerprint256:'wrong'})}),'');
  assert.equal(fromClient(domain,{encrypted:false}),'');
  service.submit({action:'check'});await service.idle();
  assert.deepEqual(writes,['ip','txt','clear']);
});

test('ACME failures identify the failing check without exposing request details',()=>{
  for(const [code,reason,expected] of [
    ['ETIMEDOUT','',/出站/],['ENOTFOUND','',/无法解析/],['UNABLE_TO_VERIFY_LEAF_SIGNATURE','',/HTTPS 证书/],
    ['','SERVFAIL looking up CAA',/CAA/],['','Incorrect TXT record',/公开 DNS/],['','too many certificates',/限制/]
  ]){
    const failure=issuanceError({code,message:reason+' '+token});
    assert.match(failure.message,expected);
    assert.ok(!failure.message.includes(token));
  }
});

test('DuckDNS SNI preserves IP TLS, reloads after restart and keeps the last verified certificate on renewal failure',async t=>{
  const {open,writes,data,base,other,time}=await fixture(t);
  const service=open();
  service.submit(apply);
  await service.idle();
  assert.equal(service.origin(),'https://'+domain,service.status().message);
  assert.deepEqual(writes,['ip','txt','clear']);
  const file=join(data,'.tls','duckdns','settings.json');
  if(process.platform!=='win32')assert.equal((await stat(file)).mode&0o777,0o600);
  assert.doesNotMatch(JSON.stringify(service.status()),/PRIVATE KEY|example-token/);
  const probe=async (sni,servername,pin)=>{
    const srv=https.createServer({...base.options,SNICallback:sni},(req,res)=>res.end('ok'));
    await new Promise(done=>srv.listen(0,'127.0.0.1',done));
    try{
      await new Promise((resolve,reject)=>https.get({host:'127.0.0.1',port:srv.address().port,ca:base.publicCertificate,
        agent:false,servername},res=>{
          assert.equal(res.socket.getPeerCertificate().raw.toString('base64'),pin.cert.split('\n').slice(1,-2).join(''));
          res.resume();res.once('end',resolve);
        }).once('error',reject));
    }finally{srv.close();}
  };
  await probe(service.sni,domain,other.options);
  await probe(service.sni,'localhost',base.options);
  await probe(maintenanceDomain(data).sni,domain,other.options);
  await service.close();
  const restarted=open({issue:async()=>{throw Error(token);}});
  await restarted.start();await restarted.idle();
  assert.equal(restarted.origin(),service.origin());
  assert.deepEqual(writes,['ip','txt','clear']);
  time(restarted.status().renewAt+1);
  restarted.submit({action:'check'});await restarted.idle();
  assert.ok(restarted.status().message);
  assert.ok(!JSON.stringify(restarted.status()).includes(token));
  assert.equal(restarted.origin(),'https://'+domain);
  restarted.submit({action:'disable'});await restarted.idle();
  assert.equal(restarted.origin(),'');
  await assert.rejects(stat(file),{code:'ENOENT'});
});

test('local DNS filtering does not prevent renewal, and only a verified 443 endpoint is recommended',async t=>{
  const {open,writes,time}=await fixture(t);
  let matches=true;
  const service=open({matches:async()=>matches});
  service.submit(apply);await service.idle();
  assert.equal(service.origin(),'https://'+domain);
  assert.ok(service.status().issuer);
  matches=false;
  time(service.status().renewAt+1);
  service.submit({action:'check'});await service.idle();
  assert.deepEqual(writes,['ip','txt','clear','txt','clear']);
  assert.equal(service.origin(),'');
  assert.match(service.status().message,/本机解析/);
  matches=true;
  time(Date.now());
  service.submit({action:'check'});await service.idle();
  assert.equal(service.origin(),'https://'+domain);
  assert.equal(service.status().message,'');
});

test('DuckDNS refuses conflicts and failed TLS trust checks',async t=>{
  const {open,writes}=await fixture(t);
  for(const [overrides,expected] of [
    [{ensurePort:async()=>{throw Error();}},/443/],
    [{lookup:async()=>['::1']},/IPv6/],
    [{lookup:async type=>type==='TXT'?['existing']:[]},/其他 TXT/],
    [{verify:async()=>{throw Error();}},/公开证书已安装.*443.*握手失败/]
  ]){
    const s=open(overrides);
    s.submit(apply);await s.idle();
    assert.match(s.status().message,expected);
    assert.equal(s.origin(),'');
    await s.close();
  }
  assert.deepEqual(writes,['ip','ip','txt','clear']);
});

test('only local monitor can manage DuckDNS, loopback-only deployment cannot publish a LAN address',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'duck-service-')),monitorKey='b'.repeat(64);
  const app=await createApp({dataDir,tls:{},monitorKey});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const ca=await readFile(app.caPath);
  const call=(headers,input=apply)=>new Promise((resolve,reject)=>{
    const req=https.request({host:'127.0.0.1',port:app.port,ca,path:'/api/local-admin/duckdns',method:'POST',agent:false,
      headers:{...headers,'Content-Type':'application/json'}},res=>{
      let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,body}));
    });
    req.once('error',reject);req.end(JSON.stringify(input));
  });
  const headers={'x-luojian-monitor-key':monitorKey,'x-luojian-local-monitor':'1'};
  assert.equal((await call({})).status,404);
  assert.equal((await call({...headers,Origin:'https://example.org'})).status,403);
  assert.equal((await call({},{action:'status'})).status,404);
  assert.deepEqual(await call(headers,{action:'status'}),{status:200,body:'{"supported":true}'});
  assert.equal((await call(headers,{action:'status',token})).status,400);
  const result=await call(headers);
  assert.equal(result.status,400);
  assert.match(result.body,/网卡/);
  assert.ok(!result.body.includes(token));
});

test('ACME uses an exact DNS-01 challenge, signs a CSR and cleans up on an offline ACME exchange',async t=>{
  const {issueCertificate}=await import('../server/duckdns-provider.js');
  const {default:acme}=await import('../server/acme.cjs');
  const base='https://acme-v02.api.letsencrypt.org/';
  const original=acme.axios.defaults.adapter;
  t.after(()=>{acme.axios.defaults.adapter=original;});
  const operations=[];
  acme.axios.defaults.adapter=async config=>{
    const endpoint=config.url.slice(base.length);
    const headers={location:base+endpoint+'-id','replay-nonce':'nonce'};
    const payload=config.data&&JSON.parse(config.data).payload;
    const value=payload&&JSON.parse(Buffer.from(payload,'base64url'));
    const responses={
      directory:{newNonce:base+'nonce',newAccount:base+'account',newOrder:base+'order'},
      nonce:'',account:{status:'valid'},order:{status:'pending',finalize:base+'finalize',authorizations:[base+'auth']},
      auth:{identifier:{type:'dns',value:domain},status:'pending',challenges:['http-01','dns-01'].map(type=>({type,token:'challenge-token',url:base+type}))},
      'dns-01':{status:'valid'},finalize:{status:'valid',certificate:base+'cert'},cert:'mock chain'
    };
    operations.push([endpoint,value]);
    return {config,headers,status:['account','order'].includes(endpoint)?201:200,data:responses[endpoint]};
  };
  const accountKey=await acme.crypto.createPrivateEcdsaKey();
  const values=[];
  const result=await issueCertificate({accountKey,domain},new AbortController().signal,
    async value=>values.push(value),async value=>values.push(value));
  assert.equal(result.cert,'mock chain');
  assert.match(result.key,/PRIVATE KEY/);
  assert.equal(values.length,2);
  assert.equal(values[0],values[1]);
  assert.match(values[0],/^[\w-]{43}$/);
  assert.deepEqual(operations.find(([k])=>k==='order')[1].identifiers,[{type:'dns',value:domain}]);
  assert.ok(operations.find(([k])=>k==='finalize')[1].csr);
  assert.ok(!operations.some(([k])=>k==='http-01'));
});

test('untrusted candidates stay private and survive retries, restarts and token refresh without another order',async t=>{
  const {open,writes,data,base}=await fixture(t);
  const service=open({validate:validateChain});
  service.submit(apply);await service.idle();
  assert.match(service.status().message,/未启用.*UNABLE_TO_VERIFY_LEAF_SIGNATURE/);
  assert.equal(service.status().pendingCertificate,true);
  assert.equal(service.status().expires,undefined);
  assert.equal(service.origin(),'');
  const context=sni=>new Promise(resolve=>sni(domain,(_error,value)=>resolve(value)));
  assert.equal(await context(service.sni),null);
  assert.equal(await context(maintenanceDomain(data).sni),null);
  service.submit({...apply,token:''});await service.idle();
  assert.doesNotMatch(JSON.stringify(service.status()),/example-token|BEGIN|PRIVATE KEY/);
  await service.close();
  const restart=open({validate:entry=>validateChain(entry,base.publicCertificate)});
  await restart.start();await restart.idle();
  assert.equal(restart.origin(),'https://'+domain,restart.status().message);
  assert.equal(restart.status().pendingCertificate,false);
  assert.ok(await context(maintenanceDomain(data).sni));
  assert.deepEqual(writes,['ip','txt','clear','ip']);
});

test('a blocked 443 self-connection retains the verified domain certificate across restart and withholds the link',async t=>{
  const {open,writes,data,base,other}=await fixture(t);
  const fingerprint=new X509Certificate(other.options.cert).fingerprint256;
  const service=open({verify:async()=>{throw Object.assign(Error(token),{code:'ECONNREFUSED'});}});
  service.submit(apply);await service.idle();
  assert.match(service.status().message,/公开证书已安装.*ECONNREFUSED/);
  assert.ok(service.status().expires);
  assert.equal(service.origin(),'');
  assert.ok(!JSON.stringify(service.status()).includes(token));
  async function probe(sni){
    const listener=https.createServer({...base.options,SNICallback:sni});
    await new Promise(done=>listener.listen(0,'127.0.0.1',done));
    try{
      const check=pin=>verifyListener({address:'127.0.0.1',domain,fingerprint:pin},listener.address().port,base.publicCertificate);
      await check(fingerprint);
      await assert.rejects(check('wrong'),{code:'CERT_FINGERPRINT_MISMATCH'});
    }finally{listener.close();}
  }
  await probe(service.sni);
  await probe(maintenanceDomain(data).sni);
  await service.close();
  const restart=open();
  await restart.start();await restart.idle();
  assert.equal(restart.origin(),'https://'+domain);
  assert.deepEqual(writes,['ip','txt','clear']);
});

test('a failed renewal preflight preserves the previous verified identity and never serves the candidate',async t=>{
  const {open,base,time,writes}=await fixture(t);
  let allow=true;
  const service=open({validate:entry=>validateChain(entry,allow?base.publicCertificate:undefined)});
  service.submit(apply);await service.idle();
  const current=()=>new Promise(resolve=>service.sni(domain,(_error,ctx)=>resolve(ctx)));
  const initial=await current();
  assert.ok(initial);
  allow=false;time(service.status().renewAt+1);
  for(let i=0;i<2;i++){
    service.submit({action:'check'});await service.idle();
    assert.equal(service.status().pendingCertificate,true);
    assert.equal(service.origin(),'https://'+domain);
    assert.equal(await current(),initial);
  }
  assert.deepEqual(writes,['ip','txt','clear','txt','clear']);
});

test('443 isolates the verified RSA chain from the local EC certificate covering the same name',async t=>{
  const {default:forge}=await import('node-forge');
  const {pki}=forge;
  let serial=0;
  function make(name,parent){
    const keys=pki.rsa.generateKeyPair(2048),cert=pki.createCertificate();
    cert.publicKey=keys.publicKey;
    cert.serialNumber='0'+(++serial);
    cert.validity.notBefore=new Date(Date.now()-60000);
    cert.validity.notAfter=new Date(Date.now()+86400000);
    cert.setSubject([{name:'commonName',value:name}]);
    cert.setIssuer(parent?parent.cert.subject.attributes:cert.subject.attributes);
    cert.setExtensions(name===domain?[{name:'subjectAltName',altNames:[{type:2,value:name}]},{name:'extKeyUsage',serverAuth:true}]:
      [{name:'basicConstraints',cA:true},{name:'keyUsage',keyCertSign:true}]);
    cert.sign(parent?.keys.privateKey||keys.privateKey,forge.md.sha256.create());
    return {keys,cert,pem:pki.certificateToPem(cert)};
  }
  const root=make('Test Root'),intermediate=make('Intermediate',root),unrelated=make('Intermediate',root),leaf=make(domain,intermediate);
  const key=pki.privateKeyToPem(leaf.keys.privateKey);
  const fingerprint=new X509Certificate(leaf.pem).fingerprint256;
  const entry=cert=>({domain,fingerprint,context:createSecureContext({key,cert})});
  await assert.rejects(validateChain(entry(leaf.pem),root.pem));
  const chain=completeChain(leaf.pem+root.pem+unrelated.pem,[intermediate.pem]);
  assert.equal(chain,(leaf.pem+intermediate.pem).replaceAll('\r',''));
  await assert.rejects(validateChain(entry(chain)));
  await validateChain(entry(chain),root.pem);
  const {open,other:local,data}=await fixture(t);
  let listener;
  const service=open({issue:async()=>({cert:chain,key}),validate:item=>validateChain(item,root.pem),
    verify:item=>verifyListener({...item,address:'127.0.0.1'},listener.address().port,root.pem)});
  listener=https.createServer({...local.options,SNICallback:service.sni},(req,res)=>res.end(req.socket.remoteAddress));
  isolateDomainTls(listener,service);
  await new Promise(done=>listener.listen(0,'127.0.0.1',done));
  t.after(()=>listener.close());
  service.submit(apply);await service.idle();
  assert.equal(service.origin(),'https://'+domain,service.status().message);
  const host='127.0.0.1',port=listener.address().port;
  const localFp=new X509Certificate(local.options.cert).fingerprint256;
  const request=(overrides={})=>new Promise((resolve,reject)=>{
    const req=https.get({host,port,servername:domain,agent:false,ca:[root.pem,local.publicCertificate],
      rejectUnauthorized:true,...overrides},res=>{
      const fp=res.socket.getPeerX509Certificate().fingerprint256;
      let body='';
      res.on('data',chunk=>body+=chunk);
      res.on('end',()=>resolve({fp,body}));
    });
    req.on('error',reject);
  });
  const rsa='rsa_pss_rsae_sha256:rsa_pkcs1_sha256',ec='ecdsa_secp256r1_sha256';
  for(const maxVersion of ['TLSv1.2','TLSv1.3']){
    for(const sigalgs of [undefined,ec+':'+rsa,rsa+':'+ec,rsa]){
      assert.deepEqual(await request({maxVersion,sigalgs}),{fp:fingerprint,body:host});
    }
    // Even a client trusting both CAs must never receive the EC fallback.
    await assert.rejects(request({maxVersion,sigalgs:ec}));
  }
  assert.equal((await request({servername:domain.toUpperCase()})).fp,fingerprint);
  for(const servername of ['', 'localhost'])assert.equal((await request({servername})).fp,localFp);
  // The separate admin process loads the current domain from disk. Its
  // loopback bootstrap must keep the original CA even with the same EC SAN.
  const admin=await openRemoteAdmin({tls:local.options,domain:maintenanceDomain(data),store:data,host,port:0});
  t.after(()=>admin.server.close());
  const adminPort=admin.server.address().port;
  const status={adapters:[{address}],runtime:{startedAt:42,duckdns:service.status()}};
  assert.equal(status.runtime.duckdns.fingerprint,fingerprint);
  const checkAdmin=createManagementHttpsCheck({verify:(entry,port)=>
    verifyListener({...entry,address:host},port,root.pem)});
  const checked=await checkAdmin(status,adminPort);
  assert.equal(checked.verified,true,checked.message);
  assert.equal(checked.url,'https://'+domain+':'+adminPort+'/');
  // An older maintenance process may serve only the local EC identity,
  // even when the workspace on its own port has the correct chain.
  const stale=https.createServer(local.options);
  stale.listen(0,host);await once(stale,'listening');
  t.after(()=>stale.close());
  const failed=await checkAdmin(status,stale.address().port);
  assert.equal(failed.verified,false);
  assert.equal(failed.url,undefined);
  assert.match(failed.message,/证书核验/);
  assert.equal((await request({port:adminPort,sigalgs:ec+':'+rsa})).fp,fingerprint);
  assert.equal((await request({port:adminPort,servername:''})).fp,localFp);
  await assert.rejects(request({port:adminPort,sigalgs:ec}));
  const wss=new WebSocketServer({server:listener});
  const ws=new WebSocket('wss://'+host+':'+port,{servername:domain,ca:root.pem});
  await once(ws,'open');ws.close();await once(ws,'close');wss.close();

  // Split one real ClientHello across two TLS records and multiple TCP writes.
  const bridge=net.createServer(client=>{
    const upstream=net.connect(port,host);
    upstream.pipe(client);
    client.on('error',()=>upstream.destroy());
    upstream.on('error',()=>client.destroy());
    let first=Buffer.alloc(0);
    client.on('data',function split(data){
      first=Buffer.concat([first,data]);
      if(first.length<5||first.length<5+first.readUInt16BE(3))return;
      client.off('data',split);
      const header=Buffer.from(first.subarray(0,5));
      const length=header.readUInt16BE(3);
      header.writeUInt16BE(2,3);
      upstream.write(header.subarray(0,3));
      setImmediate(()=>{
        upstream.write(header.subarray(3));
        upstream.write(first.subarray(5,7));
        first.writeUInt16BE(length-2,3);
        upstream.write(first.subarray(0,5));
        upstream.write(first.subarray(7));
        client.pipe(upstream);
      });
    });
  });
  bridge.listen(0,host);await once(bridge,'listening');
  t.after(()=>bridge.close());
  assert.equal((await request({port:bridge.address().port})).fp,fingerprint);
  service.submit({action:'disable'});await service.idle();
  assert.equal((await request()).fp,localFp);
});

test('cold start reserves DuckDNS before listen, including unavailable and untrusted certificates',async t=>{
  const {open,writes,base,other,time}=await fixture(t);
  const original=open();
  original.submit(apply);await original.idle();await original.close();
  const local=other.options; // Its local CA certificate also covers this exact name.
  const request=async(service,name=domain)=>{
    const listener=https.createServer({...local,SNICallback:service.sni},(req,res)=>res.end('ok'));
    isolateDomainTls(listener,service);
    listener.listen(0,'127.0.0.1');await once(listener,'listening');
    try{
      return await new Promise((resolve,reject)=>{
        const req=https.get({host:'127.0.0.1',port:listener.address().port,servername:name,
          agent:false,ca:base.publicCertificate,rejectUnauthorized:true},res=>{
          res.resume();res.once('end',resolve);
        });
        req.once('error',reject);
      });
    }finally{listener.close();}
  };
  let bound=0;
  const restart=open({ensurePort:async()=>{bound++;}});
  await restart.prepare();
  assert.equal(bound,0);
  assert.equal(restart.origin(),'');
  assert.equal(restart.activeDomain(),domain);
  await request(restart);
  await restart.start();await restart.idle();
  assert.equal(bound,1);
  assert.equal(restart.origin(),'https://'+domain);
  for(const overrides of [{addresses:()=>[]},{validate:validateChain}]){
    const refused=open(overrides);
    await refused.prepare();
    assert.equal(refused.activeDomain(),undefined);
    await assert.rejects(request(refused),/handshake|alert|reset|disconnected/i);
    await request(refused,'localhost');
  }
  time(restart.status().expires+1);
  assert.equal(restart.activeDomain(),undefined);
  await assert.rejects(request(restart),/handshake|alert|reset|disconnected/i);
  await request(restart,'localhost');
  assert.deepEqual(writes,['ip','txt','clear']);
});
