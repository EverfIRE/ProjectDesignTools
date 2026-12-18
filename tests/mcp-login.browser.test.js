import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {THEME_PRESETS,THEME_STORAGE_KEY,serializeTheme} from '../public/core/theme.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
test('MCP consent requires explicit confirmation after login, refresh and identity changes',{skip:!executable,timeout:45000},async t=>{
  const requestId='x'.repeat(43),workspaceId='ws_'+'a'.repeat(64);
  const project={projectId:'P_DEMO',projectName:'测试工程',role:'auto',accessMode:'protected',expiresAt:Date.now()+300000};
  const signedIn={signedIn:true,nickname:'王明',identityKey:'identity-1',role:'editor'};
  let account=signedIn,changed=false;
  const calls=[],urls=[];
  const server=createServer(async(req,res)=>{
    urls.push(req.url);
    const json=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
    if(req.url==='/api/v1/workspace')return json({workspaceId,projects:[]});
    if(req.url==='/api/mcp-login/info/'+requestId)return json(project);
    if(req.url==='/api/projects/P_DEMO/assets/mcp-login'&&req.method==='POST'){
      let content='';
      for await(const chunk of req)content+=chunk;
      const body=JSON.parse(content);
      calls.push(body);
      if(body.decision==='check')return json(account);
      if(changed&&body.decision==='approve')return json({message:'身份已变化'},409);
      return json({approved:body.decision==='approve',nickname:body.nickname||account.nickname,role:project.role==='auto'?(body.role||account.role):project.role});
    }
    if(req.url.startsWith('/api/auth/wps/start?')){
      account=signedIn;
      res.writeHead(200,{'Content-Type':'text/html'});
      res.end('<script>opener.postMessage({type:"wenshu-wps-auth-complete",ok:true},location.origin)</script>');
      return;
    }
    if(req.url==='/api/auth/wps/status')return json({available:true,authenticated:true,identity:{appId:'test',companyId:'org',userId:'id',name:'王明'}});
    const match=/^\/((?:core\/)?[a-z-]+)\.(html|css|js)(?:\?.*)?$/.exec(req.url);
    if(match){
      const data=await readFile(new URL('../public/'+match[1]+'.'+match[2],import.meta.url)).catch(()=>null);
      if(data){
        res.writeHead(200,{'Content-Type':({html:'text/html',css:'text/css',js:'text/javascript'})[match[2]]+'; charset=utf-8'});
        res.end(data);
        return;
      }
    }
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const child=await launchChromium({executable});
  t.after(()=>child.dispose());
  const cdp=await connectCDP(child.webSocketUrl,{timeoutMs:30000});
  t.after(()=>cdp.close());
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait=condition=>evaluate(`new Promise((resolve,reject)=>{
    const start=Date.now(), el=id=>document.getElementById(id);
    function poll(){
      if(${condition})return resolve(true);
      if(Date.now()-start>5500)return reject(Error(document.body.innerText));
      setTimeout(poll,25);
    }
    poll();
  })`);
  const click=id=>evaluate(`document.getElementById('${id}').click()`);
  const url='http://127.0.0.1:'+server.address().port+'/mcp-login.html';
  let n=0;
  const open=async(id=requestId)=>{
    await send('Page.navigate',{url:url+'?n='+ ++n+(id?'#'+id:'')});
    await wait('el("status") && !location.hash && !location.search');
  };
  await send('Page.enable');
  await open('invalid');
  await wait('el("status").textContent.includes("重新发起")');
  assert.equal(calls.length,0);
  await open();
  await wait('!el("approve").disabled && el("account").textContent.includes("王明")');
  assert.deepEqual(calls,[{requestId,decision:'check'}]);
  assert.equal(await evaluate('location.href'),url);
  assert.doesNotMatch(await evaluate('JSON.stringify(sessionStorage)'),/identity-1|王明/);
  await open('');
  await wait('!el("approve").disabled');
  assert.deepEqual(calls.map(c=>c.decision),['check','check']);
  changed=true;
  await click('approve');
  await wait('el("status").textContent.includes("重新核对")');
  assert.deepEqual(calls.at(-1),{requestId,decision:'approve',identityKey:'identity-1'});
  assert.equal(await evaluate('document.getElementById("approve").disabled'),true);
  changed=false;
  await click('deny');
  await wait('el("status").textContent.includes("已取消")');
  assert.deepEqual(calls.at(-1),{requestId,decision:'deny'});
  assert.equal(await evaluate('sessionStorage.length'),0);

  const dark=serializeTheme(THEME_PRESETS.find(p=>p.id==='slate-dark').theme);
  await evaluate(`localStorage.setItem('${THEME_STORAGE_KEY}',${JSON.stringify(dark)});
    localStorage.setItem('linkweave:workspace:${workspaceId}:linkweave:wiki-nickname',JSON.stringify('李华'))`);
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:650,deviceScaleFactor:1,mobile:false});
  account={signedIn:false};
  await open();
  await wait('el("nickname").value==="李华"');
  assert.equal(await evaluate('document.documentElement.dataset.colorScheme'),'dark');
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
  await evaluate('const choice=document.getElementById("role");choice.value="editor";choice.dispatchEvent(new Event("change"));document.getElementById("password").value="mock-password"');
  await click('approve');
  await wait('el("status").textContent.includes("已授权")');
  assert.deepEqual(calls.at(-1),{requestId,decision:'approve',role:'editor',nickname:'李华',password:'mock-password'});
  assert.doesNotMatch(await evaluate('JSON.stringify([sessionStorage,localStorage,document.body.innerHTML])'),/mock-password/);
  assert.equal(urls.some(u=>u.includes('mock-password')),false);

  project.role='reader';
  project.accessMode='public-read';
  project.projectName='';
  await open();
  await wait('el("nickname").value==="李华"');
  assert.match(await evaluate('document.body.innerText'),/P_DEMO/);
  assert.equal(await evaluate('document.getElementById("role-row").hidden && document.getElementById("password").disabled'),true);
  await click('deny');
  await wait('el("status").textContent.includes("已取消")');

  project.accessMode='wps';
  project.loginOrigin='https://intranet.example:3210';
  const count=calls.length;
  project.loginError='WPS 回调与域名不一致，请检查配置。';
  await open();
  await wait('el("status").textContent.includes("回调与域名")');
  assert.equal(await evaluate('document.getElementById("login-origin").hasAttribute("href")'),false);
  assert.equal(await evaluate('document.getElementById("approve").hidden'),true);
  assert.equal(calls.length,count);
  delete project.loginError;
  await open();
  await wait('!el("change-site").hidden');
  assert.equal(await evaluate('document.getElementById("login-origin").href'),project.loginOrigin+'/mcp-login.html#'+requestId);
  assert.equal(calls.length,count);
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
  delete project.loginOrigin;
  await open();
  await wait('!el("wps-row").hidden && !el("wps-login").disabled');
  await click('wps-login');
  await wait('!el("approve").disabled && !el("account").hidden');
  assert.deepEqual(calls.slice(count).map(c=>c.decision),['check','check']);
  assert.match(await evaluate('document.getElementById("scope").textContent'),/可阅读$/);
  await click('approve');
  await wait('el("status").textContent.includes("已授权")');
  assert.deepEqual(calls.at(-1),{requestId,decision:'approve',identityKey:'identity-1'});
  project.expiresAt=Date.now()-1;
  await open();
  await wait('el("status").textContent.includes("已过期")');
  assert.equal(await evaluate('sessionStorage.length'),0);
});
