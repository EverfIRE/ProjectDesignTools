import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';

const win=process.platform==='win32';
async function scratch(t,cleanup) {
  const base=await mkdtemp(path.join(os.tmpdir(),'luojian service-'));
  if(cleanup)t.after(()=>cleanup(base));
  t.after(()=>rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
  return base;
}
// Use a disposable host directory and the named service SID, without modifying SCM.
function ps(cmd,env) {
  const code=`$ProgressPreference='SilentlyContinue';$ErrorActionPreference='Stop'
    $env:PSModulePath="$PSHOME\\Modules"
    [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    . .\\scripts\\service-runtime.ps1
    ${cmd}`;
  return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-OutputFormat','Text','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],
    {encoding:'utf8',windowsHide:true,stdio:'pipe',env:{...process.env,...env},timeout:30000}).trim();
}

test('Windows service uses its verified Node copy, reports the failing path and releases its data directory',{skip:!win},async t=>{
  const base=await scratch(t);
  const exe=path.join(base,'LuojianService.exe'),runtime=path.join(base,'node.exe');
  const config=path.join(base,'service.json'),logs=path.join(base,'logs'),log=path.join(logs,'service.log');
  const data=path.join(base,'test data');
  await mkdir(logs);await mkdir(data);
  execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),
    ['/nologo','/target:exe','/reference:System.Security.dll','/reference:System.ServiceProcess.dll','/reference:System.Web.Extensions.dll','/out:'+exe,path.resolve('scripts/LuojianService.cs')],{windowsHide:true});
  await writeFile(runtime,'outdated');
  const vars={LJ_FILE:runtime,LJ_NODE:process.execPath,LJ_LOG:log};
  ps(String.raw`$source=Find-LuojianNode $env:LJ_NODE
    Test-LuojianRelease (Get-Location).ProviderPath
    Sync-LuojianNode $source $env:LJ_FILE
    $mtime=[IO.File]::GetLastWriteTimeUtc($env:LJ_FILE)
    Sync-LuojianNode $source $env:LJ_FILE
    if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $env:LJ_FILE).Hash -or
        [IO.File]::GetLastWriteTimeUtc($env:LJ_FILE) -ne $mtime) { throw 'Runtime was not verified or an unchanged binary was replaced' }`,vars);
  const settings={Node:runtime,Root:process.cwd(),DataDir:data,NodeSource:'old user profile',HostSourceHash:'changed',Host:'127.0.0.1',Port:0,Lan:false,MaxClients:1024,ProjectClients:256};
  const missing=path.join(base,'absent');
  for(const [extra,reason] of [[{Node:missing},'Node.js executable'],[{Root:missing},'server entry'],[{DataDir:missing},'data directory']]){
    await writeFile(config,JSON.stringify({...settings,...extra}));
    const offset=(await readFile(log).catch(()=>Buffer.alloc(0))).length;
    const result=spawnSync(exe,['--probe'],{windowsHide:true,encoding:'utf8',timeout:15000});
    assert.equal(result.status,1);
    const output=ps('Show-LuojianStartError $env:LJ_LOG '+offset,vars);
    assert.ok(output.includes(reason)&&output.includes(missing),output);
    assert.equal(output.split('\n').length,1);
  }
  assert.equal((await readdir(base)).includes('absent'),false);
  await writeFile(config,JSON.stringify(settings));
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('WENSHU_')));
  execFileSync(exe,['--probe'],{windowsHide:true,timeout:40000,env});
  const logContents=await readFile(log,'utf8');
  assert.match(logContents,/Server listening, child PID/);
  assert.match(logContents,/Server stopped, exit code 0/);
  assert.equal((await readdir(data)).some(n=>n.endsWith('.lock')||n.startsWith('.service-check-')),false);
});

test('Windows service repair grants only service SID access to a restricted deployment and preserves its data',{skip:!win},async t=>{
  if(ps("if(Get-Service -Name LuojianWorkspace -ErrorAction SilentlyContinue){'installed'}")!=='installed')return t.skip('service SID unavailable');
  const base=await scratch(t);
  const root=path.join(base,'app'),host=path.join(base,'service'),data=path.join(base,'independent data');
  for(const [where,names] of [[root,['server/index.js','public/index.html','node_modules/ws/index.js','node_modules/ws/package.json','package.json','lan.config.json']],
      [host,['logs/service.log','node.exe','LuojianService.exe','service.json']],[data,['projects/keep.txt']]]){
    for(const name of names){const file=path.join(where,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,'keep');}
  }
  const env={LJ_ROOT:root,LJ_HOST:host,LJ_DATA:data};
  const result=ps(String.raw`
    $sid=[Security.Principal.NTAccount]::new('NT SERVICE\LuojianWorkspace').Translate([Security.Principal.SecurityIdentifier])
    $entry=Join-Path $env:LJ_ROOT 'server\index.js'
    $acl=Get-Acl -LiteralPath $entry
    $acl.SetAccessRuleProtection($true,$true)
    Set-Acl -LiteralPath $entry -AclObject $acl
    foreach ($n in 1..2) {Set-LuojianServiceAccess $env:LJ_ROOT $env:LJ_HOST $env:LJ_DATA}
    foreach ($item in @($entry,"$env:LJ_ROOT\public\index.html","$env:LJ_ROOT\node_modules\ws\index.js","$env:LJ_HOST\node.exe","$env:LJ_HOST\service.json","$env:LJ_HOST\logs\service.log","$env:LJ_DATA\projects\keep.txt")){
      $rules=@((Get-Acl -LiteralPath $item).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference -eq $sid -and $_.AccessControlType -eq 'Allow' })
      if (!$rules) {throw "Missing service SID grant: $item"}
      $modify=$item.EndsWith('.log') -or $item.EndsWith('.txt')
      if ($modify -ne [bool]($rules[0].FileSystemRights -band [Security.AccessControl.FileSystemRights]::WriteData)) {throw "Invalid rights: $item"}
    }
    'verified'`,env);
  assert.equal(result,'verified');
  assert.equal(await readFile(path.join(data,'projects','keep.txt'),'utf8'),'keep');
});

test('Windows WPS service configuration keeps the key out of administrator settings, output and child utilities',async()=>{
  const [script,service,installer,main,packaging]=await Promise.all([
    'scripts/configure-wps.ps1','scripts/LuojianService.cs','scripts/windows-service.ps1','server/index.js','scripts/package.mjs'
  ].map(file=>readFile(file,'utf8')));
  assert.match(script,/#Requires -RunAsAdministrator/);
  assert.match(script,/Read-Host 'WPS APPKEY' -AsSecureString/);
  assert.match(script,/SetAccessRuleProtection\(\$true,\$false\)/);
  assert.match(script,/FileSystemAccessRule\]::new\(\$sid,'Read','Allow'\)/);
  assert.match(script,/ProtectedData\]::Protect\(/);
  assert.match(script,/\[IO.File\]::Create\(\$stage,4096,\[IO.FileOptions\]::WriteThrough,\$acl\)/);
  assert.match(script,/\[IO.File\]::Replace\(\$stage,\$file,/);
  assert.doesNotMatch(script,/\$env:WENSHU_WPS|Start-Process|Write-(?:Output|Host).*\$(?:values|secret|plain)/i);
  assert.doesNotMatch(installer,/APP_SECRET|APPKEY/);
  assert.match(installer,/reference:System.Security.dll/);
  assert.match(service,/ProtectedData.Unprotect\(ciphertext, null, DataProtectionScope.LocalMachine\)/);
  assert.doesNotMatch(service,/Arguments = .*WPS|Log\(.*(?:values|ciphertext|plain)/);
  assert.match(main,/delete process.env.WENSHU_WPS_APP_SECRET;[\s\S]*await withLanSettings\(args\)/);
  assert.match(packaging,/runtimeScripts = new Set\(\[[^\]]*'scripts\/configure-wps.ps1'/);
});

test('Windows service rotates a restricted monitor key before launch and upgrades only the verified legacy console',async()=>{
  const [installer,runtime,launcher]=await Promise.all(['scripts/windows-service.ps1','scripts/service-runtime.ps1','manage-server.ps1'].map(file=>readFile(file,'utf8')));
  assert.match(installer,/Set-LuojianServiceAccess \$root \$base \$dataPath\s+New-LuojianMonitorKey \$base[\s\S]*\$service\.Start\(\)/);
  assert.match(runtime,/SetAccessRuleProtection\(\$true,\$false\)[\s\S]*WindowsIdentity\]::GetCurrent\(\)\.User[\s\S]*FileSystemAccessRule\]::new\(\$principal,'Read','Allow'\)/);
  assert.match(runtime,/\$old\.LinkType.*ReparsePoint/);
  assert.match(runtime,/RandomNumberGenerator\]::Create\(\)[\s\S]*\[byte\[\]\]::new\(32\)[\s\S]*FileMode\]::CreateNew[\s\S]*WriteThrough,\$acl\)[\s\S]*MoveFileEx\(\$stage,\$file,9\)/);
  assert.ok(launcher.startsWith('\uFEFF'));
  assert.match(launcher,/LocalAddress -ne '127\.0\.0\.1'/);
  assert.match(launcher,/\$target\.Handle[\s\S]*GetOwnerSid[\s\S]*\$item\.CommandLine -notmatch[\s\S]*Get-LuojianConsoleKey \$again[\s\S]*Get-LuojianConsoleListener\) -ne \$ownerId[\s\S]*\$target\.Kill\(\)/);
  assert.match(launcher,/\$identity\.protocol -in @\(2,3,4,5,6,7,8,9\)/);
  assert.match(launcher,/\$again\.protocol -in @\(2,3,4,5,6,7,8,9\)[\s\S]*\$state\.busy -isnot \[bool\] -or \$state\.busy[\s\S]*\$target\.Kill/);
  assert.match(launcher,/\$identity\.protocol -ne 10/);
  assert.doesNotMatch(launcher,/Stop-Process|taskkill/i);
});

test('protected monitor key has four authorized principals and rotates without inheriting old ACLs',{skip:!win},async t=>{
  if(ps("if(Get-Service -Name LuojianWorkspace -ErrorAction SilentlyContinue){'installed'}")!=='installed')return t.skip('service SID unavailable');
  // Delete through the disposable parent directory's DELETE_CHILD right.
  // Node's recursive rm also requests write access to the protected file.
  const base=await scratch(t,dir=>ps(String.raw`[IO.File]::Delete((Join-Path $env:LJ_HOST 'monitor.key'))`,{LJ_HOST:dir}));
  await writeFile(path.join(base,'monitor.key'),'old');
  const result=ps(String.raw`
    $sid=[Security.Principal.NTAccount]::new('NT SERVICE\LuojianWorkspace').Translate([Security.Principal.SecurityIdentifier])
    $allowed=@('S-1-5-18','S-1-5-32-544',$sid.Value,[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
    $file=Join-Path $env:LJ_HOST 'monitor.key'
    $previous='old'
    foreach ($n in 1..2) {
      New-LuojianMonitorKey $env:LJ_HOST
      $value=[IO.File]::ReadAllText($file)
      if ($value -cnotmatch '^[a-f0-9]{64}$' -or $value -ceq $previous) { throw 'Invalid key rotation' }
      $previous=$value
      $acl=Get-Acl -LiteralPath $file
      $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
      if (!$acl.AreAccessRulesProtected -or (Compare-Object ($allowed | Sort-Object -Unique) ($rules.IdentityReference.Value | Sort-Object -Unique))) { throw 'Invalid key principals' }
      foreach ($rule in $rules) {
        if ($rule.IdentityReference.Value -notin @('S-1-5-18','S-1-5-32-544') -and ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::WriteData)) { throw 'Excessive permissions' }
      }
    }
    'verified'`,{LJ_HOST:base});
  assert.equal(result,'verified');
  assert.deepEqual(await readdir(base),['monitor.key']);
});
