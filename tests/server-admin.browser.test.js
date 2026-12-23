import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openRemoteAdmin} from '../scripts/remote-admin.mjs';
import {loadServerTls} from '../server/local-tls.js';
import {localAccountAction} from '../scripts/maintenance-accounts.mjs';
import {createAdmin} from '../scripts/server-admin.mjs';
import {WpsAdminError} from '../scripts/wps-admin.mjs';
import {launchChromium,connectCDP} from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
for(const remote of [false,true])test((remote?'HTTPS':'Local')+' management console authenticates, keeps edits during refresh and confirms directory changes',{skip:!executable,timeout:48000},async t=>{
  const key='a'.repeat(64),dataDir='D:\\Luojian\\Data';
  let settings={host:'0.0.0.0',port:3210,standardPorts:true,maxClients:1024,projectClients:256,lanHash:'',serviceHash:key,dataDir};
  const calls=[];
  const startedAt=Date.now()-13716000;
  const activity={users:[
    {source:'web',nickname:'林晓',authProvider:'wps',state:'online',role:'editor',projectName:'策划资料',projectId:'P_DEMO',since:startedAt},
    {source:'mcp',nickname:'赵一',authProvider:'wps',account:'0123456789',state:'recent',role:'reader',projectName:'项目首页',projectId:'P_OTHER',lastSeen:startedAt+2000},
    {source:'web',nickname:'赵一',authProvider:'wps',account:'f0edcba987',state:'signed-in',since:startedAt}],
    userCount:3,writeCount:2,writes:[{source:'mcp',nickname:'赵一',authProvider:'wps',account:'0123456789',role:'editor',projectName:'策划资料',projectId:'P_DEMO',action:'修改项目',durationMs:11,startedAt},
      {source:'web',nickname:'林晓',authProvider:'local',projectName:'策划资料',projectId:'P_DEMO',action:'保存项目',durationMs:22,startedAt}],
    recent:[{source:'mcp',nickname:'赵一',authProvider:'wps',account:'0123456789',revision:12,restored:true,projectName:'项目首页',projectId:'P_OTHER',action:'修改内容',at:startedAt}],
    events:[{source:'api',level:'warn',status:403,code:'AUTH_FORBIDDEN',at:startedAt,action:'加入项目'},
      {source:'web',level:'info',at:startedAt,nickname:'王明',action:'登录 WPS'}]};
  let loaded=0,submitted,permissions,policy={id:'P_DEMO',companyId:'enterprise',appId:'demo-app',name:'策划资料',accessRevision:4,
    access:{wpsOwner:{userId:'owner',companyId:'enterprise',name:'王明'},wpsMembers:[],wpsGroups:[]}};
  let grantReads=0;
  const revoked=[];
  const grants=[
    {projectId:'P_DEMO',projectName:'策划资料',id:'mg_'+'1'.repeat(32),nickname:'赵一',role:'editor',issuedAt:startedAt,subjectId:'wps:'+'b'.repeat(64)},
    {projectId:'P_OTHER',projectName:'其他工程',id:'mg_'+'2'.repeat(32),nickname:'赵一',role:'reader',issuedAt:startedAt-2000},
  ];
  const directoryFailures=new Map(),diagnostics=[];
  let holdCheck,failCheck=false,partial=false;
  const restored=[],trashId='r_'+'a'.repeat(32);
  const deleted=[];
  let activeWps={available:false},storedWps={version:'',configured:false};
  const projectRoute=async(route,body)=>{
    if(route.startsWith('/server-projects?'))return deleted.length?{items:[],total:0}:{total:1,items:[{
      name:'权限项目',id:'P_DEMO',revision:3,listed:false,mode:'wps',online:1,updatedAt:new Date().toISOString()}]};
    if(route==='/server-projects/delete'){deleted.push(body);return {ok:true,projectId:body.projectId};}
    if(route.startsWith('/recycle?'))return restored.length?{items:[],total:0}:{total:1,items:[{
      name:'<图片>.png',type:'附件',kind:'asset',trashId,projectId:'P_DEMO',projectName:'策划资料',size:1234,
      deletedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+30*86400000).toISOString()}]};
    if(route==='/recycle/restore'){restored.push(body);return {ok:true,projectId:'P_DEMO'};}
    if(route==='/mcp-grants'){grantReads++;return {grants};}
    if(route==='/mcp-grants/revoke'){revoked.push(body);return {revoked:true};}
    if(route==='/wps-projects')return {projects:[policy]};
    if(route==='/wps-projects/P_DEMO'){
      if(body){
        permissions=body;
        policy={...policy,accessRevision:policy.accessRevision+1,access:{...policy.access,wpsMembers:body.wpsMembers,
          wpsGroups:body.wpsGroups.map(g=>({...g,name:g.kind==='department'?'研发部':'策划团队'})),wpsMemberNames:[{companyId:'enterprise',userId:'first',name:'林晓'}]}};
      }
      return policy;
    }
    const params=new URL(route,'http://localhost').searchParams,kind=params.get('kind'),parent=params.get('parentId');
    if(directoryFailures.has(kind))throw new WpsAdminError(directoryFailures.get(kind));
    const list=kind==='groups'?[{id:'team',name:'策划团队',handle:'team',memberCount:2}]:
      kind==='departments'&&!parent?[{id:'rd',name:'研发部',handle:'rd'}]:kind==='users'&&parent==='rd'?
        [{id:'first',name:'林晓'},{id:'second',name:'林晓'}]:kind==='groupUsers'?[{id:'photo',name:'赵一'}]:[];
    return {available:true,items:list};
  };
  const wpsControls={projects:projectRoute,readWps:async()=>{loaded++;return storedWps;},
    checkDirectory:async input=>{
      diagnostics.push({...input});
      if(holdCheck)await holdCheck;
      if(failCheck)throw new WpsAdminError('请核对应用凭据后重试。');
      if(input.rootDepartmentId==='@wps:org')return {company:{id:'enterprise',name:'测试企业'},checks:[
        {label:'通讯录数据范围',ok:true,message:'可浏览 2 个授权部门。成都、美术。'},
        {label:'用户组',ok:true,message:'可读取列表。'},
      ]};
      if(partial)return {company:{id:'enterprise',name:''},checks:[
        {label:'企业',ok:true,message:'已查询到企业 ID'},{label:'部门',ok:false,message:'请授予 kso.contact.read 权限。'},
      ]};
      return {company:{id:'enterprise',name:'测试企业'},root:{id:'HQ',name:'总部'},
        checks:[{label:'部门',ok:true,message:'已查到根部门'},{label:'人员',ok:true,message:'允许查询人员'},
          {label:'用户组',ok:false,message:'请授予 kso.group.read 权限。'}]};
    },
    saveWps:async input=>{
      submitted=input;
      const {appId,companyId,rootDepartmentId,directory,redirectUri}=input;
      return {configured:true,appId,companyId,rootDepartmentId,directory,redirectUri,version:'c'.repeat(64),restarted:true};
    }};
  const options={port:0,...wpsControls,status:async()=>({state:'running',settings,dataDir:settings.dataDir,
      adapters:[{address:'192.168.10.14',label:'以太网'}],
      runtime:{activity,wps:activeWps,version:'1.24.2',publicUrl:null,lanPorts:{https:true,redirect:false},clients:38,projects:15,listed:7,uploads:3,connections:51,queued:1,maxClients:1024,rss:117440512,pid:1234,startedAt,
        lanHttp:settings.httpAddress?{url:'http://192.168.10.14'}:undefined,
        at:Date.now(),inbound:Date.now()-startedAt,outbound:(Date.now()-startedAt)*3},
      logs:['2026-12-14T13:35:17 Server listening, child PID 1234','2026-12-14T13:35:16 局域网地址 https://192.168.10.14','2026-12-14T13:35:16 服务器已启动']}),
    diagnose:async()=>({fingerprint:'2b9e'.repeat(16),
      options:[{label:'以太网',address:'192.168.10.14',url:'https://192.168.10.14'},{label:'虚拟网卡',address:'172.24.10.1',url:'https://172.24.10.1'}]}),
    apply:async(action,s)=>{calls.push(action);settings=s;}};
  let server,entry;
  if(remote){
    const store=await mkdtemp(join(tmpdir(),'luojian-remote-ui-'));
    t.after(()=>rm(store,{recursive:true,force:true}));
    const {options:tls}=await loadServerTls(store,'127.0.0.1',{});
    const opened=await openRemoteAdmin({...options,tls,store,host:'127.0.0.1',updater:{info:async()=>({previous:'1.24.1'})}});
    server=opened.server;
    entry='https://127.0.0.1:'+server.address().port+'/#'+opened.bootstrap;
  }else{
    const store=await mkdtemp(join(tmpdir(),'luojian-local-accounts-'));
    t.after(()=>rm(store,{recursive:true,force:true}));
    server=await createAdmin({...options,key,localAccounts:(action,data)=>localAccountAction(store,action,data)});
    entry='http://127.0.0.1:'+server.address().port+'/#'+key;
  }
  t.after(()=>server.close());
  const child=await launchChromium({executable}),cdp=await connectCDP(child.webSocketUrl,{timeoutMs:30000});
  t.after(async()=>{cdp.close();await child.dispose();});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>11000)return reject(new Error('Timed out: '+document.body.innerText.slice(-240)));setTimeout(poll,35);}poll();})`);
  const screenshot=async name=>{if(process.env.LUOJIAN_ADMIN_SCREENSHOTS)await writeFile(process.env.LUOJIAN_ADMIN_SCREENSHOTS+'/'+(remote?'https-':'')+name+'.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));};
  await send('Page.enable');await send('Runtime.enable');
  const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  const systemTheme=value=>send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]});
  const chooseTheme=value=>evaluate(`{const menu=document.querySelector('#theme');menu.value='${value}';menu.dispatchEvent(new Event('change'));}`);
  await systemTheme('light');
  await viewport(1320,950);
  if(remote){
    await send('Security.enable');await send('Security.setIgnoreCertificateErrors',{ignore:true});
  }
  // The still-running pre-upgrade controller has no working picker routes.
  await send('Network.enable');
  await send('Network.setBlockedURLs',{urls:['*/wps-access-picker.js','*/wps-access-picker.css']});
  await send('Page.navigate',{url:entry});
  await wait("document.querySelector('#clients')?.textContent==='38'&&location.hash===''");
  assert.equal(await evaluate("document.querySelector('#url').textContent"),'https://192.168.10.14');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-tab]')].map(b=>b.dataset.tab)"),
    ['overview','activity','settings','lan','wps','permissions','server-projects','recycle','logs','maintenance','administrators']);
  await screenshot('admin');
  assert.equal(await evaluate("!byId('local').hidden&&byId('add').closest('details').open&&byId('add').elements.password.minLength===6"),true);
  assert.equal(await evaluate("byId('read-accounts').hidden"),remote);
  await evaluate(`byId('add').elements.username.value='维护测试';byId('add').elements.password.value='temp12';byId('add').requestSubmit()`);
  await wait("byId('accounts').textContent.includes('维护测试')");
  assert.equal(await evaluate("byId('add').elements.password.value"),'');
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
  if(remote){
    await wait("document.readyState==='complete'&&document.getElementById('login')?.hidden===false");
    assert.equal(await evaluate("byId('local-login').hidden&&byId('key').disabled&&!byId('admin-login-submit').hidden"),true);
    assert.doesNotMatch(await evaluate("byId('login').innerText"),/密钥|https:\/\//);
    assert.match(await evaluate("byId('remote-login').innerText"),/证书不受信任/);
    await evaluate(`byId('login-form').elements.username.value='维护测试';byId('login-form').elements.password.value='temp12';byId('login-form').requestSubmit()`);
    await wait("byId('admin-name').textContent==='维护测试'&&byId('local').hidden");
  }
  await wait("document.querySelector('#clients')?.textContent==='38'&&byId('theme').value==='dark'");
  assert.deepEqual(await palette(),['dark','dark',...dark]);
  await chooseTheme('system');
  assert.deepEqual(await palette(),['system',null,...light]);
  assert.deepEqual(await evaluate('wpsOrigins(snapshot)'),['https://192.168.10.14','https://192.168.10.14:3210']);
  assert.deepEqual(await evaluate('wpsOrigins({...snapshot,runtime:{...snapshot.runtime,publicUrl:null}})'),['https://192.168.10.14','https://192.168.10.14:3210']);
  assert.deepEqual(await evaluate('wpsOrigins({...snapshot,runtime:{...snapshot.runtime,publicUrl:"https://work.example:9443"}})'),['https://192.168.10.14','https://192.168.10.14:3210']);
  const tab=id=>evaluate(`document.querySelector('[data-tab=${id}]').click()`);
  const click=selector=>evaluate(`document.querySelector('${selector}').click()`);
  await tab('server-projects');
  await wait("byId('server-projects-list').textContent.includes('权限项目')");
  await click('#server-projects-list button');
  await wait("byId('project-delete').open");
  await evaluate("byId('delete-name').value='错误';byId('delete-name').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("byId('delete-submit').disabled"),true);
  await click('#project-delete button[value=cancel]');
  assert.deepEqual(deleted,[]);
  await click('#server-projects-list button');
  await wait("byId('project-delete').open");
  await evaluate("byId('delete-name').value='权限项目';byId('delete-name').dispatchEvent(new Event('input'))");
  await click('#delete-submit');
  await wait("byId('server-projects-state').textContent.includes('移入回收站')");
  assert.deepEqual(deleted,[{projectId:'P_DEMO',confirmName:'权限项目',expectedRevision:3}]);
  await tab('recycle');
  await wait("byId('recycle-list').textContent.includes('<图片>.png')");
  await click('#recycle-list button');
  await wait("byId('confirm').open");
  await click('#confirm button[value=cancel]');
  await wait('!byId("confirm").open&&!byId("impact").textContent');
  assert.deepEqual(restored,[]);
  await click('#recycle-list button');
  await wait("byId('confirm').open");
  await click('#continue');
  await wait("byId('recycle-state').textContent.includes('已恢复')&&!byId('recycle-list').children.length");
  assert.deepEqual(restored,[{trashId}]);
  await tab('maintenance');
  await wait("!byId('maintenance').hidden&&byId('update').querySelector('button').disabled");
  await screenshot('maintenance');
  assert.deepEqual(await evaluate(`(()=>{
    const saved=snapshot;
    try{
      const check=(loaded,disk,enabled=true)=>{
        render({...saved,runtime:{...saved.runtime,version:'1.2.4'},maintenance:{...saved.maintenance,
          controllerVersion:loaded,installedVersion:disk,controllerReload:enabled}});
        return [byId('version').textContent,byId('controller-version').textContent,byId('installed-version').textContent,
          byId('controller-warning').hidden,byId('reload-controller').hidden];
      };
      return [check('1.2.4','1.2.4'),check('1.2.3','1.2.4'),check('1.2.4','1.2.5'),check('1.2.3',undefined,false)];
    }finally{render(saved);}
  })()`),[
    ['v1.2.4','v1.2.4','v1.2.4',true,true],
    ['v1.2.4','v1.2.3','v1.2.4',false,false],
    ['v1.2.4','v1.2.4','v1.2.5',false,true],
    ['v1.2.4','v1.2.3','未取得安装版本',false,true],
  ]);
  await tab('activity');
  assert.match(await evaluate('byId("people-list").innerText'),/林晓[\s\S]+MCP[\s\S]+已登录/);
  assert.match(await evaluate('byId("people-list").innerText'),/赵一的 MCP[\s\S]+0123456789[\s\S]+可阅读[\s\S]+f0edcba987/);
  assert.match(await evaluate('byId("write-list").innerText'),/赵一的 MCP[\s\S]+可编辑[\s\S]+非实名[\s\S]+保存项目/);
  await evaluate('byId("activity-find").value="f0edcba987";byId("activity-find").oninput()');
  assert.doesNotMatch(await evaluate('byId("people-list").innerText'),/赵一的 MCP/);
  await evaluate('byId("activity-find").value="";byId("activity-find").oninput()');
  await screenshot('activity');
  await evaluate('byId("activity-source").value="mcp";byId("activity-source").onchange()');
  assert.doesNotMatch(await evaluate('byId("people-list").innerText'),/林晓/);
  assert.match(await evaluate('byId("history-list").innerText'),/赵一的 MCP[\s\S]+修订 12/);
  assert.doesNotMatch(await evaluate('byId("history-list").innerText'),/NaN|undefined/);
  assert.equal(grantReads,0);
  await click('#grants-read');
  await wait('byId("grants-list").children.length===2');
  assert.equal(grantReads,1);
  assert.match(await evaluate('byId("grants-list").innerText'),/赵一的 MCP[\s\S]+bbbbbbbbbb[\s\S]+策划资料[\s\S]+可编辑[\s\S]+授权于[\s\S]+非实名[\s\S]+可阅读/);
  const privateGrantFields=async()=>assert.doesNotMatch(await evaluate('JSON.stringify([document.body.innerHTML,sessionStorage,localStorage])'),/mg_[a-f0-9]{32}|wps:[a-f0-9]{64}/);
  await privateGrantFields();
  await click('#grants-list button');
  await wait('byId("confirm").open');
  assert.match(await evaluate('byId("impact").innerText'),/赵一的 MCP.*bbbbbbbbbb.*策划资料.*P_DEMO.*可编辑/);
  await privateGrantFields();
  await click('#confirm button[value=cancel]');
  await wait('!byId("confirm").open&&!byId("impact").textContent');
  assert.deepEqual(revoked,[]);
  assert.equal(await evaluate('byId("impact").textContent'),'');
  await click('#grants-list button');
  await wait('byId("confirm").open');
  await click('#continue');
  await wait('byId("grants-state").innerText.includes("已撤销")&&!busy');
  assert.deepEqual(revoked,[{projectId:'P_DEMO',id:grants[0].id}]);
  assert.equal(await evaluate('byId("grants-list").children.length'),1);
  assert.match(await evaluate('byId("grants-list").innerText'),/其他工程/);
  await privateGrantFields();
  await tab('logs');
  await evaluate('byId("log-level").value="warn";byId("log-level").onchange()');
  assert.match(await evaluate('byId("event-list").innerText'),/AUTH_FORBIDDEN/);
  assert.doesNotMatch(await evaluate('byId("event-list").innerText'),/王明/);
  await tab('wps');
  assert.equal(loaded,0);
  await click('#wps-read');
  await wait('!byId("wps-config").hidden&&!busy');
  assert.equal(await evaluate('byId("wps-config").elements.redirectUri.value'),'https://192.168.10.14/api/auth/wps/callback');
  await evaluate(`{const f=byId('wps-config').elements;f.appId.value='demo-app';f.appSecret.value='mock-value';f.directory.click();}`);
  const directoryIds=()=>evaluate('[byId("wps-config").elements.companyId.value,byId("wps-config").elements.rootDepartmentId.value]');
  const checkDone=()=>wait('!byId("wps-check-directory").disabled && byId("wps-directory-checks").children.length===3');
  await click('#wps-check-directory');
  await checkDone();
  assert.deepEqual(diagnostics[0],{appId:'demo-app',appSecret:'mock-value',companyId:'',rootDepartmentId:''});
  assert.deepEqual(await directoryIds(),['','']);
  assert.match(await evaluate('byId("wps-directory-result").innerText'),/部门 · 通过[\s\S]*用户组 · 未通过[\s\S]*kso.group.read[\s\S]*测试企业[\s\S]*总部/);
  assert.doesNotMatch(await evaluate('JSON.stringify([sessionStorage,localStorage,document.body.innerHTML,location.href])'),/mock-value/);
  await click('#wps-fill-directory');
  assert.deepEqual(await directoryIds(),['enterprise','HQ']);
  assert.equal(submitted,undefined);
  await evaluate(`{const f=byId('wps-config').elements;f.rootDepartmentId.value='rd';f.rootDepartmentId.dispatchEvent(new Event('input',{bubbles:true}));}`);
  assert.equal(await evaluate('byId("wps-directory-result").hidden'),true);
  await click('#wps-check-directory');
  await checkDone();
  await click('#wps-directory-ids button');
  assert.deepEqual(await directoryIds(),['enterprise','rd']);
  assert.equal(submitted,undefined);
  await click('#refresh');
  await wait('!loading');
  assert.equal(loaded,1);
  assert.deepEqual(await directoryIds(),['enterprise','rd']);
  await screenshot('wps-settings');
  await click('#wps-save');
  await wait('byId("confirm").open');
  await click('#continue');
  await wait('byId("wps-result").innerText.includes("已保存配置")');
  assert.equal(submitted.appSecret,'mock-value');
  assert.equal(submitted.companyId,'enterprise');
  assert.equal(submitted.rootDepartmentId,'rd');
  assert.equal(await evaluate('byId("wps-directory-result").hidden'),true);
  assert.equal(await evaluate('byId("wps-config").elements.appSecret.value'), '');
  assert.doesNotMatch(await evaluate('JSON.stringify([sessionStorage,localStorage,document.body.innerText])'),/mock-value/);
  failCheck=true;
  await click('#wps-check-directory');
  await wait('byId("wps-directory-status").textContent.includes("请核对应用凭据")&&!byId("wps-check-directory").disabled');
  assert.equal(diagnostics.at(-1).appSecret,'');
  failCheck=false;
  partial=true;
  await evaluate('byId("wps-config").elements.companyId.value=""');
  await click('#wps-check-directory');
  await wait('!byId("wps-check-directory").disabled && byId("wps-directory-checks").children.length===2');
  assert.deepEqual(await directoryIds(),['','rd']);
  assert.equal(await evaluate('byId("wps-fill-directory").hidden && byId("wps-directory-ids").childElementCount===1'),true);
  await click('#wps-directory-ids button');
  assert.deepEqual(await directoryIds(),['enterprise','rd']);
  partial=false;
  const mode=value=>evaluate("(()=>{const select=byId('wps-config').elements.departmentMode;select.value='"+value+"';select.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await mode('scope');
  assert.equal(await evaluate('byId("wps-root").hidden && byId("wps-directory-result").hidden'),true);
  await click('#wps-check-directory');
  await wait('!byId("wps-check-directory").disabled && byId("wps-directory-checks").innerText.includes("成都、美术")');
  assert.equal(diagnostics.at(-1).rootDepartmentId,'@wps:org');
  await screenshot('wps-authorized-departments');
  await mode('single');
  assert.deepEqual(await directoryIds(),['enterprise','rd']);
  await mode('scope');
  await click('#wps-save');
  await wait('byId("confirm").open && byId("impact").textContent.includes("所有部门")');
  await click('#continue');
  await wait('!busy && byId("wps-root").hidden && byId("wps-config").elements.rootDepartmentId.value==="" && byId("wps-config").elements.departmentMode.value==="scope"');
  assert.equal(submitted.rootDepartmentId,'@wps:org');
  assert.deepEqual(await directoryIds(),['enterprise','']);
  assert.doesNotMatch(await evaluate('document.body.innerText'),/@wps:org/);
  await mode('single');
  await click('#wps-check-directory');
  await checkDone();
  directoryFailures.set('departments','缺少部门权限');
  directoryFailures.set('users','企业 ID 不符');
  directoryFailures.set('groups','用户组未授权');
  await tab('permissions');
  await wait('document.querySelector("[data-wps-configure]")');
  assert.equal(await evaluate("getComputedStyle(byId('acl-picker').querySelector('.wps-picker')).containerType"),'inline-size');
  assert.equal(await evaluate("performance.getEntriesByType('resource').some(item=>item.name.includes('wps-access-picker.'))"),false);
  assert.match(await evaluate('byId("acl-picker").innerText'),/部门读取失败 · 缺少部门权限[\s\S]*人员读取失败 · 企业 ID 不符/);
  await click('[data-wps-directory=groups]');
  await wait('byId("acl-picker").innerText.includes("用户组读取失败 · 用户组未授权")');
  assert.doesNotMatch(await evaluate('byId("acl-picker").innerText'),/缺少部门权限|企业 ID 不符/);
  await click('[data-wps-configure]');
  assert.equal(await evaluate('byId("wps").hidden'),false);
  directoryFailures.clear();
  await tab('permissions');
  await click('[data-wps-more=groups]');
  await wait('document.querySelector("[data-wps-group-users]")&&!document.querySelector("[data-wps-configure]")');
  await click('[data-wps-directory=users]');
  await wait('document.querySelector("[data-wps-department]")');
  await click('[data-wps-add-department]');
  assert.equal(await evaluate("document.querySelector('[data-wps-add-department]').disabled"),true);
  assert.equal(await evaluate("document.querySelector('[data-wps-access-list] select').value"),'reader');
  assert.match(await evaluate('byId("acl-picker").innerText'),/部门 · 含下级部门/);
  await screenshot('wps-department');
  await click('[data-wps-department]');
  await wait('document.querySelectorAll("[data-wps-add-user]").length===2');
  assert.match(await evaluate('byId("acl-picker").innerText'),/enterprise \/ first/);
  await click('[data-wps-add-user]');
  await evaluate(`{const field=document.querySelector('[data-wps-access-row=user] [data-wps-access-role]');field.value='editor';field.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await click('[data-wps-directory=groups]');
  await wait('document.querySelector("[data-wps-group-users]")');
  await click('[data-wps-group-users]');
  await wait('byId("acl-picker").innerText.includes("赵一")');
  await click('[data-wps-access-back]');
  await click('[data-wps-add-group]');
  await evaluate('refresh()');
  await screenshot('wps-access');
  await click('#acl-save');
  await wait('byId("confirm").open');
  await click('#continue');
  await wait('byId("acl-status").textContent.includes("已保存权限")');
  assert.deepEqual(permissions,{expectedAccessRevision:4,wpsMembers:[{companyId:'enterprise',userId:'first',role:'editor'}],
    wpsGroups:[{companyId:'enterprise',groupId:'rd',kind:'department',role:'reader'},
      {companyId:'enterprise',groupId:'team',role:'reader'}]});
  assert.equal(await evaluate('document.querySelectorAll("[data-wps-access-list] select").length'),3);
  await chooseTheme('dark');
  await screenshot('wps-access-dark');
  const selectGrant=(type,role)=>evaluate(`{
    const menu=document.querySelector('[data-wps-access-list] [data-wps-access-row=${type}] select');
    menu.value='${role}';menu.dispatchEvent(new Event('change',{bubbles:true}));
  }`);
  for(const type of ['user','group','department']){
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-wps-access-row=${type}] option')].map(el=>el.textContent)`),['不可见','可阅读','可下载','可编辑','可管理']);
  }
  await selectGrant('department','manager');
  await selectGrant('group','downloader');
  await selectGrant('user','deny');
  assert.match(await evaluate('byId("acl-picker").innerText'),/已禁止 1 人/);
  assert.match(await evaluate('document.querySelector("[data-wps-access-list] [data-wps-access-row=user]").innerText'),/enterprise \/ first/);
  await click('#acl-save');
  await wait('byId("confirm").open');
  await click('#continue');
  await wait('byId("acl-status").textContent.includes("已保存权限")');
  assert.match(await evaluate('byId("acl-status").textContent'),/检查权限并加入/);
  assert.deepEqual(permissions,{expectedAccessRevision:5,wpsMembers:[{companyId:'enterprise',userId:'first',role:'deny'}],
    wpsGroups:[{companyId:'enterprise',groupId:'rd',kind:'department',role:'manager'},
      {companyId:'enterprise',groupId:'team',role:'downloader'}]});
  await wait("document.querySelector('[data-wps-add-department]')?.disabled");
  await click('[data-wps-remove-department]');
  assert.equal(await evaluate("document.querySelector('[data-wps-add-department]').disabled"),false);
  assert.equal(await evaluate(`document.querySelector('[data-wps-access-row=user] select').value`),'deny');
  await click('[data-wps-remove-user]');
  assert.match(await evaluate('byId("acl-picker").innerText'),/按所属部门和用户组的最高权限访问/);
  await click('#acl-refresh');
  await wait('byId("confirm").open');
  await click('#continue');
  await wait(`document.querySelector('[data-wps-access-row=user] select')?.value==='deny'`);

  await chooseTheme('system');
  await tab('overview');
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
  if(remote)assert.equal(await evaluate("document.querySelector('[data-control=Stop]').disabled"),true);
  else {
  await evaluate("document.querySelector('[data-control=Stop]').click()");
  await wait("document.querySelector('dialog[open]')");
  await evaluate("document.querySelector('button[value=cancel]').click()");
  await wait("!document.querySelector('dialog[open]')");
  }
  await evaluate("document.querySelector('[data-tab=lan]').click()");
  await wait("!document.querySelector('#lan-endpoints').hidden");
  assert.equal(await evaluate("document.querySelector('#lan-download').disabled"),false);
  const lanText=await evaluate("document.querySelector('#lan').textContent");
  assert.match(lanText,/ProjectDesign/);
  assert.doesNotMatch(lanText,/setup-lan-client/);
  await evaluate("{const select=document.querySelector('#lan-address');select.value='192.168.10.14';select.dispatchEvent(new Event('change'))}");
  assert.equal(await evaluate("document.querySelector('#lan-direct').href"),'https://192.168.10.14/');
  assert.equal(await evaluate("document.querySelector('#lan-mcp-url').textContent"),'https://192.168.10.14/#sha256='+'2b9e'.repeat(16));
  await evaluate("{const select=document.querySelector('#lan-address');select.value='172.24.10.1';select.dispatchEvent(new Event('change'))}");
  assert.equal(await evaluate("document.querySelector('#lan-mcp-url').textContent"),'https://172.24.10.1/#sha256='+'2b9e'.repeat(16));
  await evaluate("{const select=document.querySelector('#lan-address');select.value='192.168.10.14';select.dispatchEvent(new Event('change'))}");
  assert.match(await evaluate("byId('lan-result').textContent"),/HTTPS/);
  assert.equal(await evaluate("byId('visit').href"),'https://192.168.10.14/');
  assert.equal(await evaluate("!!document.querySelector('#duck-form,#domain-direct,[name=enabled]')"),false);
  assert.equal(await evaluate("byId('lan-download').disabled"),false);
  assert.equal(await evaluate("byId('lan-subnet').hidden"),remote);
  assert.equal(await evaluate("byId('lan-subnet-local').hidden"),!remote);
  if(!remote)assert.deepEqual(await evaluate(`(async()=>{
    const original=window.fetch,ask=window.confirm,requests=[];
    try{
      window.confirm=()=>true;
      window.fetch=async(url,init)=>{
        if(url!=='/lan-subnet')return original(url,init);
        const data=JSON.parse(init.body);
        requests.push([data.action,data.address,data.subnet]);
        return Response.json(data);
      };
      byId('lan-subnet-value').value='10.128.32.*';
      await byId('lan-subnet-check').onclick();
      await byId('lan-subnet-allow').onclick();
      await byId('lan-subnet-revoke').onclick();
      return requests;
    }finally{window.fetch=original;window.confirm=ask;}
  })()`),[['check','192.168.10.14','10.128.32.0/24'],['allow','192.168.10.14','10.128.32.0/24'],['revoke','192.168.10.14','10.128.32.0/24']]);
  await screenshot('lan');
  assert.deepEqual(await evaluate(`(async()=>{
    const original=window.fetch;
    let body;
    try{
      window.fetch=async(url,init)=>{
        if(url!=='/lan-kit')return original(url,init);
        body=JSON.parse(init.body);
        return Response.json({error:'test-fixture'},{status:409});
      };
      await byId('lan-download').onclick();
      return body;
    }finally{window.fetch=original;}
  })()`),{address:'192.168.10.14',url:'https://192.168.10.14',fingerprint:'2b9e'.repeat(16)});
  await tab('wps');
  assert.deepEqual(await evaluate(`(()=>{
    const saved=snapshot;
    try{
      render({...saved,runtime:{...saved.runtime,duckdns:{configured:true,url:'https://old.invalid'},publicUrl:'https://old.invalid',
        wps:{available:true,redirectUri:'https://old.invalid/api/auth/wps/callback'}}});
      return [byId('wps-domain-uri').textContent,byId('wps-login-entry').hidden,byId('visit').href];
    }finally{render(saved);}
  })()`),['https://192.168.10.14/api/auth/wps/callback',true,'https://192.168.10.14/']);
  assert.deepEqual(await evaluate(`(()=>{
    const previous=snapshot;
    try{
      return ['domain','ip'].map(mode=>{
        const origin=mode==='domain'?'https://work.example':'https://192.168.10.14';
        const access={mode,address:'192.168.10.14',origin,ready:true};
        render({...previous,settings:{...previous.settings,accessMode:mode,accessIp:access.address,domain:'work.example'},
          runtime:{...previous.runtime,access,publicUrl:origin,wps:{available:true,redirectUri:origin+'/api/auth/wps/callback'}}});
        return [byId('url').textContent,byId('visit').href,wpsOrigins(snapshot),byId('wps-entry').textContent,
          byId('access-domain').hidden,byId('access-callback').textContent];
      });
    }finally{render(previous);}
  })()`),['https://work.example','https://192.168.10.14'].map((o,i)=>[o,o+'/',[o],o,!!i,o+'/api/auth/wps/callback']));
  activeWps={available:false};
  await tab('settings');
  assert.equal(await evaluate("field('standardPorts').checked"),true);
  assert.deepEqual(await evaluate(`[byId('ip-config').open,byId('lan-http').open]`),[false,false]);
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
  await wait("document.querySelector('#url').textContent==='https://192.168.10.14'&&!byId('lan-ip-row').hidden");
  assert.equal(settings.httpAddress,'192.168.10.14');
  await evaluate("document.querySelector('[data-tab=lan]').click()");
  await wait("!document.querySelector('#lan-endpoints').hidden");
  assert.equal(await evaluate("document.querySelector('#lan-ip-url').href"),'http://192.168.10.14/');
  await screenshot('lan-ip');
  await click('#edit-ip');
  assert.equal(await evaluate("byId('ip-config').open&&!byId('settings').hidden"),true);
  await viewport(390,850);
  for(const id of ['settings','logs','server-projects','recycle','permissions','wps','activity','lan','maintenance','administrators','overview']){
    await evaluate(`document.querySelector('[data-tab=${id}]').click()`);
    if(id==='permissions')await screenshot('permissions-mobile');
    if(id==='maintenance')await screenshot('update-mobile');
    if(id==='lan')await wait("!document.querySelector('#lan-endpoints').hidden");
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,id);
  }
  await screenshot('mobile');
  await evaluate('byId("activity-find").value="赵一";byId("log-search").value="林晓"');
  await tab('wps');
  let release;
  holdCheck=new Promise(resolve=>{release=resolve;});
  await click('#wps-check-directory');
  await wait('byId("wps-check-directory").disabled&&byId("wps-save").disabled');
  await evaluate("document.querySelector('#logout').click()");
  release();
  assert.equal(await evaluate('byId("wps-directory-result").hidden&&!byId("wps-directory-checks").childElementCount&&!byId("wps-directory-ids").childElementCount'),true);
  assert.equal(await evaluate('byId("wps-check-directory").textContent'),'检测通讯录与用户组');
  assert.deepEqual(await evaluate('[byId("activity-find").value,byId("log-search").value,byId("impact").textContent]'),['','','']);
  assert.equal(await evaluate('byId("grants-list").children.length'),0);
  assert.equal(await evaluate("!document.querySelector('#login').hidden&&!sessionStorage.getItem('admin-key')"),true);
  assert.equal(await evaluate("!byId('management-access')&&!byId('open-https')"),true);
  if(!remote){
    assert.equal(await evaluate("!byId('local-manual').open&&byId('admin-login-submit').hidden"),true);
    await click('#local-manual summary');
    await wait("!byId('admin-login-submit').hidden&&!byId('key').disabled");
  }
});
