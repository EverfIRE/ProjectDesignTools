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

test('IP diagnostics never query DNS and the TLS probe matches the IP SAN',async()=>{
  assert.doesNotMatch(diagnostic,/Resolve-DnsName|DuckDNS|GetHostAddresses/);
  assert.match(await load('LanCertificateProbe.cs'),/kind == \(numeric \? 0x87 : 0x82\)/);
  assert.doesNotMatch(await load('connect-browser.ps1'),/set-lan-host|GetHostAddresses/);
});

test('mock Windows networking verifies both 443 bindings and suppresses misleading firewall actions', {skip:process.platform !== 'win32'&&!process.env.LUOJIAN_TEST_PWSH}, async t => {
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), 'luojian-win443-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  await mkdir(path.join(dir, 'scripts'));
  await mkdir(path.join(dir, 'LuojianWorkspaceService'));
  await writeFile(path.join(dir,'scripts','allow-lan.ps1'), allow);
  const subnetScript=await load('lan-subnet.ps1');
  await writeFile(path.join(dir,'scripts','lan-subnet.ps1'),subnetScript);
  // Exercise the elevated path only against the local in-memory mock.
  await writeFile(path.join(dir,'scripts','subnet-mock.ps1'),subnetScript.replace(
    /^if \(!\$WhatIfPreference -and !\(\[Security\.Principal\..+\{$/m,'if ($false) {'));
  await writeFile(path.join(dir,'scripts','diagnose-lan.ps1'), diagnostic);
  // Do not load a live configuration, invoke a real network probe or edit firewall policy.
  await writeFile(path.join(dir,'scripts','lan-target.ps1'), "$uri=[Uri]'https://192.168.1.12:3210'\n$root=Split-Path -Parent $PSScriptRoot\n");
  await writeFile(path.join(dir,'LuojianWorkspaceService','service.json'), JSON.stringify({
    Host:'0.0.0.0', Root:dir, Node:path.join(dir,'LuojianWorkspaceService','node.exe'), Port:3210,
  }));
  const script = String.raw`
    $ErrorActionPreference='Stop'
    $env:ProgramFiles=$PWD.Path
    $addr='192.168.10.12'
    $folder=Join-Path $PWD.Path 'LuojianWorkspaceService'
    function Get-NetIPAddress { [pscustomobject]@{InterfaceIndex=5;PrefixLength=24} }
    function Get-NetFirewallProfile {[pscustomobject]@{AllowLocalFirewallRules='True';AllowInboundRules='True'}}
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
      & .\scripts\diagnose-lan.ps1 -Server -Address $addr -ReportDirectory $reports
      $report=Get-ChildItem $reports -Filter '*.txt'
      $body=Get-Content -LiteralPath $report.FullName -Raw -Encoding UTF8
      $expected=$case -in @('exact','all')
      if (($body.Contains('[FW_COMMAND]')) -ne $expected) {throw "Wrong diagnostic for $case"}
      $accepted=$true
      try {& .\scripts\allow-lan.ps1 -Address $addr -Port 443 -WhatIf} catch {$accepted=$false; if ($expected) {throw}}
      if ($accepted -ne $expected) {throw "Wrong listener decision for $case"}
    }
    $parentId=9;$binding='0.0.0.0';$networkType='Private'
    foreach ($scope in '10.128.32.0/24','192.168.9.0/24','0.0.0.0/0','10.1.1.1/24','10.0.0.0/8','8.8.8.0/24','10.1.256.0/24','Any') {
      $accepted=$true
      try {& .\scripts\lan-subnet.ps1 -Action allow -Address $addr -Subnet $scope -Port 443 -WhatIf} catch {$accepted=$false}
      if ($accepted -ne ($scope -in @('10.128.32.0/24','192.168.9.0/24'))) {throw "Wrong source decision for $scope"}
    }
    $global:storedRule=$null
    function Get-NetFirewallRule {
      [CmdletBinding()]param($Name,$PolicyStore)
      if (!$global:storedRule) {Write-Error -Category ObjectNotFound -Message 'Mock rule not found'}
      if ($Name -ne $global:storedRule.Name) {throw 'Unexpected rule lookup'}
      return $global:storedRule
    }
    function New-NetFirewallRule {
      param($Name,$DisplayName,$Program,$Direction,$Action,$Enabled,$Profile,$Protocol,$LocalPort,$LocalAddress,$RemoteAddress,$PolicyStore)
      if ($global:storedRule -or $RemoteAddress -ne '10.128.32.0/24' -or $LocalAddress -ne $addr -or
          $LocalPort -ne 443 -or $PolicyStore -ne 'PersistentStore') {throw 'Invalid firewall change'}
      $global:storedRule=[pscustomobject]@{Name=$Name;Program=$Program;Direction=$Direction;Action=$Action;Enabled=$Enabled;
        Profile=($Profile -join ',');Protocol=$Protocol;LocalPort=$LocalPort;LocalAddress=$LocalAddress;RemoteAddress=$RemoteAddress}
    }
    function Get-NetFirewallAddressFilter {process {$_}}
    function Get-NetFirewallPortFilter {process {$_}}
    function Get-NetFirewallApplicationFilter {process {$_}}
    function Remove-NetFirewallRule {
      param($Name,$PolicyStore,$Confirm)
      if ($Name -ne $global:storedRule.Name -or $PolicyStore -ne 'PersistentStore') {throw 'Unrelated rule'}
      $global:storedRule=$null
    }
    foreach ($op in 'allow','allow','revoke','revoke') {
      & .\scripts\subnet-mock.ps1 -Action $op -Address $addr -Subnet '10.128.32.0/24' -Port 443
      if (($op -eq 'allow') -ne ($null -ne $global:storedRule)) {throw 'Failed to apply or remove rule'}
    }
    $diagnosis=Get-Content .\scripts\diagnose-lan.ps1 -Raw
    $fn=[regex]::Match($diagnosis,'(?s)function Test-LuojianSharedPrefix.*?\n\}').Value
    . ([scriptblock]::Create($fn))
    $client=[byte[]]@(10,128,32,101)
    $service=[byte[]]@(10,128,33,180)
    if (!(Test-LuojianSharedPrefix $client $service 22) -or (Test-LuojianSharedPrefix $client $service 24)) {
        throw 'Incorrect subnet comparison'
    }
    Write-Output 'PASS all 443 scenarios'
  `;
  const {stdout}=await promisify(execFile)(process.env.LUOJIAN_TEST_PWSH||'powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',
    Buffer.from(script,'utf16le').toString('base64')],{cwd:dir,windowsHide:true,timeout:30000});
  assert.match(stdout,/PASS all 443 scenarios/);
});
