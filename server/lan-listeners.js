import http from 'node:http';
import https from 'node:https';
import {BlockList} from 'node:net';
import {networkInterfaces} from 'node:os';
import {isLanIPv4} from './lan-domain.js';

export function listenOn(server,host,port){
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen({port,host,backlog:2048},()=>{server.off('error',reject);resolve();});
  });
}

// Only redirect safe requests for the configured name. Never use a request
// header as the destination, or serve workspace content on cleartext HTTP.
export function redirectToLan(origin,verifiedOrigin,unknownHostStatus=400,isReserved) {
  const host=origin&&new URL(origin).hostname;
  return (req,res)=>{
    const name=req.headers.host?.toLowerCase();
    const domain=verifiedOrigin?.();
    const matches=hostname=>hostname&&(name===hostname||name===hostname+':80');
    // DuckDNS may reserve or release an existing LAN alias without a restart.
    const target=domain&&matches(new URL(domain).hostname)?domain:matches(host)&&!isReserved?.(host)?origin:null;
    const valid=target&&['GET','HEAD'].includes(req.method)&&
      /^\/(?![\\/])/.test(req.url)&&!/[\\\x00-\x20\x7f-\xff]/.test(req.url);
    const headers={'Cache-Control':'no-store',Connection:'close','Content-Length':0};
    if(valid)headers.Location=target+req.url;
    res.writeHead(valid?307:target?400:unknownHostStatus,headers);res.end();
  };
}

// The original listener keeps the configured service port. Additional sockets
// share one app, one TLS identity, one room registry and one storage lock.
export async function startLanAliases({server,host,origin,tlsOptions,attach,bind=listenOn,ipEntry=false,verifiedOrigin,isReserved}){
  const port=server.address().port;
  const servers=[],report={https:port===443,redirect:false};
  if(!report.https){
    const alias=https.createServer(tlsOptions);
    attach(alias);
    try{await bind(alias,host,443);servers.push(alias);report.https=true;}
    catch(error){report.httpsError=error.code||'LISTEN_FAILED';}
  }
  const publicUrl=report.https?'https://'+new URL(origin).hostname:origin;
  if(report.https&&port!==80&&!ipEntry){
    const redirect=http.createServer({headersTimeout:8000,requestTimeout:10000},redirectToLan(publicUrl,verifiedOrigin,400,isReserved));
    try{await bind(redirect,host,80);servers.push(redirect);report.redirect=true;}
    catch(error){report.redirectError=error.code||'LISTEN_FAILED';}
  }
  return {publicUrl,servers,report};
}

// Only the chosen private interface and its own IPv4 subnet participate.
// Exact Host checks apply equally to HTTP and websocket upgrades.
export function lanHttpPolicy(address,interfaces=networkInterfaces()){
  const adapter=Object.values(interfaces).flat().find(o=>o?.address===address&&(o.family==='IPv4'||o.family===4)&&!o.internal);
  const prefix=Number(adapter?.cidr?.split('/')[1]);
  if(!isLanIPv4(address)||!Number.isInteger(prefix)||prefix<1||prefix>32)throw Error('ADAPTER_MISSING');
  const subnet=new BlockList();
  subnet.addSubnet(address,prefix,'ipv4');
  return ({socket,headers})=>{
    const peer=socket.remoteAddress;
    return socket.localAddress===address&&isLanIPv4(peer)&&subnet.check(peer,'ipv4')&&
      (headers.host===address+':'+socket.localPort||(socket.localPort===80&&headers.host===address))&&
      !Object.keys(headers).some(key=>key==='forwarded'||key.startsWith('x-forwarded-'));
  };
}

export async function startLanHttp({host,address,port=80,attach,bind=listenOn}){
  if(host!=='0.0.0.0'&&host!==address)return {report:{error:'HOST_RESTRICTED'}};
  let allowed;
  try{allowed=lanHttpPolicy(address);}
  catch{return {report:{error:'ADAPTER_MISSING'}};}
  let error;
  for(const candidate of port===80?[80,3212]:[port]){
    const endpoint=http.createServer();
    attach(endpoint,allowed);
    try{
      await bind(endpoint,address,candidate);
      const url=new URL('http://'+address+':'+endpoint.address().port).origin;
      return {endpoint,report:{url,...(error?{standardError:error}:{})}};
    }catch(e){
      error=e.code||'LISTEN_FAILED';
      if(!['EACCES','EADDRINUSE'].includes(error))break;
    }
  }
  return {report:{error}};
}
