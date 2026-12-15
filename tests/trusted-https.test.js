import assert from 'node:assert/strict';
import {createHash,X509Certificate} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as tlsServer,get,request as httpsRequest} from 'node:https';
import {request as httpRequest} from 'node:http';
import {connect} from 'node:net';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import * as tls from '../server/local-tls.js';

test('a configured HTTPS host requires a subject alternative name even if the common name matches', t=>{
  const commonNameOnly = new X509Certificate(`-----BEGIN CERTIFICATE-----
MIIBYzCCAQmgAwIBAgIUQmg70uNyg2DssV9e4uwsqdsiSuowCgYIKoZIzj0EAwIw
IDEeMBwGA1UEAwwVd29ya3NwYWNlLmV4YW1wbGUub3JnMB4XDTI2MTIwNjE2MTAz
M1oXDTM2MTIwMzE2MTAzM1owIDEeMBwGA1UEAwwVd29ya3NwYWNlLmV4YW1wbGUu
b3JnMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEaM7jZOhSowjtIWDnTkpGmmI0
XJfkMrUzk598FH0+WwLoZKvjpVo7aiC5Ej084SExUxZo9XM4ob6WTlM0hJH5A6Mh
MB8wHQYDVR0OBBYEFISoiH9D3K+F3qX69Lc2ExSNRjG8MAoGCCqGSM49BAMCA0gA
MEUCIE7YESyGWcs7ALgVAE/J7/5FCFrnPurEnGPNxDYnSXZVAiEAgnlBNwpHrC29
5tw88E6nZp09DYQhy7B4pJyvnPTgq1Y=
-----END CERTIFICATE-----`);
  t.mock.method(Date, 'now', () => Date.UTC(2027, 0, 1));
  assert.equal(commonNameOnly.subjectAltName, undefined);
  assert.equal(commonNameOnly.checkHost('workspace.example.org'), 'workspace.example.org');
  assert.throws(() => tls.publicHttpsOrigin('https://workspace.example.org', commonNameOnly.raw), /证书.*SAN/);
});

test('configured HTTPS URL matches the real certificate and trusts only its intended authority',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'luojian-https-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const app=await createApp({dataDir:directory,host:'127.0.0.1',tls:{names:'workspace.example.org'},publicUrl:'https://workspace.example.org'});
  t.after(()=>app.close());
  assert.equal(typeof tls.publicHttpsOrigin,'function');
  const ca=await readFile(app.caPath);
  const origin=tls.publicHttpsOrigin('https://workspace.example.org:'+app.port,app.tlsCertificate);
  assert.throws(()=>tls.publicHttpsOrigin('https://wrong.example.org',app.tlsCertificate),/证书/);
  assert.throws(()=>tls.publicHttpsOrigin('https://workspace.example.org/path',app.tlsCertificate),/地址/);
  assert.equal(app.caFingerprint,createHash('sha256').update(new X509Certificate(ca).raw).digest('hex'));
  function connect(options){
    return new Promise((resolve,reject)=>{
      const request=get(origin+'/api/workspace',{lookup:(_host,lookupOptions,done)=>done(null,lookupOptions.all?[{address:'127.0.0.1',family:4}]:'127.0.0.1',4),...options},response=>{
        response.resume();resolve(response.statusCode);
      });
      request.on('error',reject);
    });
  }
  await assert.rejects(connect(),/certificate/i);
  assert.equal(await connect({ca}),200);
  const snapshot=await new Promise((resolve,reject)=>{
    const request=get('https://127.0.0.1:'+app.port+'/api/v1/workspace',{ca},async response=>{
      try{const chunks=[];for await(const chunk of response)chunks.push(chunk);resolve(JSON.parse(Buffer.concat(chunks)));}catch(error){reject(error);}
    });
    request.on('error',reject);
  });
  assert.equal(snapshot.publicUrl,'https://workspace.example.org');
});

test('TLS termination keeps workspace links, shared sessions and collaboration on one HTTPS origin',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'luojian-proxy-'));
  let backend,proxy,socket,proxyAddress;
  const relay=(incoming,outgoing)=>{
    const upstream=httpRequest({host:'127.0.0.1',port:backend.port,path:incoming.url,method:incoming.method,
      headers:{...incoming.headers,'x-forwarded-proto':'https'}},response=>{
      outgoing.writeHead(response.statusCode,response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error',()=>outgoing.writeHead(502).end());
    incoming.pipe(upstream);
  };
  try{
    const identity=await tls.loadServerTls(directory,'127.0.0.1',{});
    const ca=await readFile(identity.caPath);
    proxy=tlsServer(identity.options,relay);
    await new Promise((resolve,reject)=>proxy.listen(0,'127.0.0.1',resolve).once('error',reject));
    proxyAddress='https://127.0.0.1:'+proxy.address().port;
    backend=await createApp({dataDir:join(directory,'workspace'),publicUrl:proxyAddress});
    proxy.on('upgrade',(req,peer,head)=>{
      const upstream=connect(backend.port,'127.0.0.1');
      upstream.once('connect',()=>{
        const fields=Object.entries({...req.headers,'x-forwarded-proto':'https'}).map(([key,value])=>key+': '+value);
        upstream.write(req.method+' '+req.url+' HTTP/1.1\r\n'+fields.join('\r\n')+'\r\n\r\n');
        upstream.write(head);
        peer.pipe(upstream);upstream.pipe(peer);
      });
      upstream.on('error',()=>peer.destroy());
      peer.on('error',()=>upstream.destroy());
      peer.on('close',()=>upstream.destroy());
    });
    const request=(path,body)=>new Promise((resolve,reject)=>{
      const data=body&&JSON.stringify(body);
      const req=httpsRequest(proxyAddress+path,{ca,method:data?'POST':'GET',headers:{Origin:proxyAddress,...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{})}},
        async response=>{
          const chunks=[];try{for await(const chunk of response)chunks.push(chunk);resolve({status:response.statusCode,headers:response.headers,body:JSON.parse(Buffer.concat(chunks))});}catch(error){reject(error);}
        });
      req.on('error',reject);
      req.end(data);
    });
    const workspace=await request('/api/v1/workspace');
    assert.equal(workspace.status,200);
    assert.equal(workspace.body.publicUrl,proxyAddress);
    const shared=await request('/api/v1/projects',{name:'HTTPS collaboration',nickname:'QA',password:'temporary-test-password'});
    assert.equal(shared.status,201);
    assert.ok(shared.headers['set-cookie']?.some(value=>value.includes('Secure')));
    const wrong=await fetch('http://127.0.0.1:'+backend.port+'/api/v1/workspace',{headers:{Origin:proxyAddress}});
    assert.equal(wrong.status,403);
    socket=new WebSocket(proxyAddress.replace('https:','wss:')+'/ws',{ca,origin:proxyAddress,handshakeTimeout:3000});
    await once(socket,'open');
    const initial=once(socket,'message');
    const {project,token,clientId}=shared.body;
    socket.send(JSON.stringify({type:'hello',projectId:project.id,token,clientId}));
    const [packet]=await initial;
    assert.equal(JSON.parse(packet).type,'snapshot');
    const closed=once(socket,'close');socket.close();await closed;
  }finally{
    socket?.terminate();
    proxy?.closeAllConnections();
    if(proxy?.listening)await new Promise(resolve=>proxy.close(resolve));
    await backend?.close();
    await rm(directory,{force:true,recursive:true});
  }
});
