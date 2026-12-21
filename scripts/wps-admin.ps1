# Local WPS management bridge. Request/response frames are single ASCII lines
# (Base64-encoded UTF-8 JSON), including on machines with a legacy code page.
[CmdletBinding()]
param([ValidatePattern('\A[a-f0-9]{32}\z')][string]$Pipe)
$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$PSHOME\Modules"
$ProgressPreference = 'SilentlyContinue'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

function Invoke-LuojianWpsSettings {
    if (!$admin) { throw 'admin' }
    $root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).ProviderPath
    $base = Join-Path $env:ProgramFiles 'LuojianWorkspaceService'
    $settings = Join-Path $base 'service.json'
    if (![IO.File]::Exists($settings) -or ([IO.File]::ReadAllText($settings) | ConvertFrom-Json).Root -ine $root) { throw 'service' }
    if ((Get-Item -LiteralPath $base -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'service' }
    $action = $wpsRequest.action
    $configure = Join-Path $PSScriptRoot 'configure-wps.ps1'
    if ($action -ceq 'maintenance-accounts') {
        # Keep this branch independent from WPS settings and service restarts.
        $store = Join-Path $base 'maintenance'
        [void][IO.Directory]::CreateDirectory($store)
        if ((Get-Item -LiteralPath $store -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'service' }
        & "$env:SystemRoot\System32\icacls.exe" $store /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
        if ($LASTEXITCODE) { throw 'admin' }
        $env:NODE_OPTIONS=''
        $env:NODE_PATH=''
        $node = Join-Path $base 'node.exe'
        $tool = Join-Path $PSScriptRoot 'maintenance-accounts.mjs'
        $answer = $frame | & $node $tool
        if ($LASTEXITCODE -or !$answer) { throw 'failed' }
        return ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($answer)) | ConvertFrom-Json)
    }
    if ($action -ceq 'read') { return (& $configure -FromConsole) }
    if ($action -cnotin @('save','remove')) { throw 'failed' }

    # This non-shareable file carries no data. Recheck the version under lock.
    $stream = [IO.FileStream]::new((Join-Path $base 'wps-admin.lock'),[IO.FileMode]::CreateNew,
        [IO.FileAccess]::ReadWrite,[IO.FileShare]::None,4096,[IO.FileOptions]::DeleteOnClose)
    try {
        $state = (Get-Service -Name LuojianWorkspace).Status
        if ($state -notin @('Running','Stopped')) { throw 'busy' }
        & $configure -FromConsole | Out-Null
        $wpsRequest = @{action='read'}
        $result = & $configure -FromConsole
        $result.restarted = $false
        if ($state -eq 'Running') {
            try {
                & (Join-Path $PSScriptRoot 'windows-service.ps1') -Action Restart | Out-Null
                if ((Get-Service -Name LuojianWorkspace).Status -ne 'Running') { throw 'restart' }
                $result.restarted = $true
            } catch { throw 'restart' }
        }
        return $result
    } finally { $stream.Dispose() }
}

function Invoke-LuojianWpsFrame {
    try {
        if (!$frame -or $frame.Length -gt 65536) { throw 'failed' }
        $bytes = [Convert]::FromBase64String($frame)
        $wpsRequest = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
        $result = Invoke-LuojianWpsSettings
    } catch {
        $code = $_.Exception.Message
        if ($code -cnotin @('admin','service','busy','stale','changed','secret','damaged','restart')) { $code = 'failed' }
        $result = @{error=$code}
    } finally {
        if ($bytes) { [Array]::Clear($bytes,0,$bytes.Length) }
        $wpsRequest = $null
    }
    return [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $result -Compress)))
}

function Invoke-LuojianWpsElevation {
    # Only the elevated process launched below may receive the payload.
    Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class LuojianWpsPipePeer {
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out uint processId);
}
'@
    $name = [guid]::NewGuid().ToString('N')
    $acl = [IO.Pipes.PipeSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-2'),'FullControl','Deny'))
    $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'),'FullControl','Allow'))
    $stream = [IO.Pipes.NamedPipeServerStream]::new("LuojianWps-$name",'InOut',1,'Byte','Asynchronous',4096,4096,$acl)
    try {
        $pending = $stream.BeginWaitForConnection($null,$null)
        $params = @('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',('"'+$PSCommandPath+'"'),'-Pipe',$name)
        try { $child = Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList $params -Verb RunAs -WindowStyle Hidden -PassThru }
        catch { throw 'admin' }
        if (!$pending.AsyncWaitHandle.WaitOne(15000)) { throw 'failed' }
        $stream.EndWaitForConnection($pending)
        [uint32]$peer = 0
        if (![LuojianWpsPipePeer]::GetNamedPipeClientProcessId($stream.SafePipeHandle,[ref]$peer) -or $peer -ne $child.Id -or $child.HasExited) { throw 'admin' }
        $writer = [IO.StreamWriter]::new($stream,[Text.Encoding]::ASCII)
        $writer.WriteLine($frame)
        $writer.Flush()
        $response = [IO.StreamReader]::new($stream,[Text.Encoding]::ASCII).ReadLine()
        if (!$response) { throw 'failed' }
        return $response
    } finally { $stream.Dispose() }
}

try {
    if ($PSVersionTable.PSEdition -ne 'Desktop' -or ![Environment]::Is64BitProcess) { throw 'failed' }
    if ($Pipe) {
        if (!$admin) { throw 'admin' }
        # Identification prevents the non-elevated pipe owner impersonating this process.
        $channel = [IO.Pipes.NamedPipeClientStream]::new('.', "LuojianWps-$Pipe",'InOut','Asynchronous','Identification')
        try {
            $channel.Connect(10000)
            $read = [IO.StreamReader]::new($channel,[Text.Encoding]::ASCII).ReadLineAsync()
            if (!$read.Wait(15000)) { throw 'failed' }
            $frame = $read.Result
            $writer = [IO.StreamWriter]::new($channel,[Text.Encoding]::ASCII)
            $writer.WriteLine((Invoke-LuojianWpsFrame))
            $writer.Flush()
        } finally { $channel.Dispose() }
    } else {
        $frame = [Console]::ReadLine()
        $response = if ($admin) { Invoke-LuojianWpsFrame } else { Invoke-LuojianWpsElevation }
        [Console]::WriteLine($response)
    }
} catch {
    $code = if ($_.Exception.Message -ceq 'admin') { 'admin' } else { 'failed' }
    [Console]::WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"error":"'+$code+'"}')))
} finally { $frame=$null }
