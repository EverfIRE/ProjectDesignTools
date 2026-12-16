# Run in an elevated 64-bit Windows PowerShell 5.1 after installing the service.
# No credentials in arguments, inherited administrator environment or service.json.
#Requires -RunAsAdministrator
[CmdletBinding()]
param([switch]$Directory, [switch]$DisableDirectory, [switch]$Remove,
      [Parameter(DontShow=$true)][switch]$FromConsole)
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
# The elevated bridge owns $wpsRequest in its calling scope. Passing the secret
# as a script parameter could expose it to PowerShell invocation logging.
if ($FromConsole) {
    if (!$wpsRequest -or $wpsRequest.action -cnotin @('read','save','remove')) { throw 'Invalid management request.' }
    $version = if ($existing) { (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() } else { '' }
    if ($wpsRequest.action -eq 'read' -and !$existing) {
        return @{configured=$false;version=''}
    }
    if ($wpsRequest.action -ne 'read' -and ($wpsRequest.version -isnot [string] -or $version -cne $wpsRequest.version)) { throw 'stale' }
    $Remove = $wpsRequest.action -eq 'remove'
    if ($Remove -and !$existing) { throw 'stale' }
    $Directory = $wpsRequest.directory -eq $true
    $DisableDirectory = !$Directory
}
if ($Remove) {
    if ($existing -and ($FromConsole -or (Read-Host 'Type REMOVE to remove protected login settings') -ceq 'REMOVE')) {
        [IO.File]::Delete($file)
        if ($FromConsole) { return }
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
        if ($FromConsole -and $wpsRequest.action -eq 'read') {
            if (!$previous.APP_ID -or !$previous.APP_SECRET -or !$previous.REDIRECT_URI) { throw 'damaged' }
            return @{configured=$true;version=$version;appId=$previous.APP_ID;redirectUri=$previous.REDIRECT_URI;
                directory=($previous.ENTERPRISE_CONTACTS -eq '1');companyId=$previous.DIRECTORY_COMPANY_ID;
                rootDepartmentId=$previous.DIRECTORY_ROOT_ID;mailbox=($previous.DIRECTORY_MAILBOX -eq '1')}
        }
        foreach ($key in @('DIRECTORY_COMPANY_ID','DIRECTORY_ROOT_ID','ENTERPRISE_CONTACTS','DIRECTORY_MAILBOX')) {
            if ($null -ne $previous.$key) { $values[$key] = $previous.$key }
        }
    } catch {
        if ($FromConsole -and $wpsRequest.action -eq 'read') { return @{configured=$true;version=$version;unreadable=$true} }
        if ($FromConsole) { throw 'damaged' }
        throw 'Existing settings unreadable. Use -Remove before replacing damaged settings.'
    }
    finally { if ($prior) { [Array]::Clear($prior,0,$prior.Length) } }
}
$appId = if ($FromConsole) { $wpsRequest.appId } else { (Read-Host 'WPS APPID').Trim() }
if ($appId -notmatch '^[A-Za-z0-9_-]{1,128}$') { throw 'Invalid APPID.' }
if ($existing -and $appId -cne $previous.APP_ID) {
    if ($FromConsole) {
        if ($wpsRequest.confirmAppChange -isnot [bool] -or !$wpsRequest.confirmAppChange) { throw 'changed' }
    } elseif ((Read-Host 'Changing APPID prevents access to old WPS projects. Type CHANGE to proceed') -cne 'CHANGE') { return }
    $values.Clear()
}
if ($FromConsole -and !$wpsRequest.appSecret) {
    if (!$existing -or $appId -cne $previous.APP_ID -or !$previous.APP_SECRET) { throw 'secret' }
    $values.APP_SECRET = $previous.APP_SECRET
}
$previous = $null
$callback = if ($FromConsole) { $wpsRequest.redirectUri } else { (Read-Host 'Full callback URL ending in /api/auth/wps/callback').Trim() }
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
        $company = if ($FromConsole) { $wpsRequest.companyId } else { (Read-Host 'WPS enterprise ID').Trim() }
        $department = if ($FromConsole) { $wpsRequest.rootDepartmentId } else { (Read-Host 'Root department ID').Trim() }
        if (!$company -or $company.Length -gt 256 -or $company -match '[\x00-\x1f\x7f-\x9f]') { throw 'Invalid enterprise ID.' }
        if (!$department -or $department.Length -gt 128 -or $department -in @('0','.','..') -or
            $department -match '[\\/?#%\x00-\x1f\x7f-\x9f]') { throw 'Invalid root department ID.' }
    }
    $values.DIRECTORY_COMPANY_ID = $company
    $values.DIRECTORY_ROOT_ID = $department
    $values.ENTERPRISE_CONTACTS = if ($Directory) { '1' } else { '0' }
    $mailbox = if ($FromConsole) { $wpsRequest.mailbox -eq $true } elseif ($Directory) { (Read-Host 'Enable authorized enterprise mailbox lookup? [y/N]') -eq 'y' }
    $values.DIRECTORY_MAILBOX = if ($Directory -and $mailbox) { '1' } else { '0' }
}
$stage = $file + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
$secret = $null
try {
    if ($FromConsole) {
        if ($wpsRequest.appSecret) { $values.APP_SECRET = $wpsRequest.appSecret }
    } else {
        $secret = Read-Host 'WPS APPKEY' -AsSecureString
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try { $values.APP_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    }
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
    if ($secret) { $secret.Dispose() }
    $values.Clear()
    if ($plain) { [Array]::Clear($plain,0,$plain.Length) }
    if ([IO.File]::Exists($stage)) { [IO.File]::Delete($stage) }
}
if (!$FromConsole) { Write-Output 'Protected WPS configuration saved. Restart LuojianWorkspace, then verify the public status endpoint.' }
