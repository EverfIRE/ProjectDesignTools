# Optional, separately revocable HTTPS rule. No changes to LocalSubnet, HTTP or maintenance access.
[CmdletBinding(SupportsShouldProcess=$true)]
param([Parameter(Mandatory=$true)][ValidatePattern('^[0-9.]+$')][string]$Address,
      [Parameter(Mandatory=$true)][ValidateRange(1,65535)][int]$Port,
      [Parameter(Mandatory=$true)][ValidatePattern('^[0-9.]+/24$')][string]$Subnet,
      [Parameter(Mandatory=$true)][ValidateSet('allow','revoke')][string]$Action)
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
$network=$Subnet.Split('/')[0]
foreach ($ip in @($Address,$network)) {
    if ([Net.IPAddress]::Parse($ip).ToString() -cne $ip -or $ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') {
        throw 'Expected a private IPv4 address.'
    }
}
if (!$network.EndsWith('.0') -or $Subnet -cne "$network/24" -or $Port -in @(80,3211,3212,3213)) {throw 'Invalid HTTPS scope.'}
if (!$WhatIfPreference -and !([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments=@('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',('"'+$PSCommandPath+'"'),'-Address',$Address,'-Port',$Port,'-Subnet',$Subnet,'-Action',$Action)
    $process=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode) { throw 'Could not confirm the firewall change.' }
    return
}
$node=& (Join-Path $PSScriptRoot 'allow-lan.ps1') -Address $Address -Port $Port -VerifyHttps
$name="LuojianWorkspace-HTTPS-$Address-$Port-From-$network-24"
function Get-LuojianScopedRule([string]$store) {
    try { $rule=Get-NetFirewallRule -Name $name -PolicyStore $store -ErrorAction Stop }
    catch { if ($_.CategoryInfo.Category -eq 'ObjectNotFound') {return $null};throw }
    $scope=$rule | Get-NetFirewallAddressFilter
    $ports=$rule | Get-NetFirewallPortFilter
    if (@($rule).Count -ne 1 -or $rule.Direction -ne 'Inbound' -or $rule.Action -ne 'Allow' -or
        ("$($rule.Profile)" -replace '\s','') -notin @('Domain,Private','Private,Domain') -or
        $ports.Protocol -ne 'TCP' -or "$($ports.LocalPort)" -ne "$Port" -or
        "$($scope.LocalAddress)" -ne $Address -or "$($scope.RemoteAddress)" -notin @($Subnet,"$network/255.255.255.0") -or
        ($rule | Get-NetFirewallApplicationFilter).Program -ine $node) {throw 'Review conflicting firewall rule.'}
    return $rule
}
$existing=Get-LuojianScopedRule 'PersistentStore'
if ($Action -eq 'revoke') {
    if ($existing -and $PSCmdlet.ShouldProcess($name,'Remove the scoped HTTPS rule')) {
        Remove-NetFirewallRule -Name $name -PolicyStore PersistentStore -Confirm:$false
    }
    if (!$WhatIfPreference -and (Get-LuojianScopedRule 'ActiveStore')) {throw 'Rule still active.'}
} else {
    if (!$WhatIfPreference) {
        $adapter=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Address
        $profile=(Get-NetConnectionProfile -InterfaceIndex $adapter.InterfaceIndex).NetworkCategory
        if ($profile -eq 'DomainAuthenticated') {$profile='Domain'}
        $effectivePolicy=Get-NetFirewallProfile -Name $profile -PolicyStore ActiveStore
        if (!$effectivePolicy -or [string]$effectivePolicy.AllowLocalFirewallRules -eq 'False' -or
            [string]$effectivePolicy.AllowInboundRules -eq 'False') {throw 'Local firewall exceptions are unavailable.'}
    }
    if (!$existing -and $PSCmdlet.ShouldProcess($name,'Allow the selected subnet to access workspace HTTPS')) {
        $null=New-NetFirewallRule -Name $name -DisplayName $name -Program $node -Direction Inbound -Action Allow -Enabled True -Profile Private,Domain -Protocol TCP -LocalPort $Port -LocalAddress $Address -RemoteAddress $Subnet -PolicyStore PersistentStore
    }
    if (!$WhatIfPreference -and (Get-LuojianScopedRule 'ActiveStore').Enabled -ne 'True') {throw 'Rule is not active.'}
}
