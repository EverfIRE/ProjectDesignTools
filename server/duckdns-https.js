import {createServer} from 'node:tls';

// Read only the server_name extension (RFC 8446 §4.1.2, RFC 6066 §3).
// The TLS implementation still parses and authenticates the original bytes.
function serverName(hello){
  let offset=38; // handshake header, legacy_version, random
  const vector=width=>{
    const length=hello.readUIntBE(offset,width);
    offset+=width;
    const start=offset;
    offset+=length;
    if(offset>hello.length)throw Error();
    return hello.subarray(start,offset);
  };
  vector(1); // session ID
  vector(2); // cipher suites
  vector(1); // compression
  if(offset===hello.length)return '';
  const extensions=vector(2);
  if(offset!==hello.length)throw Error();
  for(let i=0;i<extensions.length;){
    const type=extensions.readUInt16BE(i),length=extensions.readUInt16BE(i+2);
    i+=4;
    if(i+length>extensions.length)throw Error();
    if(type===0){
      const names=extensions.subarray(i,i+length);
      if(names.readUInt16BE(0)!==length-2)throw Error();
      for(let j=2;j<length;){
        const kind=names[j],size=names.readUInt16BE(j+1);
        j+=3;
        if(j+size>length)throw Error();
        if(kind===0)return names.toString('latin1',j,j+size).toLowerCase();
        j+=size;
      }
    }
    i+=length;
  }
  return '';
}

// A ClientHello can span both TCP segments and TLS records. Bound work on
// incomplete handshakes and replay all records, including any trailing data.
function routeHello(socket,dispatch){
  const records=[],parts=[];
  let size=0,needed=0,length=0;
  const timer=setTimeout(()=>socket.destroy(),6000);
  timer.unref();
  const abort=()=>socket.destroy();
  function cleanup(){
    clearTimeout(timer);
    socket.off('readable',read);
    socket.off('error',abort);
    socket.off('close',cleanup);
  }
  function read(){
    let name;
    try{
      while(!needed||size<needed){
        if(!length){
          const header=socket.read(5);
          if(!header)return;
          length=header.readUInt16BE(3);
          if(header[0]!==22||!length||length>16384||parts.length>=64)throw Error();
          records.push(header);
        }
        const data=socket.read(length);
        if(!data)return;
        records.push(data);
        parts.push(data);
        size+=length;
        length=0;
        if(!needed&&size>=4){
          const first=parts.length===1?data:Buffer.concat(parts);
          needed=4+first.readUIntBE(1,3);
          if(first[0]!==1||needed>131072)throw Error();
        }
      }
      name=serverName(Buffer.concat(parts).subarray(0,needed));
    }catch{socket.destroy();return;}
    cleanup();
    socket.unshift(Buffer.concat(records));
    dispatch(name);
  }
  socket.once('error',abort);
  socket.once('close',cleanup);
  socket.on('readable',read);
}

// Never seed the domain handshake with the local ECDSA key: some
// Node/OpenSSL builds retain it when SNI supplies a different (RSA) key.
export function isolateDomainTls(server,duck){
  const [local]=server.listeners('connection');
  const publicTls=createServer({minVersion:'TLSv1.2',ALPNProtocols:['http/1.1'],SNICallback:duck.sni},
    socket=>server.emit('secureConnection',socket));
  server.off('connection',local);
  server.on('connection',socket=>{
    if(duck.needsIsolation?.()===false)return local.call(server,socket);
    routeHello(socket,name=>{
      if(name===duck.activeDomain?.()||duck.isCandidate?.(name))publicTls.emit('connection',socket);
      else local.call(server,socket);
    });
  });
}

export {isolateDomainTls as isolateDomain443};
