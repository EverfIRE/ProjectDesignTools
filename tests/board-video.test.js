import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBoardVideo,videoSeconds,VIDEO_PLAYER_ORIGINS} from '../public/core/board-video.js';
import {clearVideoProgress,embeddedURL,mountDirectPlayer,mountPlatformPlayer,playbackProgress} from '../public/board/board-video-player.js';

const origin='https://work.example.test:3210';
test('video timestamps are parsed without forwarding arbitrary embed params or confusing a zero position with a poster',()=>{
  for(const [source,expected] of [['0',0],['3.45',3.45],['1h2m3.5s',3723.5],['12:05',725],['npt:01:23:35.4,9000',5015.4],
      ['5m',300],['2m13s',133],['12:60',undefined],['',undefined],['-3',undefined],['1000000',undefined],['1e3',undefined]])
    assert.equal(videoSeconds(source),expected,source);
  assert.equal(parseBoardVideo('https://a.test/a.mp4#t=4.5').start,4.5);
  const yt=parseBoardVideo('https://youtu.be/abcdefghijk?t=1m23s&origin=https://other.test&list=fake');
  const youtube=new URL(embeddedURL(yt,{origin,preview:true}));
  assert.equal(youtube.origin,VIDEO_PLAYER_ORIGINS.youtube);
  assert.equal(youtube.searchParams.get('start'),'83');
  assert.equal(youtube.searchParams.get('origin'),origin);
  assert.equal(youtube.searchParams.has('list'),false);
  assert.equal(youtube.searchParams.get('autoplay'),'0');
  assert.equal(youtube.searchParams.get('mute'),'1');
  assert.equal(new URL(embeddedURL(yt,{origin,seconds:105.6})).searchParams.get('start'),'105');
  const bilibili='https://www.bilibili.com/video/BV1xx411c7mD/?p=2';
  const poster=new URL(embeddedURL(parseBoardVideo(bilibili),{origin,preview:true}));
  assert.equal(poster.searchParams.get('poster'),'1');
  assert.equal(poster.searchParams.get('p'),'2');
  const timed=new URL(embeddedURL(parseBoardVideo(bilibili+'&t=0'),{origin,preview:true}));
  assert.equal(timed.searchParams.get('poster'),'0');
  assert.equal(timed.searchParams.get('t'),'0');
  assert.equal(timed.searchParams.get('autoplay'),'0');
  assert.equal(timed.searchParams.get('muted'),'1');
  const vimeo=new URL(embeddedURL(parseBoardVideo('https://vimeo.com/12345#t=3m5s'),{origin}));
  assert.equal(vimeo.hash,'#t=185s');
});

test('resume state is private to this browser, person, workspace, project, board, video and URL',()=>{
  const session={workspace:{workspaceId:'scope'},nickname:'用户甲',isShared:true,project:{id:'PROJECT'}};
  const item={id:'item1',url:'https://cdn.example.test/movie.mp4?secret=abcdef'};
  const player=(s=session,r='r1',i=item)=>playbackProgress(s,r,i);
  const first=player();first.update(65.75);
  assert.equal(player().prior.time,65.75);
  assert.equal(player({...session,nickname:'用户乙'}).prior,undefined);
  assert.equal(player({...session,workspace:{workspaceId:'other'}}).prior,undefined);
  assert.equal(player({...session,project:{id:'different'}}).prior,undefined);
  assert.equal(player(session,'r2').prior,undefined);
  assert.equal(player(session,'r1',{...item,id:'item2'}).prior,undefined);
  assert.equal(player(session,'r1',{...item,url:'https://other.test/movie.mp4'}).prior,undefined);
  const wps=userId=>player({...session,room:{authProvider:'wps',projectId:'PROJECT',
    wpsIdentity:{appId:'app',companyId:'co',userId,name:'同名'}}});
  const person=wps('a');person.update(4);
  assert.equal(wps('a').prior.time,4);
  assert.equal(wps('b').prior,undefined);
  assert.equal(player().prior,undefined);
  first.update(15); // late teardown from the previous player
  assert.equal(wps('a').prior.time,4);
  clearVideoProgress();
  assert.equal(wps('a').prior,undefined);
  assert.equal(player().prior,undefined);
});

test('only the approved player frame can record playback events and a paused preview never changes progress',t=>{
  const browser=new EventTarget();
  const globals=['window','location'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  Object.assign(globalThis,{window:browser,location:{origin}});
  t.after(()=>{for(const [key,property] of globals)if(property)Object.defineProperty(globalThis,key,property);else delete globalThis[key];});
  function player(url,preview=false) {
    const messages=[],positions=[],ctrl=new AbortController(), source=parseBoardVideo(url);
    const frame=Object.assign(new EventTarget(),{setAttribute(){},contentWindow:{
      postMessage(data,target){assert.equal(target,VIDEO_PLAYER_ORIGINS[source.provider]);messages.push(typeof data==='string'?JSON.parse(data):data);}
    }});
    mountPlatformPlayer(frame,source,{signal:ctrl.signal,preview,progress:preview?undefined:{update:t=>positions.push(t),save(){}}});
    function send(data,from=VIDEO_PLAYER_ORIGINS[source.provider],sender=frame.contentWindow) {
      browser.dispatchEvent(Object.assign(new Event('message'),{origin:from,source:sender,data}));
    }
    return {messages,positions,send,stop:()=>ctrl.abort()};
  }
  const yt=player('https://youtu.be/abcdefghijk?t=19',true);
  yt.send({event:'onReady'});
  assert.deepEqual(yt.messages.filter(m=>m.func==='seekTo')[0].args,[19,true]);
  assert.equal(yt.messages.at(-1).func,'pauseVideo');
  yt.send({event:'infoDelivery',info:{currentTime:123}});
  assert.deepEqual(yt.positions,[]);yt.stop();
  const active=player('https://youtu.be/abcdefghijk');
  const state=JSON.stringify({event:'infoDelivery',info:{currentTime:23.3}});
  active.send(state,'https://evil.test');
  active.send(state,undefined,{});
  assert.deepEqual(active.positions,[]);
  active.send(state);active.stop();active.send(state);
  assert.deepEqual(active.positions,[23.3]);
  const vimeo=player('https://vimeo.com/12345');
  vimeo.send({event:'ready'});vimeo.send({event:'timeupdate',data:{seconds:4.7}});vimeo.send({event:'ended'});
  assert.deepEqual(vimeo.positions,[4.7,0]);vimeo.stop();
  const bili=player('https://www.bilibili.com/video/BV1xx411c7mD/?t=4');
  bili.send({type:'timeupdate',data:{currentTime:21.7}});bili.send({type:'seeked',data:{currentTime:120.75}});
  bili.send({type:'pause',currentTime:5.5});bili.stop();
  assert.deepEqual(bili.positions,[21.7,120.75,5.5]);
  const silent=player('https://www.bilibili.com/video/BV1xx411c7mD/');
  silent.stop();
  assert.deepEqual(silent.positions,[]);
});

test('closing an idle player keeps the current video, including immediate seeks, until another video starts',()=>{
  const item={id:'movie',url:'https://media.example.test/clip.mp4'};
  const progress=()=>playbackProgress({},'page/p',item);
  function mount(){
    const controller=new AbortController();
    const video=Object.assign(new EventTarget(),{readyState:4,paused:true,currentTime:0,duration:60,
      getAttribute:()=>item.url,setAttribute(){}});
    mountDirectPlayer(video,parseBoardVideo(item.url),progress(),controller.signal);
    return {video,stop:()=>controller.abort()};
  }
  const idle=mount(),active=mount();
  active.video.dispatchEvent(new Event('play'));
  active.video.currentTime=21;
  active.video.dispatchEvent(new Event('pause'));
  active.stop();
  idle.stop();
  assert.equal(progress().prior.time,21);
  const next=mount();
  assert.equal(next.video.currentTime,21);
  next.video.currentTime=34;
  next.video.dispatchEvent(new Event('seeked'));
  next.stop();
  assert.equal(progress().prior.time,34);
  const jump=mount();
  jump.video.seeking=true;
  jump.video.currentTime=8.125;
  jump.video.dispatchEvent(new Event('seeking'));
  jump.stop();
  assert.equal(progress().prior.time,8.125);
  playbackProgress({},'page/p',{...item,id:'other'}).activate();
  assert.equal(progress().prior,undefined);
});
