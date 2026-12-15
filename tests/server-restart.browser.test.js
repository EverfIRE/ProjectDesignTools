import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {createPage,createBlock} from '../public/core/wiki.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const current=process.env.WENSHU_CURRENT_RUNTIME||path.resolve(import.meta.dirname,'..');
// Point these variables at unpacked runtime roots to exercise an actual upgrade.
const previous=process.env.WENSHU_PREVIOUS_RUNTIME;
// A more recent build already issues recovery tickets. An upgrade from
// that build must keep both the authentication and its pending edits.
const previousWithTickets=process.env.WENSHU_RESUME_RUNTIME;

// A new process rules out module-level session caches surviving an upgrade.
async function startServer(cwd,dataDir,port=0){
  const child=spawn(process.execPath,['--input-type=module','-e',`
    import {createApp} from './server/app.js';
    const app=await createApp({dataDir:process.argv[1],port:Number(process.argv[2]),
      host:'127.0.0.1',desktopNickname:()=> '刷新验证用户',automationTickMs:0});
    process.once('disconnect',async()=>{await app.close();});
    process.send(app.port);
  `,dataDir,String(port)],{cwd,stdio:['ignore','ignore','inherit','ipc']});
  const exited=once(child,'exit');
  const [boundPort]=await Promise.race([once(child,'message'),exited.then(([code])=>{throw Error('Server failed to start: '+code);})]);
  return {port:boundPort,async stop(){
    if(child.connected)child.disconnect();
    assert.equal((await exited)[0],0);
  }};
}

const cases=[
  {accessMode:'open'},
  {accessMode:'protected'},
  {accessMode:'protected',reconnect:true},
  {accessMode:'protected',offlineReload:true},
  {accessMode:'open',reader:true},
  {accessMode:'open',graph:true},
  ...(previousWithTickets?[{accessMode:'open',tickets:true},{accessMode:'protected',tickets:true},
    {accessMode:'protected',tickets:true,offlineReload:true},{accessMode:'open',tickets:true,reconnect:true},
    {accessMode:'open',tickets:true,reader:true},{accessMode:'open',tickets:true,graph:true}]:[]),
  ...(previous?[{accessMode:'open',upgrade:true},{accessMode:'protected',upgrade:true},
    {accessMode:'open',upgrade:true,offlineReload:true},
    {accessMode:'public-read',reader:true,upgrade:true},{accessMode:'open',graph:true,upgrade:true}]:[]),
];
for(const {accessMode,upgrade,tickets,reconnect,offlineReload,graph,reader} of cases)test(
  `${reconnect?'Reconnect with an offline edit':'Reload original page'} after server ${tickets?'ticket-aware upgrade':upgrade?'upgrade':'restart'} / ${accessMode}${offlineReload?' with pending edit':graph?' graph':reader?' reader':''}`,
  {skip:!executable,timeout:60000},async t=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-restart-'));
  let server,browser,cdp;
  t.after(async()=>{
    cdp?.close();await browser?.dispose();await server?.stop();
    await rm(dataDir,{recursive:true,force:true});
  });
  server=await startServer(tickets?previousWithTickets:upgrade?previous:current,dataDir);
  const origin='http://127.0.0.1:'+server.port;
  const password=accessMode==='protected'?'restart-test-password':undefined;
  const pages=[createPage('其他页',{id:'other'}),createPage('保留页面',{id:'keep',
    blocks:[createBlock('markdown',{id:'body',content:'更新前'})]})];
  const documents=graph?['first','second'].map(id=>({id,name:id,mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}})):undefined;
  const response=await fetch(origin+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'覆盖更新',nickname:'创建者',accessMode,password:accessMode==='public-read'?'protected-editor':password,pages,documents})});
  const result=await response.json();
  assert.ok(response.ok,result.error);
  const projectId=result.project.id;
  browser=await launchChromium({executable});
  cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{
    const response=await send('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true});
    if(response.exceptionDetails)throw Error(response.exceptionDetails.exception?.description||response.exceptionDetails.text);
    return response.result.value;
  };
  const wait=expr=>evaluate(`new Promise((ok,fail)=>{const start=performance.now();function poll(){
    if(${expr})return ok(true);
    if(performance.now()-start>10000)return fail(Error(${JSON.stringify(expr)}+' '+JSON.stringify(window.WenShu?.state())+' '+document.body.innerText.slice(-180)));
    setTimeout(poll,25);
  }poll()})`);
  await send('Page.enable');
  if(offlineReload)cdp.on('Page.javascriptDialogOpening',({type},id)=>{
    if(id===sessionId&&type==='beforeunload')void send('Page.handleJavaScriptDialog',{accept:true});
  });
  async function navigate(method,params){
    const loaded=new Promise(resolve=>{
      const off=cdp.on('Page.loadEventFired',(_,id)=>{if(id===sessionId){off();resolve();}});
    });
    await send(method,params);
    await loaded;
  }
  const url=graph?origin+'/graph.html?project='+projectId+'&doc=second':
    origin+'/?project='+projectId+(reader?'&view=read':'')+'#/page/keep';
  await navigate('Page.navigate',{url});
  async function login(){
    await wait('document.querySelector("#join-form button[type=submit]:enabled")');
    assert.equal(await evaluate('document.querySelector("#join-form").elements.projectId.value'),projectId);
    await evaluate(`{
      const form=document.querySelector('#join-form');
      form.elements.role.value='editor';
      form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
      form.elements.password.value=${JSON.stringify(password)};
      form.requestSubmit();
    }`);
  }
  if(password)await login();
  const ready=`window.WenShu?.state().status==='synced'&&WenShu.state().projectId===${JSON.stringify(projectId)}`;
  await wait(ready);
  if(graph||reader){
    const original=await evaluate('location.href');
    const canonical=value=>{const u=new URL(value);u.searchParams.sort();return u.href;};
    assert.equal(canonical(original),canonical(url));
    const verify=async()=>{
      const state=await evaluate('WenShu.state()');
      assert.equal(state.role,reader?'reader':'editor');
      assert.equal(state.writable,!reader);
      if(graph){
        assert.equal(state.surface,'graph');
        assert.equal(state.documentId,'second');
      }else assert.equal(state.pageId,'keep');
      assert.equal(await evaluate('location.href'),original);
      assert.equal(await evaluate('!!document.querySelector("dialog[open]")'),false);
    };
    await verify();
    await server.stop();
    server=await startServer(current,dataDir,server.port);
    await navigate('Page.reload');
    await wait(ready);
    await verify();
    return;
  }
  await wait("document.querySelector('[data-action=edit-page]')");
  await evaluate("document.querySelector('[data-action=edit-page]').click()");
  await wait("document.querySelector('[data-block=body] [data-block-action=edit-text]')");
  await evaluate("document.querySelector('[data-block=body] [data-block-action=edit-text]').click()");
  await wait("document.activeElement?.dataset.blockId==='body'");
  await evaluate('document.activeElement.select()');
  await send('Input.insertText',{text:'重启前已保存的正文'});
  await wait(ready+'&&WenShu.state().revision>0');
  const before=await evaluate('WenShu.state()');
  assert.equal(before.pageId,'keep');
  assert.equal(before.role,'editor');
  assert.equal(await evaluate('location.href'),url);
  await server.stop();
  let expected='重启前已保存的正文';
  if(reconnect||offlineReload){
    await wait("WenShu.state().status==='reconnecting'");
    await evaluate('document.activeElement.setSelectionRange(document.activeElement.value.length,document.activeElement.value.length)');
    await send('Input.insertText',{text:'及离线修改'});
    await wait('WenShu.state().pending===1');
    expected+='及离线修改';
  }
  server=await startServer(current,dataDir,server.port);
  if(!reconnect)await navigate('Page.reload');
  // Older releases did not persist a verifiable identity across restarts.
  if(upgrade&&password)await login();
  await wait(ready);
  const after=await evaluate('WenShu.state()');
  for(const key of ['workspaceId','projectId','pageId','route','role'])assert.equal(after[key],before[key],key);
  assert.equal(after.pending,0);
  assert.equal(after.revision,before.revision+(reconnect||offlineReload&&!upgrade?1:0));
  assert.equal(after.writable,true);
  assert.equal(after.dialogOpen,false);
  assert.equal(await evaluate('location.href'),url);
  if(!reconnect)await wait("document.querySelector('[data-block=body] .block-content')?.textContent.includes('重启前已保存的正文')");
  if(upgrade&&offlineReload){
    // Old builds have no proof that the previous client belonged to us.
    expected='重启前已保存的正文';
    await evaluate("document.querySelector('[data-action=workspace]').click()");
    await wait("document.querySelector('dialog[open]')?.innerText.includes('导出原登录未确认的修改（1 项）')");
  }
  assert.equal(await evaluate("WenShu.call('project.get').then(p=>p.pages.find(page=>page.id==='keep').blocks[0].content)"),expected);
});
