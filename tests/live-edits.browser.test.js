import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {applyProjectChanges} from '../public/core/collaboration-updates.js';
import {createResource} from '../public/core/resources.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const ids=Array.from({length:50},(_,i)=>i);
const note=i=>({kind:'note',id:'n_'+i,x:(i%10)*110,y:Math.floor(i/10)*90,w:104,h:84,text:'N'+i});
const rounds=Number(process.env.LUOJIAN_LIVE_ROUNDS??1);
assert.ok(Number.isSafeInteger(rounds)&&rounds>=1&&rounds<=999,'LUOJIAN_LIVE_ROUNDS must be 1–999');
const options={skip:!executable,timeout:60000+rounds*1500};
const label=(round,i)=>round?'V'+round+'-'+i:'N'+i;
const p95=samples=>[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1];
for(const board of [false,true])test('50 editors, Chrome + 49 sockets: '+(board?'board':'article')+' converges on screen and after reload',options,async t=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-live-browser-'));
  const sockets=[],errors=[];
  const app=await createApp({dataDir,desktopNickname:()=> '浏览器编辑者',automationTickMs:0});
  t.after(async()=>{for(const socket of sockets)socket.terminate();await app.close();await rm(dataDir,{recursive:true,force:true});});
  const origin='http://127.0.0.1:'+app.port;
  async function post(route,body){
    const response=await fetch(origin+'/api/projects'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    assert.ok(response.ok,result.message);
    return result;
  }
  const pages=[board?createPage('白板',{id:'page',kind:'board',resourceId:'design'}):
    createPage('正文',{id:'page',blocks:ids.map(i=>createBlock('markdown',{id:'p_'+i,content:'N'+i}))})];
  const resources=board?[createResource('visualBoard',{id:'design',board:{version:1,elements:ids.map(note)}})]:[];
  const owner=await post('',{accessMode:'open',nickname:'创建者',name:'并发验证',pages,resources});
  const projectId=owner.project.id;
  const peers=await Promise.all(ids.slice(1).map(async i=>{
    const {token,clientId}=await post('/'+projectId+'/join',{nickname:'编辑者'+i});
    const socket=new WebSocket(origin.replace('http:','ws:')+'/ws',{origin,perMessageDeflate:false});
    sockets.push(socket);
    await once(socket,'open');
    const snapshot=once(socket,'message');
    socket.send(JSON.stringify({type:'hello',projectId,token,clientId,liveBatch:true,liveDelta:true,
      peerChanges:true,peerPatches:true,projectPatches:true,projectEncoding:'compact'}));
    const initial=JSON.parse((await snapshot)[0]);
    assert.equal(initial.type,'snapshot');
    assert.equal(initial.liveBatch,true);
    const peer={socket,i,project:initial.project,updates:[],revision:0};
    socket.on('message',raw=>{
      const m=JSON.parse(raw);
      if(m.type==='error')errors.push(m.code);
      if(m.type!=='update')return;
      if(m.clientId===clientId)peer.ack=m.opId;
      peer.updates.push(m);
      peer.revision=(m.project??m.changes).revision;
    });
    return peer;
  }));
  const browser=await launchChromium({executable}),cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
  t.after(async()=>{cdp.close();await browser.dispose();});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  };
  const wait=expr=>evaluate(`new Promise((ok,fail)=>{const start=performance.now();function poll(){
    if(${expr})return ok(true);
    if(performance.now()-start>10000)return fail(Error(${JSON.stringify(expr)}+' '+JSON.stringify(window.probe)+' '+document.body.innerText.slice(-120)));
    setTimeout(poll,20);
  }poll()})`);
  await send('Runtime.enable');await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1500,height:965,deviceScaleFactor:1,mobile:false});
  await send('Runtime.addBinding',{name:'notifyLiveWrite'});
  let sent=0,round=0;
  cdp.on('Runtime.bindingCalled',(event,id)=>{
    if(id!==sessionId||event.name!=='notifyLiveWrite')return;
    if(++sent!==round){errors.push('Unexpected extra Chrome write '+event.payload);return;}
    for(const peer of peers)peer.socket.send(peer.payload);
  });
  cdp.on('Runtime.exceptionThrown',(event,id)=>{if(id===sessionId)errors.push(event.exceptionDetails.text);});
  // Observe the real WebSocket before the application's own message handler.
  // DOM mutation and fillText are CPU checkpoints, not paint or network times.
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    const p=window.probe={round:${rounds},drawn:0,updates:[]};
    const seen=new Set();
    window.startRound=n=>{
      seen.clear();
      Object.assign(p,{round:n,updates:[],drawn:0,input:0,sent:0,received:0,rendered:0});
    };
    // pointerup commits a drag. beforeinput starts the text edit.
    window.addEventListener('${board?'pointerup':'beforeinput'}',e=>{
      if(e.isTrusted&&!p.input)p.input=performance.now();
    },true);
    window.WebSocket=class extends WebSocket{
      constructor(...args){
        super(...args);
        this.addEventListener('message',ev=>{
          const at=performance.now(),m=JSON.parse(ev.data);
          if(m.type!=='update')return;
          const rev=(m.changes??m.project).revision;
          p.updates.push(rev);
          if(rev===50*p.round)p.received=at;
        });
      }
      send(data){
        const m=JSON.parse(data);
        if(m.type==='op'&&m.liveEdit){
          p.sent=performance.now();
          notifyLiveWrite(m.opId);
        }
        return super.send(data);
      }
    };
    if(${board}){
      const draw=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(...a){
        const result=draw.apply(this,a);
        if(a[0]==='N0'&&this.canvas.matches?.('.board-canvas')){
          const pos=new DOMPoint(a[1],a[2]).matrixTransform(this.getTransform());
          const rect=this.canvas.getBoundingClientRect();
          p.note=[rect.x+pos.x*rect.width/this.canvas.width,rect.y+pos.y*rect.height/this.canvas.height];
        }
        if(a[0].startsWith('V'+p.round+'-')&&this.canvas.matches?.('.board-canvas')){
          seen.add(a[0]);p.drawn=seen.size;
          if(p.received&&seen.size===49&&!p.rendered)p.rendered=performance.now();
        }
        return result;
      };
    }else{
      new MutationObserver(()=>{
        if(!p.received||p.rendered)return;
        const at=performance.now();
        if(Array.from({length:49},(_,j)=>j+1).every(i=>document.querySelector('[data-block=p_'+i+'] .block-content')?.textContent.trim()==='V'+p.round+'-'+i))p.rendered=at;
      }).observe(document,{childList:true,subtree:true,characterData:true});
    }
  })()`});
  async function navigate(method,params){
    const loaded=new Promise(resolve=>cdp.on('Page.loadEventFired',(_,id)=>{if(id===sessionId)resolve();}));
    await send(method,params);
    await loaded;
  }
  await navigate('Page.navigate',{url:origin+'/?project='+projectId+'#/page/page'});
  const ready="window.WenShu?.state().status==='synced'";
  await wait(ready);
  if(board)await wait('probe.note');
  else{
    await wait("document.querySelector('[data-action=edit-page]')");
    await evaluate("document.querySelector('[data-action=edit-page]').click()");
    await wait("document.querySelector('[data-block=p_0] [data-block-action=edit-text]')");
    await evaluate("document.querySelector('[data-block=p_0] [data-block-action=edit-text]').click()");
    await wait("document.activeElement?.dataset.blockId==='p_0'");
  }
  const values="WenShu.call('project.get').then(p=>"+(board?"p.resources[0].board.elements.map(e=>e.text)":"p.pages[0].blocks.map(b=>b.content)")+")";
  const browserX="WenShu.call('project.get').then(p=>p.resources[0].board.elements[0].x)";
  const durations={send:[],receive:[],input:[]};
  let expected,moved=0,single=0;
  for(round=1;round<=rounds;round++){
    const baseRevision=(round-1)*50,revision=round*50;
    expected=ids.map(i=>board&&i===0?'N0':label(round,i));
    for(const peer of peers){
      const {i}=peer;
      peer.opId='edit_'+round+'_'+i;
      peer.payload=JSON.stringify({type:'op',opId:peer.opId,baseRevision,liveEdit:true,
        ...(board?{ops:[{kind:'resource:board-edit',resourceId:'design',expectedRevision:baseRevision,
          remove:[],upsert:[{...note(i),text:expected[i]}]}]}:
          {textEdit:['page','p_'+i,'content',0,label(round-1,i).length,expected[i]]})});
    }
    // Pace independent bursts below the server's per-client 18/s write cap.
    const started=performance.now();
    if(board){
      const [x,y]=await evaluate('startRound('+round+');probe.note');
      const dx=round%2?12:-12;
      for(const [type,offset] of [['mousePressed',0],['mouseMoved',dx],['mouseReleased',dx]])
        await send('Input.dispatchMouseEvent',{type,x:x+offset,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
    }else{
      await evaluate('startRound('+round+');document.activeElement.setSelectionRange(0,document.activeElement.value.length)');
      await send('Input.insertText',{text:expected[0]});
    }
    await wait(ready+'&&WenShu.state().revision==='+revision+'&&probe.rendered>0');
    const probe=await evaluate('window.probe');
    assert.equal(sent,round);
    assert.ok(probe.updates.length<50);
    if(probe.updates.length===1)single++;
    assert.ok(probe.input>0&&probe.input<=probe.sent&&probe.sent<=probe.received&&probe.received<=probe.rendered,JSON.stringify(probe));
    if(process.env.LUOJIAN_SYNC_PROFILE)console.error('screen',round,...[
      probe.sent-probe.input,probe.received-probe.sent,probe.rendered-probe.received,probe.rendered-probe.input
    ].map(ms=>ms.toFixed(2)));
    durations.input.push(probe.rendered-probe.input);
    durations.send.push(probe.rendered-probe.sent);
    durations.receive.push(probe.rendered-probe.received);
    const converged=()=>peers.every(p=>p.ack===p.opId&&p.revision===revision);
    for(let i=0;i<100&&!converged();i++)await delay(10);
    assert.ok(converged(),JSON.stringify(errors));
    assert.deepEqual(await evaluate(values),expected);
    if(board){
      const x=await evaluate(browserX);
      assert.ok(round%2?x>moved:x<moved,'Chrome note moved on round '+round);
      moved=x;
    }
    // Decode and verify every remote replica outside the measured interval.
    for(const peer of peers){
      for(const m of peer.updates.splice(0))peer.project=m.changes?applyProjectChanges(peer.project,m.changes):m.project;
      const project=peer.project;
      assert.equal(project.revision,revision);
      assert.deepEqual(board?project.resources[0].board.elements.map(e=>e.text):project.pages[0].blocks.map(b=>b.content),expected);
      if(board)assert.equal(project.resources[0].board.elements[0].x,moved);
    }
    assert.deepEqual(errors,[]);
    if(round<rounds)await delay(Math.max(0,80-(performance.now()-started)));
  }
  t.diagnostic('Chrome '+(board?'canvas fillText':'DOM mutation')+' / single batch '+single+'/'+rounds+
    ' / P95 ms '+Object.entries(durations).map(([key,v])=>key+' '+p95(v).toFixed(2)).join(', '));
  await evaluate('window.previousDocument=true');
  await navigate('Page.reload');
  await wait('!window.previousDocument&&'+ready+'&&WenShu.state().revision==='+50*rounds);
  if(board){
    await wait('probe.drawn===49');
    assert.equal(await evaluate(browserX),moved);
  }else await wait("Array.from({length:50},(_,i)=>i).every(i=>document.querySelector('[data-block=p_'+i+'] .block-content')?.textContent.trim()==='V'+probe.round+'-'+i)");
  assert.deepEqual(await evaluate(values),expected);
  assert.deepEqual(errors,[]);
});
