import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {clientCheck} from '../scripts/lan-check.mjs';
import {policyCommand,policyMessage} from '../scripts/lan-policy.mjs';
import {serverCheck} from '../scripts/package-lan-check.mjs';
const target={address:'10.128.33.180',subnet:'10.128.32.0/24',port:443};

test('Windows client uses only a strict HTTPS health check and records results without PS',()=>{
  const cmd=clientCheck('https://'+target.address);
  assert.match(cmd,/curl\.exe" -q --noproxy "10\.128\.33\.180"/);
  assert.match(cmd,/https:\/\/10\.128\.33\.180\/api\/v1\/health/);
  assert.ok(cmd.includes('netsh.exe" interface ipv4 show addresses'));
  assert.ok(cmd.includes('findstr.exe" /r /c:"10\\.128\\."'));
  assert.doesNotMatch(cmd,/powershell|ps1|--insecure|--location| --user| -k\b| -L\b|--cookie|ExecutionPolicy/i);
  for(const mark of ['[TCP_TIMEOUT]','[TLS_TRUST]','[HTTPS_OK]','[SERVICE_ERROR]','[NO_CURL]','notepad.exe'])assert.ok(cmd.includes(mark));
  for(const bad of ['https://127.0.0.1','https://10.1.1.1/?a','http://10.1.1.1','https://x.test&whoami','https://x.test:%port%'])assert.throws(()=>clientCheck(bad));
});

test('server package is read only by default, uses the chosen scope and preserves other rules',()=>{
  assert.doesNotMatch(policyCommand(target),/New-NetFirewall|Remove-NetFirewall/);
  for(const action of ['check','allow','revoke']){
    const cmd=serverCheck({...target,action});
    assert.doesNotMatch(cmd,/\.ps1|ExecutionPolicy|Bypass|Set-NetFirewallProfile/i);
    assert.ok(cmd.split('\r\n').every(l=>l.length<8000));
    if(action!=='check')assert.match(cmd,/choice\.exe[\s\S]*goto cancelled/);
  }
  for(const patch of [{action:'remove'},{port:3213},{subnet:'10.128.32.0/8'},{address:"10.128.33.180';"},{subnet:'8.8.8.0/24'}])assert.throws(()=>policyCommand({...target,...patch}));
  assert.match(policyMessage('[FAILED] POLICY_BLOCK\r\n'),/组策略/);
});

const shell=process.env.LUOJIAN_TEST_PWSH||(process.platform==='win32'?'powershell.exe':null);
test('mock Windows management command checks policy, verifies service before changing one rule and sees active store', {skip:!shell},async()=>{
 const setup=String.raw`
   $env:ProgramFiles=$PWD.Path
   function Get-NetIPAddress { [pscustomobject]@{InterfaceIndex=3;PrefixLength=22} }
   function Get-NetConnectionProfile { [pscustomobject]@{NetworkCategory='Private'} }
   function Find-NetRoute {param($RemoteIPAddress)
     if ($RemoteIPAddress -ne '10.128.32.1') {throw 'wrong route sample'}
     if (!$route) {throw 'unknown route'}
     [pscustomobject]@{IPAddress='10.128.33.180';InterfaceIndex=3}
     [pscustomobject]@{DestinationPrefix='10.128.32.0/22';NextHop='0.0.0.0';InterfaceIndex=$route}
   }
   function Get-NetFirewallProfile { [pscustomobject]@{Enabled='True';AllowLocalFirewallRules=$local;AllowInboundRules='True'} }
   function Get-CimInstance {param($ClassName,$Filter)
     if ($ClassName -eq 'Win32_Service') {[pscustomobject]@{ProcessId=45;State='Running';PathName=(Join-Path $base 'LuojianService.exe')}}
     else {[pscustomobject]@{ParentProcessId=45;Name='node.exe';ExecutablePath=$node}}
   }
   function Get-NetTCPConnection { [pscustomobject]@{OwningProcess=3;LocalAddress='0.0.0.0'} }
   function Get-NetFirewallRule {[CmdletBinding()]param($Name,$PolicyStore)
     if (!$global:saved) {Write-Error -Category ObjectNotFound -Message 'missing'}
     if ($Name -ne 'LuojianWorkspace-HTTPS-10.128.33.180-443-From-10.128.32.0-24') {throw 'wrong name'}
     $global:saved
   }
   function Get-NetFirewallAddressFilter {process {$_}}
   function Get-NetFirewallPortFilter {process {$_}}
   function Get-NetFirewallApplicationFilter {process {$_}}
   function New-NetFirewallRule {
     param($Name,$DisplayName,$Program,$Direction,$Action,$Enabled,$Profile,$Protocol,$LocalPort,$LocalAddress,$RemoteAddress,$PolicyStore)
     if ($global:saved -or $PolicyStore -ne 'PersistentStore') {throw 'invalid change'}
     $global:saved=[pscustomobject]@{Enabled=$Enabled;Profile=($Profile -join ',');Direction=$Direction;Action=$Action;Program=$Program;LocalPort=$LocalPort;Protocol=$Protocol;LocalAddress=$LocalAddress;RemoteAddress=$RemoteAddress}
   }
   function Remove-NetFirewallRule {param($Name,$PolicyStore,$Confirm) $global:saved=$null}
 `;
 const cmd=action=>policyCommand({...target,action})
  .replace(/\$cfg=\[IO.File\][^;]+;/,"$cfg=[pscustomobject]@{Host='0.0.0.0';Node=$node;Port=3210};")
  .replaceAll('exit 1','return').replaceAll('exit 0','return');
 const script=setup+"\n$local='False'\n& {"+cmd('allow')+"}\n$local='True'\n$route=3\n"+['check','allow','allow','check','revoke','check'].map(action=>'& {'+cmd(action)+'}').join('\n')+"\n$route=7\n& {"+cmd('check')+"}";
 const result=await new Promise((resolve,reject)=>{
  const proc=execFile(shell,['-NoProfile','-NonInteractive','-Command','& ([scriptblock]::Create([Console]::In.ReadToEnd()))'],{timeout:25000},(err,out)=>err?reject(err):resolve(out));
  proc.stdin.end(script);
 });
 assert.deepEqual(result.match(/\[FAILED\] [^\r\n]+|\[(?:RULE_OK|REVOKED|CREATED|EXISTS)\]/g),
  ['[FAILED] POLICY_BLOCK','[FAILED] MISSING','[CREATED]','[RULE_OK]','[EXISTS]','[RULE_OK]','[RULE_OK]','[REVOKED]','[FAILED] MISSING','[FAILED] MISSING']);
 assert.ok(result.includes('[ADAPTER] 10.128.33.180/22 Private'));
 assert.ok(result.includes('[POLICY] enabled=True localRules=True inboundRules=True'));
 assert.ok(result.includes('[RETURN_ROUTE_UNKNOWN]'));
 for(const same of ['True','False'])assert.ok(result.includes('[RETURN_ROUTE_SAMPLE] 10.128.32.0/22 via=0.0.0.0 sameAdapter='+same));
});
