# Local console launcher. The secret is read only from this Windows user's profile.
$ErrorActionPreference='Stop'
# Node or a PowerShell 7 caller can otherwise put incompatible modules first.
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
$address='http://127.0.0.1:3211/'
$keyFile=Join-Path $env:LOCALAPPDATA 'Luojian\Admin\access.key'
function Get-LuojianConsole {
    try {return (Invoke-RestMethod -Uri ($address+'identity') -TimeoutSec 2).fingerprint}
    catch {return $null}
}
$identity=Get-LuojianConsole
if (!$identity) {
    $node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $process=Start-Process -FilePath $node -ArgumentList 'scripts/server-admin.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    for($i=0;$i -lt 30;$i++){
        Start-Sleep -Milliseconds 200
        $identity=Get-LuojianConsole
        if($identity -or $process.HasExited){break}
    }
}
$key=[IO.File]::ReadAllText($keyFile).Trim()
$sha=[Security.Cryptography.SHA256]::Create()
try {$expected=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','')}
finally {$sha.Dispose()}
if ($key -notmatch '^[a-f0-9]{64}$' -or $identity -ine $expected) {throw 'Management port in use or service belongs to another user.'}
Start-Process -FilePath ($address+'#'+$key)
