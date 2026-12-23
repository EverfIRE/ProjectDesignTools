import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {pathCheck,pathQuery} from '../scripts/lan-path-check.mjs';

const target={address:'172.21.33.180',client:'172.21.32.10',port:443};

test('path kits use one fixed HTTPS check on the client and no outgoing request from the server',()=>{
  assert.throws(()=>pathQuery('unknown',target));
  assert.throws(()=>pathCheck('client',{...target,client:'invalid'}),/IPv4/);
  assert.ok(pathCheck('client',{...target,port:9443}).includes('https://172.21.33.180:9443/api/v1/health'));
  for(const role of ['server','client']){
    const cmd=pathCheck(role,target);
    assert.ok(cmd.includes(pathQuery(role,target)));
    assert.doesNotMatch(cmd,/\.ps1|ExecutionPolicy|Bypass|pktmon|--insecure|--location|--user|--cookie|(?:set|add|new|remove)-net|\bping(?:\.exe)?\b|\btracert\b|\b(?:add|delete|change) route\b/i);
    assert.ok(cmd.split('\r\n').every(line=>line.length<7900&&!line.includes('\n')));
    for(const [,label] of cmd.matchAll(/\bgoto (\w+)/gi))assert.ok(cmd.includes('\r\n:'+label+'\r\n'),label);
    assert.equal((cmd.match(/notepad\.exe/g)||[]).length,1);
    assert.match(cmd,/route\.exe" print -4/);
    assert.match(cmd,/\[FALLBACK\]/);
    assert.match(cmd,/\[ARP_UNKNOWN\]/);
    assert.equal((cmd.match(/curl\.exe" -q/g)??[]).length,role==='server'?0:1);
    if(role==='server'){
      assert.doesNotMatch(cmd,/curl|https?:\/\//i);
      assert.ok(cmd.includes('arp.exe" -a 172.21.32.10 -N 172.21.33.180'));
    }else{
      assert.ok(cmd.includes('--noproxy "172.21.33.180"'));
      assert.ok(cmd.includes('https://172.21.33.180/api/v1/health'));
      assert.ok(cmd.includes('arp.exe" -a 172.21.33.180 -N 172.21.32.10'));
      assert.ok(cmd.indexOf(':done\r\n')>cmd.indexOf('[TCP_TIMEOUT]'));
    }
  }
});

const ps=process.env.LUOJIAN_TEST_PWSH||(process.platform==='win32'?'powershell.exe':null);
test('Windows route and ARP output distinguish two endpoints, virtual interfaces, gateways, cache state and unavailable data',{skip:!ps},async()=>{
 const mock=String.raw`
 function Get-NetIPAddress {param($AddressFamily,$IPAddress)
   if ($IPAddress -ne $localIP -or $AddressFamily -ne 'IPv4') {throw 'address mismatch'}
   [pscustomobject]@{IPAddress=$IPAddress;InterfaceIndex=7;AddressState=$addressState;PrefixLength=22}
 }
 function Find-NetRoute {param($RemoteIPAddress)
   if ($RemoteIPAddress -ne $remoteIP -or $missing) {throw 'no route'}
   [pscustomobject]@{IPAddress=$src;InterfaceIndex=$iface}
   [pscustomobject]@{DestinationPrefix=$prefix;NextHop=$hop;InterfaceIndex=$iface}
 }
 function Get-NetNeighbor {[CmdletBinding()]param($AddressFamily,$InterfaceIndex,$IPAddress)
   if($InterfaceIndex -ne 7 -or $IPAddress -ne $remoteIP -or $AddressFamily -ne 'IPv4'){throw 'wrong peer'}
   if ($state -eq 'Absent') {Write-Error -Category ObjectNotFound -Message 'not cached'}
   if ($state -eq 'Denied') {throw 'not allowed'}
   [pscustomobject]@{State=$state;LinkLayerAddress='must-not-print'}
 }
 `;
 const scenarios=[
   ['client','Reachable',/\[ROUTE\] to=172\.21\.33\.180 prefix=172\.21\.32\.0\/22 via=0\.0\.0\.0 if=7 source=172\.21\.32\.10.*\[ON_LINK\].*state=Reachable/s],
   ['server','Stale',/\[ROUTE\] to=172\.21\.32\.10 .*source=172\.21\.33\.180.*\[ON_LINK\].*state=Stale/s],
   ['client','Incomplete',/\[ON_LINK\].*\[UNRESOLVED\]/s],
   ['server','Unreachable',/\[ON_LINK\].*\[UNRESOLVED\]/s],
   ['client','Absent',/\[OTHER_PATH\].*\[NEIGHBOR_ABSENT\]/s,"$iface=18; $src='192.168.1.11'; $prefix='172.21.33.0/24'"],
   ['server','Reachable',/\[VIA_GATEWAY\]/,"$hop='172.21.32.1'"],
   ['server','Denied',/\[ROUTE_UNKNOWN\].*\[NEIGHBOR_UNKNOWN\]/s,'$missing=$true'],
   ['client','Stale',/\[CHECK_ADAPTER\]/,"$addressState='Duplicate'"],
 ];
 const script=mock+scenarios.map(([role,state,,extra=''])=>{
   const [here,peer]=role==='server'?['172.21.33.180','172.21.32.10']:['172.21.32.10','172.21.33.180'];
   return "\n& { $localIP='"+here+"'; $remoteIP='"+peer+"'; $src=$localIP; $iface=7; $missing=$false; $hop='0.0.0.0'; $prefix='172.21.32.0/22'; $addressState='Preferred'; $state='"+state+"'; "+extra+"\n"+pathQuery(role,target)+" }";
 }).join('\n');
 const output=await new Promise((resolve,reject)=>{
   const child=execFile(ps,['-NoProfile','-NonInteractive','-Command','& ([scriptblock]::Create([Console]::In.ReadToEnd()))'],{timeout:25000},(err,out)=>err?reject(err):resolve(out));
   child.stdin.end(script);
 });
 assert.doesNotMatch(output,/must-not-print|\[LOCAL_UNKNOWN\]/);
 const pieces=output.trim().split('[PATH_CHECKED]');
 assert.equal(pieces.length,scenarios.length+1,output);
 scenarios.forEach(([role,state,pattern],i)=>{
   assert.match(pieces[i],pattern);
   if(!['Incomplete','Unreachable'].includes(state))assert.doesNotMatch(pieces[i],/\[UNRESOLVED\]/);
   if(i>=4&&i<=6)assert.doesNotMatch(pieces[i],/\[ON_LINK\]/);
 });
});
