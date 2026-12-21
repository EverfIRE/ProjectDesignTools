# Local console launcher. The secret is read only from this Windows user's profile.
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
$address='http://127.0.0.1:3211/'
$keyFile=Join-Path $env:LOCALAPPDATA 'Luojian\Admin\access.key'
$manual='无法安全切换管理程序。请先关闭旧管理页，等待 10 秒后重试。若仍失败，请用 netstat -ano | findstr :3211 查看监听进程的 PID。在任务管理器“详细信息”中核对 PID、用户名和命令行，仅在确认是自己的旧版 node.exe scripts/server-admin.mjs 且没有正在执行的操作后结束该进程，再运行 manage-server.ps1。请勿结束项目服务进程。'
function Get-LuojianConsole {
    try {return Invoke-RestMethod -Uri ($address+'identity') -TimeoutSec 2 -MaximumRedirection 0 -DisableKeepAlive}
    catch {return $null}
}
function Get-LuojianConsoleKey($Identity) {
    if (!$Identity -or ![IO.File]::Exists($keyFile)) { throw $manual }
    $key=[IO.File]::ReadAllText($keyFile).Trim()
    $sha=[Security.Cryptography.SHA256]::Create()
    try {$expected=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','')}
    finally {$sha.Dispose()}
    if ($key -cnotmatch '^[a-f0-9]{64}$' -or $Identity.fingerprint -isnot [string] -or $Identity.fingerprint -ine $expected) { throw $manual }
    return $key
}
function Get-LuojianConsoleListener {
    $listeners=@(Get-NetTCPConnection -LocalPort 3211 -State Listen)
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') { throw $manual }
    return $listeners[0].OwningProcess
}
function Stop-LuojianLegacyConsole {
    $target=$null
    try {
        $ownerId=Get-LuojianConsoleListener
        $target=Get-Process -Id $ownerId
        # Retain a handle through verification and termination to prevent PID reuse.
        [void]$target.Handle
        $item=Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId"
        $owner=Invoke-CimMethod -InputObject $item -MethodName GetOwnerSid
        if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or
            $item.Name -ine 'node.exe' -or !$item.ExecutablePath -or $target.Path -ine $item.ExecutablePath -or
            $target.MainModule.FileVersionInfo.ProductName -ine 'Node.js') { throw $manual }
        $exe=[regex]::Escape($item.ExecutablePath)
        if ($item.CommandLine -notmatch ('^(?:"'+$exe+'"|'+$exe+')\s+(?:"scripts/server-admin\.mjs"|scripts/server-admin\.mjs)$')) { throw $manual }
        $again=Get-LuojianConsole
        $consoleKey=Get-LuojianConsoleKey $again
        if (($again.PSObject.Properties['protocol'] -and $again.protocol -notin @(2,3,4,5,6,7,8,9)) -or (Get-LuojianConsoleListener) -ne $ownerId -or $target.HasExited) { throw $manual }
        if ($again.protocol -in @(2,3,4,5,6,7,8,9)) {
            $state=Invoke-RestMethod -Uri ($address+'status') -Headers @{Authorization=('Bearer '+$consoleKey)} -TimeoutSec 6 -MaximumRedirection 0 -DisableKeepAlive
            if ($state.busy -isnot [bool] -or $state.busy -or (Get-LuojianConsoleListener) -ne $ownerId -or $target.HasExited) { throw $manual }
        }
        # An open HTTP connection may carry a service or data migration request.
        if (Get-NetTCPConnection -LocalPort 3211 -OwningProcess $ownerId | Where-Object State -eq 'Established') { throw $manual }
        $target.Kill()
        if (!$target.WaitForExit(5000)) { throw $manual }
    } catch { throw $manual }
    finally { if ($target) { $target.Dispose() } }
}

$identity=Get-LuojianConsole
if ($identity) {
    [void](Get-LuojianConsoleKey $identity)
    if (!$identity.PSObject.Properties['protocol'] -or $identity.protocol -in @(2,3,4,5,6,7,8,9)) {
        Stop-LuojianLegacyConsole
        $identity=$null
    }
}
if (!$identity) {
    $node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $process=Start-Process -FilePath $node -ArgumentList 'scripts/server-admin.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    for($i=0;$i -lt 30;$i++){
        Start-Sleep -Milliseconds 200
        $identity=Get-LuojianConsole
        if($identity -or $process.HasExited){break}
    }
}
$key=Get-LuojianConsoleKey $identity
if ($identity.protocol -ne 10) { throw $manual }
Start-Process -FilePath ($address+'#'+$key)
