# Run in an elevated 64-bit Windows PowerShell 5.1 after installing the service.
# No credentials in arguments, inherited administrator environment or service.json.
#Requires -RunAsAdministrator
[CmdletBinding()]
param([switch]$Directory, [switch]$DisableDirectory, [switch]$Remove)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop' -or ![Environment]::Is64BitProcess) { throw 'Run 64-bit Windows PowerShell 5.1.' }
if (($Directory -and $DisableDirectory) -or ($Remove -and ($Directory -or $DisableDirectory))) { throw 'Choose only one option.' }
Add-Type -AssemblyName System.Security
$homeDir = Join-Path $env:ProgramFiles 'LuojianWorkspaceService'
$file = Join-Path $homeDir 'wps-login.dpapi'
$service = Get-CimInstance Win32_Service -Filter "Name='LuojianWorkspace'"
if (!$service -or $service.PathName.Trim('"') -ine (Join-Path $homeDir 'LuojianService.exe') -or
    $service.StartName -ine 'NT AUTHORITY\LocalService') { throw 'Install the Luojian Windows service first.' }
if ((Get-Item -LiteralPath $homeDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked service folder refused.' }
$existing = Test-Path -LiteralPath $file
if ($existing -and ((Get-Item -LiteralPath $file -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked settings refused.' }
if ($Remove) {
    if ($existing -and (Read-Host 'Type REMOVE to remove protected login settings') -ceq 'REMOVE') {
        [IO.File]::Delete($file)
        Write-Output 'Settings removed. Restart the service. Existing service environment variables will apply.'
    }
    return
}
$sid = [Security.Principal.NTAccount]::new('NT SERVICE\LuojianWorkspace').Translate([Security.Principal.SecurityIdentifier])
$acl = [Security.AccessControl.FileSecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
foreach ($id in @('S-1-5-18','S-1-5-32-544')) {
    $principal = [Security.Principal.SecurityIdentifier]::new($id)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($principal,'FullControl','Allow'))
}
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'Read','Allow'))
$scope = [Security.Cryptography.DataProtectionScope]::LocalMachine
$values = @{}
if ($existing) {
    try {
        $prior = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$null,$scope)
        $previous = [Text.Encoding]::UTF8.GetString($prior) | ConvertFrom-Json
        foreach ($key in @('DIRECTORY_COMPANY_ID','DIRECTORY_ROOT_ID','ENTERPRISE_CONTACTS','DIRECTORY_MAILBOX')) {
            if ($null -ne $previous.$key) { $values[$key] = $previous.$key }
        }
    } catch { throw 'Existing settings unreadable. Use -Remove before replacing damaged settings.' }
    finally { if ($prior) { [Array]::Clear($prior,0,$prior.Length) } }
}
$appId = (Read-Host 'WPS APPID').Trim()
if ($appId -notmatch '^[A-Za-z0-9_-]{1,128}$') { throw 'Invalid APPID.' }
if ($existing -and $appId -cne $previous.APP_ID) {
    if ((Read-Host 'Changing APPID prevents access to old WPS projects. Type CHANGE to proceed') -cne 'CHANGE') { return }
    $values.Clear()
}
$previous = $null
$callback = (Read-Host 'Full callback URL ending in /api/auth/wps/callback').Trim()
$uri = $null
if (![Uri]::TryCreate($callback,[UriKind]::Absolute,[ref]$uri) -or $uri.Scheme -notin @('http','https') -or
    $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -cne '/api/auth/wps/callback' -or $callback.Length -gt 2048) {
    throw 'Invalid WPS callback URL.'
}
$values.APP_ID = $appId
$values.REDIRECT_URI = $callback
if ($Directory -or $DisableDirectory) {
    $company = ''
    $department = ''
    if ($Directory) {
        $company = (Read-Host 'WPS enterprise ID').Trim()
        $department = (Read-Host 'Root department ID').Trim()
        if (!$company -or $company.Length -gt 256 -or $company -match '[\x00-\x1f\x7f-\x9f]') { throw 'Invalid enterprise ID.' }
        if (!$department -or $department.Length -gt 128 -or $department -in @('0','.','..') -or
            $department -match '[\\/?#%\x00-\x1f\x7f-\x9f]') { throw 'Invalid root department ID.' }
    }
    $values.DIRECTORY_COMPANY_ID = $company
    $values.DIRECTORY_ROOT_ID = $department
    $values.ENTERPRISE_CONTACTS = if ($Directory) { '1' } else { '0' }
    $values.DIRECTORY_MAILBOX = if ($Directory -and (Read-Host 'Enable authorized enterprise mailbox lookup? [y/N]') -eq 'y') { '1' } else { '0' }
}
$stage = $file + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
$secret = Read-Host 'WPS APPKEY' -AsSecureString
try {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try { $values.APP_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if (!$values.APP_SECRET -or $values.APP_SECRET.Length -gt 2048 -or $values.APP_SECRET.Trim() -cne $values.APP_SECRET -or
        $values.APP_SECRET -match '[\x00-\x1f\x7f]') { throw 'Invalid APPKEY.' }
    $plain = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $values -Compress))
    $encrypted = [Security.Cryptography.ProtectedData]::Protect($plain,$null,$scope)
    $stream = [IO.File]::Create($stage,4096,[IO.FileOptions]::WriteThrough,$acl)
    try { $stream.Write($encrypted,0,$encrypted.Length) } finally { $stream.Dispose() }
    if ($existing) {
        [IO.File]::SetAccessControl($file,$acl)
        [IO.File]::Replace($stage,$file,[NullString]::Value)
    } else { [IO.File]::Move($stage,$file) }
} catch { throw 'WPS configuration failed. Check APPKEY, administrator rights and service storage.' }
finally {
    $secret.Dispose()
    $values.Clear()
    if ($plain) { [Array]::Clear($plain,0,$plain.Length) }
    if ([IO.File]::Exists($stage)) { [IO.File]::Delete($stage) }
}
Write-Output 'Protected WPS configuration saved. Restart LuojianWorkspace, then verify the public status endpoint.'
