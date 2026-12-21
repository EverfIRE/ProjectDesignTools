# Run in Windows PowerShell. The service uses the LocalService account and its own SID.
[CmdletBinding()]
param(
    [ValidateSet('Install','Start','Stop','Restart','Status','Uninstall')]
    [string]$Action='Status',
    [Alias('-data-dir')][string]$DataDir,
    [Alias('-choose-data-dir')][switch]$ChooseDataDir,
    [Alias('-port')][ValidateRange(1,65535)][int]$Port,
    [Alias('-host')][string]$BindAddress,
    [string]$NodePath,
    [Alias('-lan')][switch]$Lan,
    [ValidateRange(1,10000)][int]$MaxClients,
    [ValidateRange(1,10000)][int]$ProjectClients,
    [Alias('-help')][switch]$Help
)
$ErrorActionPreference = 'Stop'
# Node or a PowerShell 7 caller can otherwise put incompatible modules first.
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
. (Join-Path $PSScriptRoot 'service-runtime.ps1')
if ($Help) {
    Write-Output 'start.bat [-DataDir PATH] [-NodePath PATH] [-Port 3210] [-BindAddress 0.0.0.0] [-MaxClients 1024] [-ProjectClients 256] [-Lan]'
    Write-Output 'stop.bat | powershell -File scripts\windows-service.ps1 -Action Status|Install|Start|Stop|Restart|Uninstall'
    return
}
$name = 'LuojianWorkspace'
$root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).ProviderPath
$base = Join-Path $env:ProgramFiles 'LuojianWorkspaceService'
$exe = Join-Path $base 'LuojianService.exe'
$config = Join-Path $base 'service.json'
$logs = Join-Path $base 'logs'
$logFile = Join-Path $logs 'service.log'
$logOffset = if ([IO.File]::Exists($logFile)) { [IO.FileInfo]::new($logFile).Length } else { 0 }
$runtime = Join-Path $base 'node.exe'
$sc = Join-Path $env:SystemRoot 'System32\sc.exe'
$service = Get-Service -Name $name -ErrorAction SilentlyContinue
if ($service) {
    $definition=Get-CimInstance Win32_Service -Filter "Name='LuojianWorkspace'"
    if ($definition.PathName.Trim('"') -ine $exe) { throw 'A different service already uses this name.' }
}
if ($Action -eq 'Status') {
    if ($service) {
        $service | Select-Object Name,Status,StartType
        Get-Content -LiteralPath $config -Encoding UTF8
        Write-Output "Log: $logs\service.log"
    } else { Write-Output 'Luojian service is not installed.' }
    return
}
if (!$service -and $Action -in @('Stop','Uninstall')) { Write-Output 'Service already absent.'; return }
$existing = $null
if (Test-Path -LiteralPath $config) {
    $existing = Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($service -and $existing.Root -ine $root) { throw "Manage the installed service from $($existing.Root), or uninstall it there before moving." }
}
if ($ChooseDataDir) {
    $DataDir = Read-Host 'Server data directory (Enter to keep the current directory)'
}
if ($service -and $Action -eq 'Start' -and $service.Status -eq 'Running' -and !$DataDir -and !$Port -and !$BindAddress -and !$MaxClients -and !$ProjectClients -and !$NodePath) {
    Write-Output "Already running. Settings: $config"
    return
}
if ($DataDir) { $DataDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($DataDir) }
if ((!$service -or $Action -eq 'Install') -and !$DataDir -and !$existing.DataDir -and $env:DATA_DIR) {
    $DataDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:DATA_DIR)
}
if (!$service -and !$existing) {
    if (!$Port -and $env:PORT) { $Port = [int]$env:PORT }
    if (!$BindAddress -and $env:HOST) { $BindAddress = $env:HOST }
    if (!$MaxClients -and $env:WENSHU_MAX_CLIENTS) { $MaxClients = [int]$env:WENSHU_MAX_CLIENTS }
    if (!$ProjectClients -and $env:WENSHU_PROJECT_CLIENTS) { $ProjectClients = [int]$env:WENSHU_PROJECT_CLIENTS }
}
if ($Action -in @('Start','Install','Restart')) {
    if ($service -and (!$existing -or !$existing.DataDir)) { throw "Missing service settings: $config. Restore the configuration before starting." }
    Test-LuojianRelease $root
    if ($NodePath) { $NodePath=(Resolve-Path -LiteralPath $NodePath -ErrorAction Stop).ProviderPath }
    $previousNode=if ($existing.NodeSource) { $existing.NodeSource } elseif ($existing.Node -ine $runtime) { $existing.Node }
    $NodePath=Find-LuojianNode $NodePath $previousNode $runtime
}
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (!$admin) {
    $params = @('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"' + $PSCommandPath + '"'),'-Action',$Action)
    foreach ($key in @('DataDir','BindAddress','Port','MaxClients','ProjectClients','NodePath')) {
        $value = Get-Variable -Name $key -ValueOnly
        if ($value) {
            if ("$value" -match '["\r\n]') { throw 'Invalid argument.' }
            $params += @("-$key",('"' + ("$value" -replace '(\\+)$','$1$1') + '"'))
        }
    }
    if ($Lan) { $params += '-Lan' }
    $process = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $params -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode) {
        Show-LuojianStartError $logFile $logOffset
        throw "Service operation failed. Check $logFile or run this command in an administrator PowerShell."
    }
    Write-Output "Service operation completed: $Action"
    return
}
function Invoke-LuojianServiceControl([string[]]$Options) {
    & $sc @Options | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Service control failed: $($Options[0]) ($LASTEXITCODE)" }
}
function Stop-LuojianWorkspace {
    if ($service -and $service.Status -ne 'Stopped') {
        $service.Stop()
        $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60))
    }
}
if ($Action -in @('Stop','Uninstall')) {
    Stop-LuojianWorkspace
    if ($Action -eq 'Uninstall') { Invoke-LuojianServiceControl @('delete',$name) }
    Write-Output "Completed: $Action. Data and settings retained."
    return
}
if ($Action -eq 'Restart') { Stop-LuojianWorkspace }
if ($service) { $service.Refresh() }
if ($service -and $service.Status -ne 'Stopped') { throw 'Stop the service before changing its configuration.' }
try {
    # A failed 1.24.0 install leaves a stopped SCM entry. Repair it on Start as well.
    if (!$DataDir -and $existing.DataDir -and ![IO.Directory]::Exists($existing.DataDir)) {
        throw "Configured data directory missing or inaccessible: $($existing.DataDir). Reconnect the disk or explicitly select -DataDir. No empty replacement was created."
    }
    if (!$DataDir) { $DataDir = if ($existing.DataDir) { $existing.DataDir } else { Join-Path $root 'data' } }
    if (!$BindAddress) { $BindAddress = if ($existing.Host) { $existing.Host } else { '0.0.0.0' } }
    if (!$Port) { $Port = if ($existing.Port) { $existing.Port } else { 3210 } }
    if (!$MaxClients) { $MaxClients = if ($existing.MaxClients) { $existing.MaxClients } else { 1024 } }
    if (!$ProjectClients) { $ProjectClients = if ($existing.ProjectClients) { $existing.ProjectClients } else { 256 } }
    $dataPath = [IO.Path]::GetFullPath($DataDir).TrimEnd('\')
    if ($dataPath -notmatch '^[A-Za-z]:\\.' -or $dataPath -ieq $root -or $root.StartsWith($dataPath+'\',[StringComparison]::OrdinalIgnoreCase) -or
        ($base+'\').StartsWith($dataPath+'\',[StringComparison]::OrdinalIgnoreCase) -or
        ($dataPath+'\').StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase) -or
        ($dataPath+'\').StartsWith($root+'\public\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Choose a dedicated local project data folder.' }
    foreach ($folder in @($base,$logs,$dataPath)) {
        [void][IO.Directory]::CreateDirectory($folder)
        if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked folder not supported: $folder" }
    }
    Sync-LuojianNode $NodePath $runtime
    $hostHash=(Get-FileHash -LiteralPath "$PSScriptRoot\LuojianService.cs").Hash
    if ($Action -eq 'Install' -or !$service -or $existing.HostSourceHash -ne $hostHash -or ![IO.File]::Exists($exe)) {
        $compiler = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
        $staged = Join-Path $base ('build-'+[guid]::NewGuid().ToString('N')+'.exe')
        & $compiler /nologo /target:exe /optimize+ /reference:System.Security.dll /reference:System.ServiceProcess.dll /reference:System.Web.Extensions.dll "/out:$staged" "$PSScriptRoot\LuojianService.cs"
        if ($LASTEXITCODE) { throw 'Service host compilation failed.' }
        Move-Item -LiteralPath $staged -Destination $exe -Force
    }
    $source=if ($NodePath -ieq $runtime -and $previousNode) { $previousNode } else { $NodePath }
    $settings = [ordered]@{ Node=$runtime; NodeSource=$source; HostSourceHash=$hostHash; Root=$root; DataDir=$dataPath; Host=$BindAddress; Port=$Port; Lan=($Lan.IsPresent -or $existing.Lan -eq $true); MaxClients=$MaxClients; ProjectClients=$ProjectClients }
    if ($existing.WorkspaceEntry) { $settings['WorkspaceEntry']=$existing.WorkspaceEntry }
    $json=$settings | ConvertTo-Json
    if (!$existing -or [IO.File]::ReadAllText($config) -cne $json) {
        $pending=$config+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
        [IO.File]::WriteAllText($pending,$json,[Text.UTF8Encoding]::new($false))
        if ($existing) { [IO.File]::Replace($pending,$config,[NullString]::Value) }
        else { [IO.File]::Move($pending,$config) }
    }
    $installing=(!$service -or $Action -eq 'Install')
    if (!$service) {
        $service=New-Service -Name $name -DisplayName 'Luojian Workspace' -BinaryPathName ('"'+$exe+'"') -StartupType Manual
    }
    $sidType=Get-ItemPropertyValue -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$name" -Name ServiceSidType -ErrorAction SilentlyContinue
    if ($installing -or !$existing.HostSourceHash -or $definition.StartName -ine 'NT AUTHORITY\LocalService' -or $sidType -ne 1) {
        Invoke-LuojianServiceControl @('config',$name,'obj=','NT AUTHORITY\LocalService')
        Invoke-LuojianServiceControl @('sidtype',$name,'unrestricted')
        Invoke-LuojianServiceControl @('privs',$name,'SeChangeNotifyPrivilege')
        Invoke-LuojianServiceControl @('failure',$name,'reset=','86400','actions=','restart/5000/restart/30000/restart/120000')
        Set-Service -Name $name -StartupType Automatic
    }
    Set-LuojianServiceAccess $root $base $dataPath
    New-LuojianMonitorKey $base
    if ($Action -eq 'Install') { Write-Output 'Installed. Run start.bat to start the service.'; return }
} catch {
    if ([IO.Directory]::Exists($logs)) {
        try { [IO.File]::AppendAllText($logFile,([DateTime]::Now.ToString('s')+' Setup: '+$_.Exception.Message+[Environment]::NewLine),[Text.UTF8Encoding]::new($false)) } catch {}
    }
    throw
}
$service.Refresh()
try {
    $service.Start()
    $until=[DateTime]::UtcNow.AddSeconds(105)
    do {
        Start-Sleep -Milliseconds 250
        $service.Refresh()
        if ($service.Status -eq 'Stopped') { throw "Startup failed. Check $logs\service.log" }
        if ([DateTime]::UtcNow -gt $until) { throw "Startup timed out. Check $logs\service.log" }
    } while ($service.Status -ne 'Running')
} catch {
    Show-LuojianStartError $logFile $logOffset
    throw
}
Write-Output "Luojian Workspace running. Log: $logs\service.log"
