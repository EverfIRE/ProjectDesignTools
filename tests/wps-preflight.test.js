import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('../scripts/wps-preflight.mjs',import.meta.url));
const config={WENSHU_WPS_APP_ID:'sample',WENSHU_WPS_APP_SECRET:'secret-fixture',WENSHU_WPS_REDIRECT_URI:'https://test.example/api/auth/wps/callback'};
const run=(env,...args)=>promisify(execFile)(process.execPath,[cli,...args],{env});

test('WPS deployment preflight validates the environment without publishing any secret',async()=>{
 const local=await run(config);
 assert.match(local.stdout,/test\.example/);
 const domain=await run({...config,WENSHU_PUBLIC_URL:'https://team.example:9443',WENSHU_WPS_REDIRECT_URI:'https://192.168.1.20/api/auth/wps/callback'});
 assert.match(domain.stdout,/team\.example:9443/);
 assert.doesNotMatch(domain.stdout,/192\.168|secret-fixture/);
 assert.doesNotMatch(local.stdout+local.stderr,/secret-fixture/);
 for(const env of [{},{...config,WENSHU_WPS_REDIRECT_URI:'https://test.example/wrong'}]){
  await assert.rejects(run(env),error=>error.code===1&&!error.stderr.includes('secret-fixture'));
 }
});

test('WPS service preflight only requests anonymous status and never follows a redirect',async t=>{
 const requests=[];
 let mode='ok';
 const server=createServer((req,res)=>{
  requests.push([req.url,req.headers.authorization,req.headers.cookie]);
  if(mode==='redirect')res.writeHead(302,{location:'/other'});
  else res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({available:mode==='ok',authenticated:false,message:'private-response'}));
 });
 server.listen(0,'127.0.0.1');
 t.after(()=>server.close());
 await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const live=await run({},origin);
 assert.match(live.stdout,/启用 WPS/);
 for(mode of ['disabled','redirect']){
  await assert.rejects(run(config,origin),error=>error.code===1&&!/secret-fixture|private-response/.test(error.stderr));
 }
 assert.deepEqual(requests,Array(3).fill(['/api/auth/wps/status',undefined,undefined]));
});

test('preflight catches incomplete contact settings and invalid department identifiers offline',async()=>{
 const env={...config,WENSHU_WPS_DIRECTORY_COMPANY_ID:'company',WENSHU_WPS_ENTERPRISE_CONTACTS:'1'};
 const valid={...env,WENSHU_WPS_DIRECTORY_ROOT_ID:'dept_123'};
 assert.match((await run(valid)).stdout,/企业通讯录配置格式有效/);
 for(const input of [env,{...env,WENSHU_WPS_DIRECTORY_ROOT_ID:'0'},{...valid,WENSHU_WPS_DIRECTORY_MAILBOX:'true'}])
  await assert.rejects(run(input),error=>error.code===1 && !error.stderr.includes(config.WENSHU_WPS_APP_SECRET));
});
