import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, mkdir, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const load = name => readFile(new URL('../scripts/' + name, import.meta.url), 'utf8');
const diagnostic = await load('diagnose-lan.ps1');
const allow = await load('allow-lan.ps1');

test('server diagnostics inspect 443 separately, emit a manual command only for a verified local listener, and never change rules', () => {
  assert.match(diagnostic, /if \(\$uri\.Port -ne 443\) \{Check-LuojianServerPort 443 \$Address\}/);
  assert.match(diagnostic, /\$Port -eq 443 -and \$listening\.Count -eq 1/);
  assert.match(diagnostic, /-PolicyStore ActiveStore -ErrorAction Stop/);
  assert.match(diagnostic, /'FW_UNKNOWN'[\s\S]+?return[\s\S]+?'FW_MISSING'[\s\S]+?\$serviceOwner -and \$category -in @\('Private','DomainAuthenticated'\)[\s\S]+?'FW_COMMAND'/);
  assert.match(diagnostic, /[.]\\scripts\\allow-lan.ps1 -Address '\$BindAddress' -Port 443 -Confirm/);
  assert.doesNotMatch(diagnostic, /\b(?:Set|New|Remove|Enable|Disable)-Net\w+|Start-Process|Invoke-Expression|Add-Content/i);
  for (const source of [diagnostic, allow]) {
    assert.match(source, /\.ParentProcessId -eq \$svc\.ProcessId|\.ParentProcessId -ne \$svc\.ProcessId/);
    assert.match(source, /\.ExecutablePath -i(?:eq|ne) \$(?:expected|settings\.Node)/);
    assert.match(source, /@\('Domain,Private','Private,Domain'\)/);
    assert.match(source, /\.RemoteAddress\)" -eq 'LocalSubnet'/);
  }
});

test('the opt-in rule stays local to the verified service, selected IPv4, TCP port, subnet and private or domain network', () => {
  assert.match(allow, /\$settings\.Node -ine \(Join-Path \$folder 'node.exe'\)/);
  assert.match(allow, /LocalAddress -in @\('0.0.0.0',\$Address\)/);
  assert.match(allow, /\$listeners\.Count -ne 1\) \{throw/);
  assert.match(allow, /\$nic\.Count -ne 1[\s\S]+?\$netProfile\.Count -ne 1/);
  assert.match(allow, /\$PSCmdlet\.ShouldProcess[\s\S]+?New-NetFirewallRule .+ -Program \$settings.Node -Direction Inbound -Action Allow -Enabled True -Profile Private,Domain -Protocol TCP -LocalPort \$Port -LocalAddress \$Address -RemoteAddress LocalSubnet/);
  assert.doesNotMatch(allow, /(?:Set|Remove)-NetFirewallRule|-Profile (?:Public|Any)|-RemoteAddress Any/i);
});

test('DuckDNS diagnostics distinguish system TLS trust from the built-in CA without bypassing certificate checks', () => {
  assert.match(diagnostic, /\$duckDomain=\$Server -and \$uri.Port -eq 443 -and \$domain -like '\*\.duckdns\.org'/);
  assert.match(diagnostic, /\$duckDomain -and \$main.Code -eq 'TLS_CA'/);
  assert.match(diagnostic, /\$duckDomain -and \$main.Code -eq 'IP_OK'[\s\S]+?'TLS_LOCAL_CA'/);
  assert.match(diagnostic, /ConnectAsync\(\$BindAddress,443\)[\s\S]+?SslStream\]::new\(\$client.GetStream\(\),\$false\)[\s\S]+?AuthenticateAsClientAsync\(\$Name\)/);
  assert.match(diagnostic, /'TLS_SYSTEM_OK'/);
  assert.doesNotMatch(diagnostic, /ValidationCallback|CertificatePolicy|TrustAll|Import-Certificate/i);
});

test('mock Windows networking verifies both 443 bindings and suppresses misleading firewall actions', {skip:process.platform !== 'win32'&&!process.env.LUOJIAN_TEST_PWSH}, async t => {
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), 'luojian-win443-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  await mkdir(path.join(dir, 'scripts'));
  await mkdir(path.join(dir, 'LuojianWorkspaceService'));
  await writeFile(path.join(dir,'scripts','allow-lan.ps1'), allow);
  await writeFile(path.join(dir,'scripts','diagnose-lan.ps1'), diagnostic);
  // Do not load a live configuration, invoke a real network probe or edit firewall policy.
  await writeFile(path.join(dir,'scripts','lan-target.ps1'), "$uri=[Uri]'https://intranet.example:3210'\n$root=Split-Path -Parent $PSScriptRoot\n");
  await writeFile(path.join(dir,'LuojianWorkspaceService','service.json'), JSON.stringify({
    Host:'0.0.0.0', Root:dir, Node:path.join(dir,'LuojianWorkspaceService','node.exe'), Port:3210,
  }));
  const script = String.raw`
    $ErrorActionPreference='Stop'
    $env:ProgramFiles=$PWD.Path
    $addr='192.168.10.12'
    $folder=Join-Path $PWD.Path 'LuojianWorkspaceService'
    function Get-NetIPAddress { [pscustomobject]@{InterfaceIndex=5;PrefixLength=24} }
    function Get-NetConnectionProfile { [pscustomobject]@{NetworkCategory=$networkType} }
    function Get-NetTCPConnection {
      param($State,$LocalPort)
      if ($LocalPort -eq 443) {
        foreach ($bind in $binding) {[pscustomobject]@{LocalAddress=$bind;LocalPort=443;OwningProcess=42}}
      }
    }
    function Get-CimInstance {
      param($ClassName,$Filter)
      if ($ClassName -eq 'Win32_Service') {
        [pscustomobject]@{State='Running';ProcessId=9;PathName=(Join-Path $folder 'LuojianService.exe')}
      } else {
        [pscustomobject]@{Name='node.exe';ParentProcessId=$parentId;ExecutablePath=(Join-Path $folder 'node.exe')}
      }
    }
    function Get-NetFirewallRule {
      [CmdletBinding()]param($Name,$PolicyStore)
      Write-Error -Category ObjectNotFound -Message 'Mock rule not found'
    }
    function New-NetFirewallRule {throw 'Unexpected write'}
    $counter=0
    foreach ($case in 'exact','all','other','duplicate','public','foreign') {
      $counter++
      $binding=switch ($case) {
        'all' {'0.0.0.0'}
        'other' {'192.168.10.13'}
        'duplicate' {'0.0.0.0';$addr}
        default {$addr}
      }
      $parentId=if ($case -eq 'foreign') {19} else {9}
      $networkType=if ($case -eq 'public') {'Public'} else {'Private'}
      $reports=Join-Path $PWD.Path "report-$counter"
      & .\scripts\diagnose-lan.ps1 -Server -NoDomain -Address $addr -ReportDirectory $reports
      $report=Get-ChildItem $reports -Filter '*.txt'
      $body=Get-Content -LiteralPath $report.FullName -Raw -Encoding UTF8
      $expected=$case -in @('exact','all')
      if (($body.Contains('[FW_COMMAND]')) -ne $expected) {throw "Wrong diagnostic for $case"}
      $accepted=$true
      try {& .\scripts\allow-lan.ps1 -Address $addr -Port 443 -WhatIf} catch {$accepted=$false; if ($expected) {throw}}
      if ($accepted -ne $expected) {throw "Wrong listener decision for $case"}
    }
    Write-Output 'PASS all 443 scenarios'
  `;
  const {stdout}=await promisify(execFile)(process.env.LUOJIAN_TEST_PWSH||'powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',
    Buffer.from(script,'utf16le').toString('base64')],{cwd:dir,windowsHide:true,timeout:30000});
  assert.match(stdout,/PASS all 443 scenarios/);
});
