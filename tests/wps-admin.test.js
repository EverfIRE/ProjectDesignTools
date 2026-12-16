import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { WpsAdminError, readWpsSettings, saveWpsSettings, validateWpsSettings } from '../scripts/wps-admin.mjs';

const version = 'a'.repeat(64);
const fields = {
  appId:'test-app', redirectUri:'https://intranet.example:3210/api/auth/wps/callback',
  directory:true, companyId:'测试单位', rootDepartmentId:'root-1', mailbox:true,
};
const save = {action:'save',version:'',...fields,appSecret:'dummy-secret'};
const ready = {configured:true,version,...fields};
const empty = {configured:false,version:'',unreadable:false,appId:'',redirectUri:'',directory:false,companyId:'',rootDepartmentId:'',mailbox:false};

test('WPS settings read never returns secret material, even on damaged records',async()=>{
  assert.deepEqual(await readWpsSettings(request=>{
    assert.deepEqual(request,{action:'read'});
    return {configured:false,version:''};
  }),empty);
  assert.deepEqual(await readWpsSettings(()=>({...ready,APP_SECRET:'dummy-secret',appSecret:'dummy-secret',restarted:true})),{...ready,unreadable:false});
  for(const state of [{...ready,unreadable:true},{...ready,redirectUri:'damaged'}]){
    assert.deepEqual(await readWpsSettings(()=>state),{...empty,configured:true,version,unreadable:true});
  }
});

test('WPS writes validate callbacks, versions, secret and directory fields before elevation',async()=>{
  for(const redirectUri of ['https://example.com','https://user:pass@example.com/api/auth/wps/callback',
    fields.redirectUri+'?appId=x',fields.redirectUri+'#',fields.redirectUri+'/',fields.redirectUri.replace('3210','65536'),
    fields.redirectUri.replace('intranet','intra\nnet'),fields.redirectUri.replace('https:','file:')]){
    assert.throws(()=>validateWpsSettings({...save,redirectUri}),WpsAdminError);
  }
  let calls=0;
  for(const patch of [{appSecret:''},{appSecret:' key'},{appSecret:'x\ny'},{version:null},{version:'invalid'},
    {directory:'true'},{directory:false},{companyId:''},{rootDepartmentId:'0'},{rootDepartmentId:'../'},
    {mailbox:1},{appId:'invalid/id'},{confirmAppChange:1},{other:'extra'},{action:'remove',version},{action:'read'}]){
    await assert.rejects(saveWpsSettings({...save,...patch},()=>++calls),WpsAdminError);
  }
  assert.equal(calls,0);
  assert.throws(()=>validateWpsSettings({action:'remove',version:''}),WpsAdminError);
});

test('WPS writes support initial configuration, retaining a key, clearing directory fields and removing settings',async()=>{
  assert.deepEqual(await saveWpsSettings(save,request=>{
    assert.deepEqual(request,{...save,confirmAppChange:false});
    return {...ready,restarted:true,APP_SECRET:request.appSecret};
  }),{...ready,restarted:true,unreadable:false});
  const changed = {...save,version,appSecret:'',directory:false,mailbox:false};
  const state = {...empty,configured:true,version:'b'.repeat(64),appId:fields.appId,redirectUri:fields.redirectUri,restarted:false};
  assert.deepEqual(await saveWpsSettings(changed,request=>{
    assert.deepEqual(request,{...changed,companyId:'',rootDepartmentId:'',confirmAppChange:false});
    return state;
  }),state);
  const remove={action:'remove',version};
  assert.deepEqual(await saveWpsSettings(remove,request=>{
    assert.deepEqual(request,remove);
    return {configured:false,version:'',restarted:true};
  }),{...empty,restarted:true});
});

test('WPS bridge masks unexpected output and refuses to report unverified writes',async()=>{
  for(const [code,pattern] of [['stale',/重新读取/],['changed',/变更/],['secret',/密钥/],['damaged',/无法读取/],['restart',/重启未确认/],['__proto__',/无法确认/],['dummy-secret',/无法确认/]]){
    await assert.rejects(saveWpsSettings(save,()=>({error:code})),pattern);
  }
  await assert.rejects(readWpsSettings(()=>{throw new Error('dummy-secret');}),/无法确认/);
  for(const result of [null,{},ready,{...ready,appId:'other',restarted:true},{...empty,restarted:true}]){
    await assert.rejects(saveWpsSettings(save,()=>result),/无法确认/);
  }
  await assert.rejects(saveWpsSettings({action:'remove',version},()=>({...ready,restarted:true})),/无法确认/);
});

test('Windows WPS management uses protected transport, DPAPI, stale checks and conditional restart',()=>{
  const read=name=>readFileSync(new URL('../scripts/'+name,import.meta.url),'utf8');
  const node=read('wps-admin.mjs'), bridge=read('wps-admin.ps1'), cli=read('configure-wps.ps1');
  assert.match(node,/child\.stdin\?\.end/);
  assert.doesNotMatch(node,/execFile\(exe,\[.*(?:input|appSecret)/);
  assert.match(bridge,/\[Console\]::ReadLine\(\)/);
  assert.match(bridge,/GetNamedPipeClientProcessId.*\$peer -ne \$child.Id/);
  assert.match(bridge,/S-1-5-32-544.*FullControl.*Allow/);
  assert.match(bridge,/S-1-5-2'.*FullControl.*Deny/);
  assert.match(bridge,/Identification'/);
  assert.doesNotMatch(bridge,/\$params = .*\$(?:frame|wpsRequest)/);
  assert.match(bridge,/wps-admin\.lock/);
  assert.match(bridge,/if \(\$state -eq 'Running'\)[\s\S]*-Action Restart/);
  assert.match(cli,/\$version -cne \$wpsRequest.version/);
  assert.match(cli,/\$wpsRequest.confirmAppChange -isnot \[bool\]/);
  assert.match(cli,/\$appId -cne \$previous.APP_ID.*throw 'secret'/);
  assert.match(cli,/ProtectedData\]::Protect/);
  assert.match(cli,/Read-Host 'WPS APPKEY' -AsSecureString/);
});
