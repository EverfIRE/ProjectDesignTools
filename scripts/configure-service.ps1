# Change only operating parameters of the installed Luojian service.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9+/]{1,4096}={0,2}$')][string]$Settings)
$ErrorActionPreference='Stop'
# Node or a PowerShell 7 caller can otherwise put incompatible modules first.
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
$admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (!$admin) {
    $argsForAdmin=@('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"'+$PSCommandPath+'"'),'-Settings',$Settings)
    $process=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $argsForAdmin -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode) {throw 'Could not apply service settings. Check the service log.'}
    return
}
$settingsObject=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Settings)) | ConvertFrom-Json
$root=(Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).ProviderPath
. (Join-Path $PSScriptRoot 'service-storage.ps1')
$controller=Join-Path $PSScriptRoot 'windows-service.ps1'
$path=Join-Path $env:ProgramFiles 'LuojianWorkspaceService\service.json'
$lan=Join-Path $root 'lan.config.json'
$utf8=[Text.UTF8Encoding]::new($false)
$prev=[IO.File]::ReadAllText($path)
$old=$null
if (Test-Path -LiteralPath $lan) {
    if ((Get-Item -LiteralPath $lan).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Do not use a link for the LAN configuration.'}
    $old=[IO.File]::ReadAllText($lan)
}
$serviceSettings=$prev | ConvertFrom-Json
if ($serviceSettings.Root -ine $root) {throw 'The installed service uses another program directory.'}
if ((Get-FileHash -LiteralPath $path).Hash -ine $settingsObject.serviceHash -or ($null -ne $old -and (Get-FileHash -LiteralPath $lan).Hash -ine $settingsObject.lanHash) -or ($null -eq $old -and $settingsObject.lanHash)) {throw 'The settings changed. Refresh before retrying.'}
if ($settingsObject.host -notin @('127.0.0.1','0.0.0.0') -or
    ($null -ne $settingsObject.standardPorts -and $settingsObject.standardPorts -isnot [bool])) {throw 'Invalid service settings.'}
$accessMode=if ($settingsObject.accessMode) {[string]$settingsObject.accessMode} else {'ip'}
$accessIp=[string]$settingsObject.accessIp
$domain=[string]$settingsObject.domain
if ($accessMode -cnotin @('ip','domain') -or ($accessMode -eq 'domain' -and (!$domain -or $settingsObject.host -ne '0.0.0.0'))) {throw 'Invalid HTTPS access mode.'}
if ($domain -and ($domain.Length -gt 253 -or $domain.EndsWith(".localhost") -or $domain -cnotmatch '\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*\z')) {throw 'Invalid HTTPS hostname.'}
if ($accessIp -and ([Net.IPAddress]::Parse($accessIp).ToString() -cne $accessIp -or $accessIp -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' -or !(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $accessIp))) {throw 'Invalid HTTPS adapter.'}
$port=[int]$settingsObject.port
$limit=[int]$settingsObject.maxClients
$perProject=[int]$settingsObject.projectClients
if ($port -lt 1 -or $port -gt 65535 -or $limit -gt 10000 -or $perProject -lt 1 -or $perProject -gt $limit) {throw 'Invalid numeric settings.'}
if ($port -ne $serviceSettings.Port -and (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)) {throw 'Requested port is in use.'}
$serviceSettings.Host=$settingsObject.host
$serviceSettings.Port=$port
$serviceSettings.MaxClients=$limit
$serviceSettings.ProjectClients=$perProject
$serviceSettings.Lan=$false
$moving=$settingsObject.dataDir -and $settingsObject.dataDir -ine $serviceSettings.DataDir
if ($moving) { $target=Test-LuojianStoragePath $serviceSettings.DataDir $settingsObject.dataDir $root }
$wasRunning=(Get-Service -Name LuojianWorkspace).Status -eq 'Running'
$httpAddress=[string]$settingsObject.httpAddress
if ($httpAddress) {
    if ($serviceSettings.Host -ne '0.0.0.0' -or [Net.IPAddress]::Parse($httpAddress).ToString() -cne $httpAddress -or
        $httpAddress -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') {throw 'Invalid HTTP adapter.'}
    $nic=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $httpAddress
    $profileForIp=Get-NetConnectionProfile -InterfaceIndex $nic.InterfaceIndex
    if ($profileForIp.NetworkCategory -notin @('Private','DomainAuthenticated')) {throw 'The selected network must be private or domain-authenticated.'}
    if (!$wasRunning -and (!$old -or ($old | ConvertFrom-Json).httpAddress -ne $httpAddress)) {throw 'Start the service before enabling IP access.'}
}
if ($wasRunning) {& $controller -Action Stop}
try {
    if ($moving) {
        $serviceSettings.DataDir=Copy-LuojianServiceData $serviceSettings.DataDir $target $root
    }
    $entry=@{accessMode=$accessMode;accessIp=$accessIp;domain=$domain}
    $serviceSettings | Add-Member -MemberType NoteProperty -Name WorkspaceEntry -Value $entry -Force
    $nextLan=@{enabled=$false;standardPorts=($settingsObject.standardPorts -ne $false)}
    if ($httpAddress) {$nextLan.httpAddress=$httpAddress}
    [IO.File]::WriteAllText($lan,($nextLan|ConvertTo-Json),$utf8)
    [IO.File]::WriteAllText($path,($serviceSettings|ConvertTo-Json),$utf8)
    if ($wasRunning) {& $controller -Action Start}
    if ($wasRunning -and $httpAddress) {& (Join-Path $PSScriptRoot 'allow-lan.ps1') -Address $httpAddress -HttpEntry}
} catch {
    $reason=$_
    if ($wasRunning -and (Get-Service -Name LuojianWorkspace).Status -ne 'Stopped') {& $controller -Action Stop}
    [IO.File]::WriteAllText($path,$prev,$utf8)
    if ($null -ne $old) { [IO.File]::WriteAllText($lan,$old,$utf8) }
    elseif (Test-Path -LiteralPath $lan) { [IO.File]::WriteAllText($lan,'{"enabled":false}',$utf8) }
    if ($wasRunning -and (Get-Service -Name LuojianWorkspace).Status -eq 'Stopped') {& $controller -Action Start}
    throw $reason
}
