# Called only after a separate confirmation on the server. No changes to
# network classification, outbound policy, existing rules or public networks.
[CmdletBinding(SupportsShouldProcess=$true)]
param([Parameter(Mandatory=$true)][string]$Address,
      [Parameter(Mandatory=$true,ParameterSetName='Https')][ValidateRange(1,65535)][int]$Port,
      [Parameter(Mandatory=$true,ParameterSetName='Http')][switch]$HttpEntry)
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
$ip=[Net.IPAddress]::Parse($Address)
if ($ip.ToString() -cne $Address -or $ip.AddressFamily -ne 'InterNetwork' -or
    $Address -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') { throw 'Expected the local LAN IPv4 address.' }
$folder=Join-Path $env:ProgramFiles 'LuojianWorkspaceService'
$settings=[IO.File]::ReadAllText((Join-Path $folder 'service.json')) | ConvertFrom-Json
if ($settings.Host -notin @('0.0.0.0',$Address) -or (!$HttpEntry -and $Port -notin @(443,$settings.Port)) -or
    $settings.Node -ine (Join-Path $folder 'node.exe') -or $settings.Root -ine (Split-Path -Parent $PSScriptRoot)) {
    throw 'Mismatch with the installed service address or directory.'
}
$svc=Get-CimInstance Win32_Service -Filter "Name='LuojianWorkspace'"
if ($svc.State -ne 'Running' -or $svc.PathName.Trim('"') -ine (Join-Path $folder 'LuojianService.exe')) {throw 'Unexpected service.'}
$nic=@(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Address)
if ($nic.Count -ne 1) {throw 'No unique local interface for this address.'}
$netProfile=@(Get-NetConnectionProfile -InterfaceIndex $nic[0].InterfaceIndex)
if ($netProfile.Count -ne 1 -or $netProfile[0].NetworkCategory -notin @('DomainAuthenticated','Private')) {throw 'This network is not private or domain-authenticated.'}
if ($HttpEntry) {
    $config=[IO.File]::ReadAllText((Join-Path $settings.Root 'lan.config.json')) | ConvertFrom-Json
    if ($config.httpAddress -cne $Address) {throw 'The HTTP adapter has changed.'}
    $child=Get-CimInstance Win32_Process -Filter "ParentProcessId=$($svc.ProcessId) AND Name='node.exe'"
    $matchesForService=@(Get-NetTCPConnection -State Listen -LocalAddress $Address -ErrorAction SilentlyContinue |
        Where-Object {$_.LocalPort -in @(80,3212) -and $_.OwningProcess -eq $child.ProcessId})
    if ($matchesForService.Count -ne 1) {throw 'No verified IP listener. Check the adapter and ports 80 / 3212.'}
    $listener=$matchesForService[0]
    $Port=$listener.LocalPort
} else {
    # The normal HTTPS service can bind all IPv4 interfaces. A standalone
    # DuckDNS listener binds only the selected interface on 443.
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $Port |
        Where-Object { $_.LocalAddress -in @('0.0.0.0',$Address) })
    if ($listeners.Count -ne 1) {throw 'No unique HTTPS listener for this adapter and port.'}
    $listener=$listeners[0]
}
$node=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
if ($node.ParentProcessId -ne $svc.ProcessId -or $node.Name -ine 'node.exe' -or
    ($node.ExecutablePath -ine $settings.Node -and !($WhatIfPreference -and !$node.ExecutablePath))) {
    throw 'The listener is not the configured service child.'
}
$ruleName="LuojianWorkspace-LAN-$Address-$Port"
$rule=$null
try { $rule=Get-NetFirewallRule -Name $ruleName -ErrorAction Stop }
catch { if ($_.CategoryInfo.Category -ne 'ObjectNotFound') {throw} }
if ($rule) {
    $ports=$rule | Get-NetFirewallPortFilter
    $scope=$rule | Get-NetFirewallAddressFilter
    if (@($rule).Count -eq 1 -and $rule.Enabled -eq 'True' -and $rule.Action -eq 'Allow' -and $rule.Direction -eq 'Inbound' -and
        ("$($rule.Profile)" -replace '\s','') -in @('Domain,Private','Private,Domain') -and
        $ports.Protocol -eq 'TCP' -and "$($ports.LocalPort)" -eq "$Port" -and
        "$($scope.LocalAddress)" -eq $Address -and "$($scope.RemoteAddress)" -eq 'LocalSubnet' -and
        ($rule | Get-NetFirewallApplicationFilter).Program -ieq $settings.Node) {return}
    throw 'An existing rule with this name needs manual review.'
}
if ($PSCmdlet.ShouldProcess($ruleName,'Allow the verified service for the local subnet on private or domain networks')) {
    $null=New-NetFirewallRule -Name $ruleName -DisplayName $ruleName -Program $settings.Node -Direction Inbound -Action Allow -Enabled True -Profile Private,Domain -Protocol TCP -LocalPort $Port -LocalAddress $Address -RemoteAddress LocalSubnet
}
