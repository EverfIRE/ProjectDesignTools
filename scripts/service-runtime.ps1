# Files used by LocalService do not have the installing user's permissions or PATH.
# Do not change any permissions on the user's profile or Node installation.
function Find-LuojianNode([string]$Preferred, [string]$Installed, [string]$Cache) {
    $paths = @($Installed, "$env:ProgramFiles\nodejs\node.exe")
    $paths += @(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
    if ($Preferred) { $paths=@($Preferred); $Cache=$null }
    foreach ($file in ($paths + @($Cache) | Select-Object -Unique)) {
        if (!$file -or $file -notmatch '^[a-z]:\\(?:.*\\)?node\.exe$') { continue }
        try {
            $item=Get-Item -LiteralPath $file -ErrorAction Stop
            if (!$item.PSIsContainer -and $item.VersionInfo.ProductName -eq 'Node.js' -and $item.VersionInfo.FileMajorPart -ge 22) {
                return $item.FullName
            }
        } catch { continue }
    }
    throw 'Cannot locate Node.js 22+. Install Node.js 24 for all users or run start.bat -NodePath "D:\nodejs\node.exe".'
}

function Sync-LuojianNode([string]$Source, [string]$Destination) {
    if (Test-Path -LiteralPath $Destination) {
        if ((Get-Item -LiteralPath $Destination -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Linked service runtime not allowed: $Destination"
        }
        if ($Source -ieq $Destination) { return }
    }
    $hash=(Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash
    if ((Test-Path -LiteralPath $Destination) -and (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -eq $hash) { return }
    $staged=$Destination+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    try {
        [IO.File]::Copy($Source,$staged,$false)
        if ((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ne $hash) { throw "Runtime copy failed verification: $Source" }
        if ([IO.File]::Exists($Destination)) { [IO.File]::Replace($staged,$Destination,[NullString]::Value) }
        else { [IO.File]::Move($staged,$Destination) }
    } finally { if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) } }
}

function Test-LuojianRelease([string]$Root) {
    foreach ($relative in @('server\index.js','package.json','public\index.html','node_modules\ws\package.json','node_modules\ws\index.js')) {
        $file=Join-Path $Root $relative
        if (![IO.File]::Exists($file)) { throw "Missing or inaccessible program file: $file. Extract the complete runtime ZIP." }
    }
}

function Grant-LuojianServiceAccess([string]$File, [string]$Rights) {
    $item=Get-Item -LiteralPath $File -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Cannot grant access through a link: $File" }
    # Avoid propagating an unchanged ACL through large media libraries on each start.
    $sid=[Security.Principal.NTAccount]::new('NT SERVICE\LuojianWorkspace').Translate([Security.Principal.SecurityIdentifier])
    $flags=if ($Rights.StartsWith('(OI)(CI)')) { 3 } else { 0 }
    $required=if ($Rights.EndsWith('M')) { [Security.AccessControl.FileSystemRights]::Modify } else { [Security.AccessControl.FileSystemRights]::ReadAndExecute }
    $acl=Get-Acl -LiteralPath $File
    foreach ($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
        if ($rule.IdentityReference -eq $sid -and $rule.AccessControlType -eq 'Allow' -and
            ($rule.FileSystemRights -band $required) -eq $required -and ([int]$rule.InheritanceFlags -band $flags) -eq $flags -and
            $rule.PropagationFlags -eq 'None') { return }
    }
    & "$env:SystemRoot\System32\icacls.exe" $File /grant ("*"+$sid.Value+":"+$Rights) | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Cannot grant LuojianWorkspace $Rights on $File" }
}

function Set-LuojianServiceAccess([string]$Root, [string]$Base, [string]$DataDir) {
    # Only the service SID gets access. The program and its dependencies are read-only.
    Grant-LuojianServiceAccess $Base '(OI)(CI)RX'
    Grant-LuojianServiceAccess $Root 'RX'
    Grant-LuojianServiceAccess (Join-Path $Root 'node_modules') 'RX'
    foreach ($name in @('server','public','node_modules\ws')) {
        Grant-LuojianServiceAccess (Join-Path $Root $name) '(OI)(CI)RX'
    }
    foreach ($name in @('package.json','lan.config.json')) {
        $file=Join-Path $Root $name
        if (Test-Path -LiteralPath $file) { Grant-LuojianServiceAccess $file 'RX' }
    }
    # Files may have been extracted with protected ACLs, so check the entry files too.
    foreach ($name in @('server\index.js','public\index.html','node_modules\ws\index.js','node_modules\ws\package.json')) {
        Grant-LuojianServiceAccess (Join-Path $Root $name) 'RX'
    }
    foreach ($name in @('node.exe','LuojianService.exe','service.json')) {
        Grant-LuojianServiceAccess (Join-Path $Base $name) 'RX'
    }
    Grant-LuojianServiceAccess (Join-Path $Base 'logs') '(OI)(CI)M'
    Grant-LuojianServiceAccess $DataDir '(OI)(CI)M'
}

function Show-LuojianStartError([string]$Log, [long]$Offset) {
    # Report only the current attempt, including errors from the hidden UAC child.
    if (![IO.File]::Exists($Log)) { return }
    $stream=$null
    try {
        $stream=[IO.File]::Open($Log,'Open','Read','ReadWrite, Delete')
        if ($Offset -gt $stream.Length) { $Offset=0 }
        $stream.Position=[Math]::Max($Offset,[long]($stream.Length-16384))
        $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::UTF8)
        $recent=$reader.ReadToEnd().Trim()
        if ($recent) { Write-Host $recent -ForegroundColor Red }
    } catch { Write-Warning "Cannot read $Log" }
    finally { if ($stream) { $stream.Dispose() } }
}

# Rotate only with SCM stopped. Never copy the credential into service.json,
# command-line arguments, logs or the deployment/data directory.
function New-LuojianMonitorKey([string]$Base) {
    if ((Get-Item -LiteralPath $Base -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked service folder refused.' }
    $file=Join-Path $Base 'monitor.key'
    if (Test-Path -LiteralPath $file) {
        $old=Get-Item -LiteralPath $file -Force
        if ($old.PSIsContainer -or $old.LinkType -or ($old.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked or invalid monitor key refused.' }
    }
    $acl=[Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($id in @('S-1-5-18','S-1-5-32-544')) {
        $principal=[Security.Principal.SecurityIdentifier]::new($id)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($principal,'FullControl','Allow'))
    }
    $sid=[Security.Principal.NTAccount]::new('NT SERVICE\LuojianWorkspace').Translate([Security.Principal.SecurityIdentifier])
    foreach ($principal in @($sid,[Security.Principal.WindowsIdentity]::GetCurrent().User)) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($principal,'Read','Allow'))
    }

    # File.Replace would preserve the old file's permissions. Rename the
    # protected staging file on the same volume with REPLACE_EXISTING instead.
    if (!('LuojianMonitorFile' -as [type])) {
        Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class LuojianMonitorFile {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool MoveFileEx(string source, string target, uint flags);
}
'@
    }
    $stage=$file+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    $random=[byte[]]::new(32)
    $bytes=$null
    $stream=$null
    try {
        $rng.GetBytes($random)
        $bytes=[Text.Encoding]::ASCII.GetBytes([BitConverter]::ToString($random).Replace('-','').ToLowerInvariant())
        $stream=[IO.FileStream]::new($stage,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,
            [IO.FileShare]::None,4096,[IO.FileOptions]::WriteThrough,$acl)
        try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
        if (![LuojianMonitorFile]::MoveFileEx($stage,$file,9)) { throw 'Cannot install protected monitor key.' }
    } finally {
        $rng.Dispose()
        [Array]::Clear($random,0,$random.Length)
        if ($bytes) { [Array]::Clear($bytes,0,$bytes.Length) }
        if ($stream -and [IO.File]::Exists($stage)) { [IO.File]::Delete($stage) }
    }
}
