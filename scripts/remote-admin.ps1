$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (!$admin) {
    $argsList = @('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"'+$PSCommandPath+'"'))
    $child = Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList $argsList -Verb RunAs -Wait -PassThru
    exit $child.ExitCode
}
$base = Join-Path $env:ProgramFiles 'LuojianWorkspaceService'
$node = Join-Path $base 'node.exe'
$store = Join-Path $base 'maintenance'
if (!(Test-Path -LiteralPath $node)) { throw 'Install with start.bat first.' }
[void][IO.Directory]::CreateDirectory($store)
if ((Get-Item -LiteralPath $store).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked directory not allowed.' }
& "$env:SystemRoot\System32\icacls.exe" $store /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE) { throw 'Could not protect the admin directory.' }
$env:NODE_OPTIONS=''
$env:NODE_PATH=''
$rule='Luojian-Remote-Maintenance-3213'
$lock=[IO.File]::Open((Join-Path $store 'maintenance.lock'),'OpenOrCreate','ReadWrite','None')
try {
    Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $rule -DisplayName 'Luojian HTTPS maintenance' -Direction Inbound -Protocol TCP -LocalPort 3213 -Profile Domain,Private -Action Allow -RemoteAddress LocalSubnet -Program $node | Out-Null
    & $node (Join-Path $PSScriptRoot 'remote-admin.mjs')
    if ($LASTEXITCODE) { throw 'Maintenance failed. Check the workspace service and HTTPS certificate.' }
} finally {
    Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    $lock.Dispose()
}
