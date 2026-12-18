import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,X509Certificate} from 'node:crypto';
import {mkdir,mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp} from '../server/app.js';
import {connectCDP,stopWindowsTree} from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const testHost='workspace.luojian.test';
const wrongHost='other.luojian.test';

async function trustInProfile(profile,root,{DatabaseSync}) {
  const defaultDir=join(profile,'Default');
  await mkdir(defaultDir,{recursive:true});
  // Chromium stores browser-only roots in the profile's ServerCertificate SQLite
  // database, independent of platform trust. See components/server_certificate_database.
  const db=new DatabaseSync(join(defaultDir,'ServerCertificate'));
  try{
    db.exec(`
      CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
      INSERT INTO meta VALUES ('version',1), ('last_compatible_version',1);
      CREATE TABLE certificates(sha256hash_hex TEXT PRIMARY KEY, der_cert BLOB NOT NULL, trust_settings BLOB NOT NULL);
    `);
    const der=new X509Certificate(await readFile(root)).raw;
    const fingerprint=createHash('sha256').update(der).digest('hex');
    // CertificateMetadata { trust: CertificateTrust { trust_type: TRUSTED (=3) } }.
    const trust=Buffer.from([0x0a,0x02,0x08,0x03]);
    db.prepare('INSERT INTO certificates VALUES (?,?,?)').run(fingerprint,der,trust);
  }finally{db.close();}
}

async function waitForDebugger(profile,child) {
  let spawnError;
  child.once('error',error=>{spawnError=error;});
  for(let attempt=0;attempt<100;attempt++){
    if(spawnError)throw spawnError;
    if(child.exitCode!==null)throw new Error(`Chrome exited during startup (${child.exitCode})`);
    const ready=await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(error=>{
      if(!['ENOENT','EBUSY'].includes(error.code))throw error;
    });
    const [port,address]=ready?.trim().split(/\r?\n/)||[];
    if(port&&address)return connectCDP(`ws://127.0.0.1:${port}${address}`);
    await wait(100);
  }
  throw new Error('Chrome did not publish its debugger endpoint');
}

test('Chrome validates certificate authority and hostname while loading a trusted workspace over HTTPS and WSS',
  {skip:!executable,timeout:45000},async t=>{
    const sqlite=await import('node:sqlite').catch(error=>{
      if(error.code==='ERR_UNKNOWN_BUILTIN_MODULE')return null;
      throw error;
    });
    if(!sqlite){t.skip('Requires Node.js with node:sqlite for the temporary Chrome profile');return;}
    const scratch=await mkdtemp(join(await realpath(tmpdir()),'luojian-chrome-https-'));
    let service,untrusted,cdp,child,closed;
    try{
      const tls={names:testHost};
      service=await createApp({host:'127.0.0.1',dataDir:join(scratch,'trusted'),tls,publicUrl:`https://${testHost}`});
      untrusted=await createApp({host:'127.0.0.1',dataDir:join(scratch,'untrusted'),tls});
      const profile=join(scratch,'chrome');
      await trustInProfile(profile,service.caPath,sqlite);
      child=spawn(executable,[
        '--headless','--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--no-proxy-server',
        '--disable-background-networking','--disable-component-update','--disable-sync',
        `--user-data-dir=${profile}`,
        `--host-resolver-rules=EXCLUDE 127.0.0.1, MAP ${testHost} 127.0.0.1, MAP ${wrongHost} 127.0.0.1, MAP localhost 127.0.0.1, MAP * ~NOTFOUND`,
        ...(process.env.WENSHU_RENDER_NO_SANDBOX==='1'?['--no-sandbox']:[]),
        'about:blank',
      ],{windowsHide:true,stdio:'ignore'});
      closed=new Promise(resolve=>child.once('close',resolve));
      cdp=await waitForDebugger(profile,child);
      const {product}=await cdp.send('Browser.getVersion');
      const major=Number(/\/(\d+)\./.exec(product)?.[1]);
      if(major<134){t.skip('Requires Chrome 134 or later for the browser-only certificate store');return;}
      const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
      const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
      const send=(method,params)=>cdp.send(method,params,sessionId);
      const navigate=origin=>send('Page.navigate',{url:origin+'/'});
      assert.equal((await navigate(`https://${testHost}:${untrusted.port}`)).errorText,'net::ERR_CERT_AUTHORITY_INVALID');
      assert.equal((await navigate(`https://${wrongHost}:${service.port}`)).errorText,'net::ERR_CERT_COMMON_NAME_INVALID');

      const origin=`https://${testHost}:${service.port}`;
      await send('Network.enable',{});
      const insecureRequests=[];
      const stopWatching=cdp.on('Network.requestWillBeSent',(event,id)=>{
        if(id===sessionId&&/^(?:http|ws):/.test(event.request.url))insecureRequests.push(event.request.url);
      });
      const receiveDocument=url=>new Promise((resolve,reject)=>{
        const cancel=cdp.on('Network.responseReceived',(event,id)=>{
          if(id!==sessionId||event.type!=='Document'||event.response.url!==url+'/')return;
          clearTimeout(timeout);
          cancel();
          resolve(event.response);
        });
        const timeout=setTimeout(()=>{cancel();reject(new Error(`No workspace response from Chrome for ${url}`));},10000);
      });
      const [navigation,response]=await Promise.all([navigate(origin),receiveDocument(origin)]);
      assert.equal(navigation.errorText,undefined);
      assert.equal(response.status,200);
      assert.equal(response.securityState,'secure');
      assert.match(response.securityDetails.protocol,/^TLS/);
      const {result,exceptionDetails}=await send('Runtime.evaluate',{
        expression:`(async()=>{
          const workspace=await fetch('/api/workspace').then(response=>response.json());
          const synced=await new Promise((resolve,reject)=>{
            const socket=new WebSocket('wss://'+location.host+'/ws');
            const timeout=setTimeout(()=>{socket.close();reject(Error('WSS timed out'));},4000);
            socket.onerror=()=>{clearTimeout(timeout);reject(Error('WSS failed to open'));};
            socket.onopen=()=>{clearTimeout(timeout);socket.close();resolve(true);};
          });
          const context=await import('/workspace-context.js');
          const navigation=await import('/project-navigation.js');
          const loaded=await context.initializeWorkspace();
          const invite=navigation.projectShareURL({isShared:true,project:{id:'P_TEST'},workspace:loaded},{pageId:'intro'});
          return {origin:location.origin,secure:isSecureContext,workspace:workspace.workspaceId,synced,invite:invite.href};
        })()`,
        awaitPromise:true,returnByValue:true,
      });
      assert.equal(exceptionDetails,undefined,exceptionDetails?.exception?.description);
      assert.equal(result.value.origin,origin);
      assert.equal(result.value.secure,true);
      assert.match(result.value.workspace,/^ws_[0-9a-f]+$/);
      assert.equal(result.value.synced,true);
      assert.equal(result.value.invite,`https://${testHost}/?project=P_TEST&view=read#/page/intro`);
      // Simulate an old service that advertises a LAN IP even on a trusted
      // domain. Exercise the actual login controls without contacting WPS.
      const legacy=await send('Runtime.evaluate',{
        expression:`(async()=>{
          const {bindWpsIdentity,wpsIdentityFields}=await import('/wps-login.js');
          const {projectShareOrigin}=await import('/project-navigation.js');
          const ip='https://192.168.3.20:3210';
          const form=document.createElement('form');
          form.innerHTML=wpsIdentityFields();
          document.body.append(form);
          const workspace={publicUrl:ip,secureOrigin:ip};
          const binding=bindWpsIdentity(form,{session:{workspace},fetchImpl:async()=>
            Response.json({available:false,authenticated:false,secureLogin:true})});
          try{
            await binding.refresh();
            const button=form.querySelector('[data-wps-login]');
            button.click();
            return {disabled:button.disabled,note:form.querySelector('[data-wps-status]').textContent,
              share:projectShareOrigin({isShared:true,workspace}),origin:location.origin};
          }finally{binding.dispose();form.remove();}
        })()`,awaitPromise:true,returnByValue:true,
      });
      assert.equal(legacy.exceptionDetails,undefined,legacy.exceptionDetails?.exception?.description);
      assert.equal(legacy.result.value.disabled,true);
      assert.match(legacy.result.value.note,/回调.*域名/);
      assert.equal(legacy.result.value.origin,origin);
      assert.equal(legacy.result.value.share,origin);
      for(const host of ['127.0.0.1','localhost']){
        const localOrigin=`https://${host}:${service.port}`;
        const [localNavigation,localResponse]=await Promise.all([navigate(localOrigin),receiveDocument(localOrigin)]);
        assert.equal(localNavigation.errorText,undefined);
        assert.equal(localResponse.status,200);
        assert.equal(localResponse.securityState,'secure');
      }
      stopWatching();
      assert.deepEqual(insecureRequests,[]);
    }finally{
      try{
        if(cdp)await cdp.send('Browser.close').catch(()=>{});
        if(child?.pid&&child.exitCode===null){
          if(process.platform==='win32')await stopWindowsTree(child,closed);
          else child.kill();
        }
        await closed;
      }finally{
        cdp?.close();
        await Promise.all([service?.close(),untrusted?.close()]);
        await rm(scratch,{recursive:true,force:true,maxRetries:8,retryDelay:100});
      }
    }
  });
