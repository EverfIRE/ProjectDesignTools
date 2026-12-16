import assert from 'node:assert/strict';
import test from 'node:test';
import https from 'node:https';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
test('HTTPS MCP consent grants only after confirmation, via password and existing HttpOnly login', {skip:!executable,timeout:45000},async t=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-mcp-approval-'));
  let browser,app,cdp;
  t.after(async()=>{
    cdp?.close();
    try { await browser?.dispose(); }
    finally { try { await app?.close(); } finally { await rm(dataDir,{recursive:true,force:true}); } }
  });
  app=await createApp({dataDir,host:'127.0.0.1',port:0,tls:{},wpsEnv:{},automationTickMs:0});
  const origin='https://127.0.0.1:'+app.port,ca=await readFile(app.caPath);
  // Simulate only the local MCP transport. The page, browser cookies and project APIs are real.
  const post=(route,body)=>new Promise((resolve,reject)=>{
    const req=https.request(origin+route,{ca,agent:false,method:'POST',headers:{'Content-Type':'application/json'}},async res=>{
      try {
        const result=JSON.parse(Buffer.concat(await res.toArray()));
        assert.ok(res.statusCode<300,result.code);
        resolve(result);
      } catch(error){ reject(error); }
    });
    req.on('error',reject).end(JSON.stringify(body));
  });
  const password=randomBytes(18).toString('base64url');
  const {project}=await post('/api/projects',{name:'核对授权工程',nickname:'创建者',password,discoverable:true});
  const projectId=project.id,base='/api/projects/'+projectId,consent=base+'/assets/mcp-login';
  async function request(role){
    const verifier=randomBytes(32).toString('base64url');
    const challenge=createHash('sha256').update(verifier).digest('base64url');
    const {requestId}=await post('/api/mcp-login/start',{projectId,role,challenge});
    return {requestId,verifier,poll:()=>post('/api/mcp-login/poll',{requestId,verifier})};
  }

  browser=await launchChromium({executable,tlsPin:app.tlsPin,selfHost:'127.0.0.1'});
  cdp=await connectCDP(browser.webSocketUrl);
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
    return result.result.value;
  };
  async function until(expression){
    for(let i=0;i<120;i++){
      if(await evaluate(expression))return;
      await delay(45);
    }
    assert.fail('Timed out on browser condition '+expression);
  }
  const headers=[],decisions=[],urls=[],violations=[];
  cdp.on('Network.responseReceived',({response},id)=>{
    if(id===sessionId&&response.url===origin+'/mcp-login.html'){
      headers.push(Object.fromEntries(Object.entries(response.headers).map(([k,v])=>[k.toLowerCase(),v])));
    }
  });
  cdp.on('Network.requestWillBeSent',({request},id)=>{
    if(id!==sessionId)return;
    urls.push(request.url);
    if(request.url!==origin+consent)return;
    const data=JSON.parse(request.postData||'{}');
    decisions.push({decision:data.decision,keys:Object.keys(data).sort(),hasAuth:Object.keys(request.headers).some(key=>/^authorization$/i.test(key))});
  });
  cdp.on('Log.entryAdded',({entry},id)=>{
    if(id===sessionId&&entry.source==='security'&&/content security policy/i.test(entry.text))violations.push(entry.level);
  });
  await send('Page.enable');
  await send('Network.enable');
  await send('Log.enable');
  const page=origin+'/mcp-login.html';
  const open=async tx=>{
    await send('Page.navigate',{url:page+'#'+tx.requestId});
    await until('document.querySelector("#approve")?.disabled===false');
    assert.equal(await evaluate('location.href'),page);
    assert.equal(await evaluate('window.isSecureContext'),true);
    assert.equal(await evaluate('document.querySelector("#project-name").textContent'),project.name);
    assert.match(await evaluate('document.body.innerText'),/logout_project/);
    assert.deepEqual(await tx.poll(),{state:'pending'});
  };
  const confirm=()=>evaluate('document.querySelector("#approve").click()');
  const finish=async(tx,expectedName,expectedRole)=>{
    await confirm();
    await until('document.querySelector("#status").textContent.includes("已授权")');
    const result=await tx.poll();
    assert.equal(result.state,'approved');
    assert.equal(result.role,expectedRole);
    assert.equal(result.nickname,expectedName);
    assert.equal(result.project.id,projectId);
    assert.ok(result.token&&result.grant&&result.grant!==result.token);
    assert.ok(!JSON.stringify(result).includes(password));
    assert.equal(await evaluate('document.querySelector("#password").value'), '');
    const publicState=await evaluate('JSON.stringify([localStorage,sessionStorage,document.cookie,document.body.outerHTML,location.href,history.state])');
    for(const value of [password,tx.requestId,tx.verifier,result.grant,result.token]){
      assert.ok(!publicState.includes(value),'credential or pending request retained by the browser page');
    }
    assert.ok(!urls.some(url=>[password,tx.verifier,result.grant,result.token].some(value=>url.includes(value))));
  };

  const first=await request('editor');
  await open(first);
  assert.equal(await evaluate('document.querySelector("#password").type'),'password');
  await evaluate('document.querySelector("#nickname").value="填表人";document.querySelector("#password").value="incorrect"');
  await confirm();
  await until('document.querySelector("#status").classList.contains("error")');
  assert.equal(await evaluate('document.querySelector("#password").value'),'');
  assert.deepEqual(await first.poll(),{state:'pending'});
  await evaluate('document.querySelector("#password").value='+JSON.stringify(password));
  await finish(first,'填表人','editor');

  // Join through an ordinary browser request. No token or cookie is copied to the consent form.
  await send('Page.navigate',{url:origin+'/api/health'});
  await until('location.pathname==="/api/health"');
  const join=await evaluate(`fetch('${base}/join',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({nickname:'本机登录者',password:${JSON.stringify(password)},role:'editor'})}).then(r=>r.status)`);
  assert.equal(join,200);
  const cookies=await send('Network.getCookies',{urls:[origin+consent]});
  assert.ok(cookies.cookies.some(c=>c.name==='lw_media_'+projectId&&c.httpOnly&&c.secure&&c.path===base+'/assets'));
  const second=await request('reader');
  await open(second);
  assert.equal(await evaluate('document.querySelector("#credentials").hidden'),true);
  assert.match(await evaluate('document.querySelector("#account").textContent'),/本机登录者/);
  assert.match(await evaluate('document.querySelector("#scope").textContent'),/可阅读$/);
  await finish(second,'本机登录者','reader');

  assert.deepEqual(decisions.map(item=>item.decision),['check','approve','approve','check','approve']);
  assert.ok(decisions.every(item=>!item.hasAuth));
  assert.deepEqual(decisions.at(-1).keys,['decision','identityKey','requestId']);
  assert.deepEqual(violations,[]);
  assert.equal(headers.length,2);
  for(const h of headers){
    assert.equal(h['x-frame-options'],'DENY');
    assert.equal(h['referrer-policy'],'no-referrer');
    for(const directive of ["default-src 'self'","frame-ancestors 'none'","base-uri 'none'","form-action 'none'","object-src 'none'"]){
      assert.ok(h['content-security-policy']?.includes(directive),directive);
    }
    assert.equal(h['cache-control'],'no-store');
  }
});
