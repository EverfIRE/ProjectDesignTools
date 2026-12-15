import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createAdmin} from '../scripts/server-admin.mjs';
import {launchChromium,connectCDP} from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
test('management console authenticates, keeps edits during refresh and confirms directory changes',{skip:!executable,timeout:48000},async t=>{
  const key='a'.repeat(64),dataDir='D:\\Luojian\\Data';
  let settings={host:'0.0.0.0',port:3210,enabled:true,domain:'sdc.project.docment',maxClients:1024,projectClients:256,lanHash:'',serviceHash:key,dataDir};
  const calls=[];
  const startedAt=Date.now()-13716000;
  const server=await createAdmin({port:0,key,status:async()=>({state:'running',settings,dataDir:settings.dataDir,
      adapters:[{address:'192.168.10.14',label:'以太网'}],
      runtime:{version:'1.24.2',publicUrl:'https://sdc.project.docment',lanPorts:{https:true,redirect:false},clients:38,projects:15,listed:7,uploads:3,connections:51,queued:1,maxClients:1024,rss:117440512,pid:1234,startedAt,
        lanHttp:settings.httpAddress?{url:'http://192.168.10.14'}:undefined,
        at:Date.now(),inbound:Date.now()-startedAt,outbound:(Date.now()-startedAt)*3},
      logs:['2026-12-14T13:35:17 Server listening, child PID 1234','2026-12-14T13:35:16 局域网地址 https://sdc.project.docment','2026-12-14T13:35:16 服务器已启动']}),
    diagnose:async()=>({domain:'sdc.project.docment',url:'https://sdc.project.docment',matches:true,addresses:['192.168.10.14'],dnsAddresses:[],fingerprint:'2b9e'.repeat(16),
      options:[{label:'以太网',address:'192.168.10.14',url:'https://192.168.10.14'},{label:'虚拟网卡',address:'172.24.10.1',url:'https://172.24.10.1'}]}),
    apply:async(action,s)=>{calls.push(action);settings=s;}});
  t.after(()=>server.close());
  const child=await launchChromium({executable}),cdp=await connectCDP(child.webSocketUrl,{timeoutMs:30000});
  t.after(async()=>{cdp.close();await child.dispose();});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>11000)return reject(new Error('Timed out: '+document.body.innerText.slice(-240)));setTimeout(poll,35);}poll();})`);
  const screenshot=async name=>{if(process.env.LUOJIAN_ADMIN_SCREENSHOTS)await writeFile(process.env.LUOJIAN_ADMIN_SCREENSHOTS+'/'+name+'.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));};
  await send('Page.enable');await send('Runtime.enable');
  const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  const systemTheme=value=>send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]});
  const chooseTheme=value=>evaluate(`{const menu=document.querySelector('#theme');menu.value='${value}';menu.dispatchEvent(new Event('change'));}`);
  await systemTheme('light');
  await viewport(1320,950);
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/#'+key});
  await wait("document.querySelector('#clients')?.textContent==='38'&&location.hash===''");
  assert.equal(await evaluate("document.querySelector('#url').textContent"),'https://sdc.project.docment');
  await screenshot('admin');
  const palette=()=>evaluate(`[byId('theme').value,localStorage.getItem('admin-theme'),
    getComputedStyle(document.documentElement).colorScheme,getComputedStyle(document.querySelector('.card')).backgroundColor,
    getComputedStyle(document.querySelector('.legend span'),'::before').backgroundColor,
    ...chart.getContext('2d').getImageData(90,103,1,1).data.slice(0,3)]`);
  const light=['light','rgb(255, 255, 255)','rgb(18, 132, 101)',227,236,232];
  const dark=['dark','rgb(32, 43, 46)','rgb(88, 216, 176)',66,83,86];
  assert.deepEqual(await palette(),['system',null,...light]);
  await systemTheme('dark');
  await wait("document.documentElement.dataset.theme==='dark'");
  assert.deepEqual(await palette(),['system',null,...dark]);
  await screenshot('admin-dark');
  await chooseTheme('light');
  assert.deepEqual(await palette(),['light','light',...light]);
  await systemTheme('light');
  await chooseTheme('dark');
  await send('Page.reload');
  await wait("document.querySelector('#clients')?.textContent==='38'&&byId('theme').value==='dark'");
  assert.deepEqual(await palette(),['dark','dark',...dark]);
  await chooseTheme('system');
  assert.deepEqual(await palette(),['system',null,...light]);
  // Exercise the same status refresh with no LAN domain, actual HTTPS ports,
  // two adapters, then a loopback-only or unavailable service.
  const addresses=await evaluate(`(()=>{
    const saved=snapshot;
    const result=[];
    function check(host,port,adapters=saved.adapters){
      render({...saved,adapters,settings:{...saved.settings,enabled:false,host},runtime:{...saved.runtime,publicUrl:null,listenPort:port,lanPorts:null}});
      result.push([byId('url').textContent,byId('copy').disabled]);
    }
    check('0.0.0.0',443);
    check('0.0.0.0',3210,[...saved.adapters,{address:'10.0.0.5',label:'Wi-Fi'}]);
    byId('address-choice').selectedIndex=1;byId('address-choice').onchange();
    render(snapshot);result.push([byId('url').textContent,byId('copy').disabled]);
    check('127.0.0.1',443);
    check('0.0.0.0',443,[]);
    render({...saved,runtime:null,state:'stopped'});
    result.push([byId('url').textContent,byId('copy').disabled]);
    render(saved);
    return result;
  })()`);
  assert.deepEqual(addresses,[['https://192.168.10.14',false],['https://192.168.10.14:3210',false],
    ['https://10.0.0.5:3210',false],['仅允许本机访问',true],['未找到可用的局域网网卡',true],['服务运行状态未确认',true]]);
  await evaluate("document.querySelector('[data-control=Stop]').click()");
  await wait("document.querySelector('dialog[open]')");
  await evaluate("document.querySelector('button[value=cancel]').click()");
  await wait("!document.querySelector('dialog[open]')");
  await evaluate("document.querySelector('[data-tab=lan]').click()");
  await wait("!document.querySelector('#lan-endpoints').hidden");
  assert.equal(await evaluate("document.querySelector('#lan-download').disabled"),true);
  await evaluate("{const select=document.querySelector('#lan-address');select.value='192.168.10.14';select.dispatchEvent(new Event('change'))}");
  assert.equal(await evaluate("document.querySelector('#lan-direct').href"),'https://192.168.10.14/');
  assert.equal(await evaluate("document.querySelector('#lan-mcp-url').textContent"),'https://192.168.10.14/#sha256='+'2b9e'.repeat(16));
  await evaluate("{const select=document.querySelector('#lan-address');select.value='172.24.10.1';select.dispatchEvent(new Event('change'))}");
  assert.equal(await evaluate("document.querySelector('#lan-mcp-url').textContent"),'https://172.24.10.1/#sha256='+'2b9e'.repeat(16));
  await evaluate("{const select=document.querySelector('#lan-address');select.value='192.168.10.14';select.dispatchEvent(new Event('change'))}");
  assert.match(await evaluate("document.querySelector('#lan-result').textContent"),/DNS/);
  assert.equal(await evaluate("document.querySelector('#lan-result').classList.contains('warn')"),true);
  assert.equal(await evaluate("document.querySelector('#visit').href"),'https://sdc.project.docment/');
  assert.equal(await evaluate("document.querySelector('#lan-download').disabled"),false);
  await screenshot('lan');
  await evaluate("document.querySelector('[data-tab=settings]').click()");
  assert.equal(await evaluate("document.querySelector('[name=standardPorts]').checked"),true);
  await screenshot('settings');
  assert.deepEqual(calls,[]);
  const destination='E:\\络简工程\\新目录';
  await evaluate(`{const f=document.querySelector('[name=dataDir]');f.value=${JSON.stringify(destination)};f.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#refresh').click()}`);
  await wait("!document.querySelector('#refresh').disabled");
  assert.equal(await evaluate("document.querySelector('[name=dataDir]').value"),destination);
  await evaluate("document.querySelector('#apply').click()");
  await wait("document.querySelector('dialog[open]')?.innerText.includes('新目录')");
  await evaluate("document.querySelector('#continue').click()");
  await wait("document.querySelector('#storage-path').textContent.includes('新目录')");
  assert.deepEqual(calls,['configure']);assert.equal(settings.dataDir,destination);assert.equal(settings.standardPorts,true);
  await evaluate("{const ip=document.querySelector('[name=httpAddress]');ip.value='192.168.10.14';ip.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#apply').click()}");
  await wait("document.querySelector('dialog[open]')?.innerText.includes('未加密')");
  await evaluate("document.querySelector('#continue').click()");
  await wait("document.querySelector('#url').textContent==='http://192.168.10.14'");
  assert.equal(settings.httpAddress,'192.168.10.14');
  await evaluate("document.querySelector('[data-tab=lan]').click()");
  await wait("!document.querySelector('#lan-endpoints').hidden");
  assert.equal(await evaluate("document.querySelector('#lan-ip-url').href"),'http://192.168.10.14/');
  await screenshot('lan-ip');
  await viewport(390,850);
  for(const id of ['settings','logs','lan','overview']){
    await evaluate(`document.querySelector('[data-tab=${id}]').click()`);
    if(id==='lan')await wait("!document.querySelector('#lan-endpoints').hidden");
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,id);
  }
  await screenshot('mobile');
  await evaluate("document.querySelector('#logout').click()");
  assert.equal(await evaluate("!document.querySelector('#login').hidden&&!sessionStorage.getItem('admin-key')"),true);
});
