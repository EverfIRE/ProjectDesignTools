import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:https';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import tls from 'node:tls';
import {loadServerTls} from '../server/local-tls.js';

const entry=fileURLToPath(new URL('../third-party/luojian-mcp/dist/server.cjs',import.meta.url));
const secret=()=>randomBytes(32).toString('base64url');
const options={timeout:35000,skip:typeof tls.setDefaultCACertificates!=='function'};

async function fixture(t){
  const home=await mkdtemp(join(tmpdir(),'mcp-browser-client-'));
  const {caPath,options}=await loadServerTls(home,'127.0.0.1',{});
  const configRoot=join(home,'.config','luojian-mcp'),grants=join(configRoot,'grants');
  const traces=[],children=[],requests=[];
  const projectId='PDEMO',token=secret(),grant=secret(),privateError=secret();
  const state={mode:'protected',nickname:'小陈',poll:'approved',resume:200,role:'editor',readExpired:false,verifiers:[]};
  const server=createServer(options,async(req,res)=>{
    const json=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
    let raw='';
    for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):{};
    requests.push({path:req.url,headers:req.headers,body});
    const session={project:{id:projectId,revision:23,name:'工程'},role:state.role,token,nickname:state.nickname,...(state.mode==='wps'&&{authProvider:'wps'})};
    if(req.url.endsWith('/access'))return json({access:{mode:state.mode}});
    if(req.url.endsWith('/join'))return json(session);
    if(req.url.endsWith('/start')){
      state.challenge=body.challenge;
      state.requestId=secret();
      return json({requestId:state.requestId,expiresAt:Date.now()+300000});
    }
    if(req.url.endsWith('/poll')){
      state.verifiers.push(body.verifier);
      if(body.requestId!==state.requestId||createHash('sha256').update(body.verifier).digest('base64url')!==state.challenge)return json({},400);
      if(state.poll==='denied')return json({message:privateError},403);
      return json(state.poll==='pending'?{state:'pending'}:{state:'approved',grant,...session,access:{note:grant+' '+body.verifier}});
    }
    if(req.url.endsWith('/resume')){
      if(body.grant!==grant)return json({},400);
      if(state.resume!==200)return json({code:'MCP_LOGIN_REQUIRED',message:privateError},state.resume);
      return json(session);
    }
    if(req.url.endsWith('/revoke'))return json({ok:true});
    if(req.url.endsWith('/actions')&&body.dryRun)return json({dryRun:true,revision:23});
    if(req.url.endsWith('/actions')||state.readExpired){
      state.readExpired=false;
      return json({code:'AUTH_REQUIRED'},401);
    }
    return json(session);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='https://127.0.0.1:'+server.address().port;
  const other=createServer(options,server.listeners('request')[0]);
  other.listen(0,'127.0.0.1');
  await once(other,'listening');
  const otherUrl='https://127.0.0.1:'+other.address().port;
  async function connect(extra={}){
    const config=join(home,'profile-'+children.length+'.json');
    await writeFile(config,JSON.stringify({url,caFile:caPath,...extra}));
    const child=spawn(process.execPath,[entry],{cwd:home,env:{HOME:home,USERPROFILE:home,TMPDIR:home,TEMP:home,TMP:home,
      LUOJIAN_CONFIG:config,LUOJIAN_MCP_BROWSER:'manual',...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});
    const closed=once(child,'close');
    children.push(async()=>{child.kill();await closed;});
    child.stderr.on('data',bytes=>traces.push(bytes.toString()));
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
    let counter=0;
    const send=payload=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...payload})+'\n');
    const rpc=async(method,params)=>{
      const id=++counter;
      send({method,id,params});
      while(true){
        const {done,value}=await lines.next();
        assert.equal(done,false);
        traces.push(value);
        const message=JSON.parse(value);
        if(message.method?.startsWith('notifications/'))continue;
        assert.equal(message.id,id);
        assert.equal(message.error,undefined);
        return message.result;
      }
    };
    await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}});
    send({method:'notifications/initialized'});
    return async(name='join_project',args={projectId},error)=>{
      const result=await rpc('tools/call',{name,arguments:args});
      const data=JSON.parse(result.content[0].text);
      assert.equal(Boolean(result.isError),!!error,name+' '+(data.code||''));
      if(error)assert.equal(data.code,error);
      return data;
    };
  }
  t.after(async()=>{
    await Promise.all(children.map(stop=>stop()));
    await Promise.all([server,other].map(s=>new Promise(resolve=>s.close(resolve))));
    await rm(home,{recursive:true,force:true});
    for(const value of [grant,token,privateError,...state.verifiers])assert.ok(!traces.join('').includes(value),'secret leaked to stdio');
    for(const item of requests){
      assert.equal(item.headers['x-luojian-client'],'mcp');
      if(item.path.startsWith('/api/mcp-login/')){
        assert.equal(item.headers.cookie,undefined);
        assert.equal(item.headers.authorization,undefined);
      }
    }
  });
  return {connect,state,url,otherUrl,grants,grant,requests,projectId,token};
}

test('stdio grant is isolated by role and origin, resumes reads but never replays writes',options,async t=>{
  const {connect,state,url,otherUrl,grants,grant,requests,projectId,token}=await fixture(t);
  const first=await connect();
  const pending=await first('join_project',undefined,'MCP_LOGIN_PENDING');
  assert.equal(pending.loginUrl,url+'/mcp-login.html#'+state.requestId);
  state.poll='pending';
  assert.equal((await first('join_project',undefined,'MCP_LOGIN_PENDING')).loginUrl,pending.loginUrl);
  state.poll='approved';
  assert.equal((await first()).revision,23);
  const names=await readdir(grants);
  assert.equal(names.length,1);
  const file=join(grants,names[0]),bytes=await readFile(file,'utf8');
  assert.ok(!bytes.includes(token));
  if(process.platform==='win32')assert.ok(!bytes.includes(grant));
  else{
    assert.equal((await stat(grants)).mode&0o777,0o700);
    assert.equal((await stat(file)).mode&0o777,0o600);
    assert.ok(bytes===grant);
  }
  const second=await connect({fileRoot:grants});
  assert.equal((await second()).role,'editor');
  assert.equal(requests.at(-1).path,'/api/mcp-login/resume');
  await second('prepare_import',{file:names[0]},'INVALID_FILE_ROOT');
  state.readExpired=true;
  assert.equal((await second('read_project')).revision,23);
  assert.equal(requests.at(-2).path,'/api/mcp-login/resume');
  await second('apply_changes',{projectId,expectedRevision:23,requestId:'try_once',action:'project.rename',args:{name:'新名'}},'JOIN_REQUIRED');
  assert.equal(requests.filter(r=>r.path.endsWith('/actions')).length,1);
  assert.ok(requests.at(-1).path.endsWith('/actions'));
  const other=await connect({url:otherUrl});
  let index=requests.length;
  await other('join_project',undefined,'MCP_LOGIN_PENDING');
  assert.deepEqual(requests.slice(index).map(r=>r.path.split('/').at(-1)),['access','start']);
  index=requests.length;
  await second('join_project',{projectId:'Pother'},'MCP_LOGIN_PENDING');
  assert.deepEqual(requests.slice(index).map(r=>r.path.split('/').at(-1)),['access','start']);
  const reader=await connect({role:'reader'});
  await reader('join_project',undefined,'MCP_LOGIN_PENDING');
  assert.equal(requests.at(-1).body.role,'reader');
  await reader('join_project',undefined,'MCP_SESSION');
  assert.deepEqual(await readdir(grants),names);
  state.resume=503;
  await second('join_project',undefined,'MCP_LOGIN_FAILED');
  assert.deepEqual(await readdir(grants),names);
  state.resume=200;
  assert.equal((await second('logout_project')).grantRemoved,true);
  assert.equal(requests.at(-1).path,'/api/mcp-login/revoke');
  assert.deepEqual(await readdir(grants),[]);
});

test('stdio reopens approval only on invalid grant and never passes login errors to tools',options,async t=>{
  const {connect,state,grants,requests}=await fixture(t);
  const call=await connect();
  state.mode='wps';
  await call('join_project',undefined,'MCP_LOGIN_PENDING');
  state.poll='denied';
  await call('join_project',undefined,'MCP_LOGIN_DENIED');
  state.poll='approved';
  await call('join_project',undefined,'MCP_LOGIN_PENDING');
  await call();
  state.resume=401;
  await call('join_project',undefined,'MCP_LOGIN_PENDING');
  assert.deepEqual(await readdir(grants),[]);
  assert.deepEqual(requests.slice(-3).map(r=>r.path.split('/').at(-1)),['resume','access','start']);
  await call('logout_project');
  state.mode='open';
  await call();
  assert.ok(requests.at(-1).path.endsWith('/join'));
});

test('verified WPS login without a profile nickname keeps its provider and never bypasses a reader restriction',options,async t=>{
  const {connect,state,projectId,requests}=await fixture(t);
  state.mode='wps';
  state.nickname=undefined;
  const editor=await connect();
  await editor('join_project',undefined,'MCP_LOGIN_PENDING');
  const approved=await editor();
  assert.equal(approved.authProvider,'wps');
  assert.equal(approved.nickname,undefined);
  const edit={projectId,expectedRevision:23,requestId:'check',action:'project.rename',args:{name:'审核'}};
  assert.equal((await editor('preview_changes',edit)).dryRun,true);
  const resumed=await connect();
  assert.equal((await resumed()).authProvider,'wps');
  assert.equal((await resumed('preview_changes',edit)).dryRun,true);
  state.role='reader';
  const reader=await connect({role:'reader'});
  await reader('join_project',undefined,'MCP_LOGIN_PENDING');
  assert.equal((await reader()).role,'reader');
  const count=requests.length;
  await reader('preview_changes',edit,'READ_ONLY');
  assert.equal(requests.length,count);
});
