import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createApp } from '../server/app.js';
import { computerName, cleanLoginName, loginLauncher, takeLoginFragment } from '../public/computer-name.js';
import { isLocalProfileRequest } from '../server/local-profile.js';

test('prefer a Chinese account display name, keep a login name otherwise and preserve characters',()=>{
  assert.equal(computerName('peng.qiu',' 邱鹏 '),'邱鹏');
  assert.equal(computerName('黄河','Huang He'),'黄河');
  assert.equal(computerName('alex','Alex Brown'),'alex');
  assert.equal(computerName('local','张三\n系统'),'local');
  assert.equal(computerName('LOCAL SERVICE','系统管理员'),'');
  assert.equal(cleanLoginName('a'.repeat(47)+'𠮷'),'a'.repeat(47));
  assert.equal(cleanLoginName('李\u202e四'),'');
});
test('the launcher only uses the current origin and removes names from the URL',()=>{
  const nonce='1'.repeat(32), host='https://workspace.example.org:3210';
  for(const origin of [host+'/x',host+'/?token=secret',host+'%TEMP%', 'http://alex:password@local',host+'";echo "']) {
    assert.throws(()=>loginLauncher('windows',origin,nonce));
  }
  const windows=loginLauncher('windows',host,nonce);
  assert.match(windows.text,/USERNAME/);
  assert.match(windows.text,/FullName/);
  assert.match(windows.text,/^@echo off\r\n/);
  if(process.platform!=='win32') for (const platform of ['linux','mac']) {
    const file=loginLauncher(platform,host,nonce);
    const result=spawnSync('/bin/sh',['-n'],{input:file.text});
    assert.equal(result.status,0);
  }
  let url;
  const enc = str=>Buffer.from(str).toString('base64');
  const win={location:{pathname:'/',search:'?project=p',hash:'#luojian-login='+nonce+'.'+enc('user')+'.'+enc('测试成员')},
    history:{replaceState:(_state,_title,path)=>{url=path;}}};
  assert.deepEqual(takeLoginFragment(win),{nonce,name:'测试成员'});
  assert.equal(url,'/?project=p');
  win.location.hash='#/page/p';
  assert.equal(takeLoginFragment(win),null);
});
test('desktop names require a direct same-origin loopback request and an interactive provider',async t=>{
  let calls=0;
  const dir=await mkdtemp(path.join(tmpdir(),'desktop-name-'));
  const app=await createApp({dataDir:dir,desktopNickname:()=>{calls++;return '测试姓名';}});
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  const host='127.0.0.1:'+app.port,origin='http://'+host;
  const request={method:'POST',socket:{remoteAddress:'127.0.0.1',localAddress:'127.0.0.1',localPort:app.port},
    headers:{host,origin,'x-luojian-local-profile':'1'}};
  for (const key of ['remoteAddress','localAddress']) assert.ok(!isLocalProfileRequest({...request,socket:{...request.socket,[key]:'192.168.0.22'}}));
  const query=async headers=>fetch(origin+'/api/local-profile',{method:'POST',headers});
  for (const headers of [{},{origin},{...request.headers,'X-Forwarded-For':'127.0.0.1'},{...request.headers,Via:'proxy'}]) {
    assert.equal((await (await query(headers)).json()).nickname,'');
  }
  assert.equal((await query({...request.headers,origin:'https://other.example.org'})).status,403);
  assert.equal(calls,0);
  const res=await query(request.headers);
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.deepEqual(await res.json(),{nickname:'测试姓名'});
  assert.equal(calls,1);
  assert.ok(!(await (await fetch(origin+'/api/v1/workspace')).text()).includes('测试姓名'));
});
