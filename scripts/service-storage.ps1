# Shared by the elevated controller and isolated migration tests.
function Test-LuojianStoragePath([string]$Source, [string]$Target, [string]$Root) {
    if ($Target -notmatch '^[A-Za-z]:\\[^\\]' -or $Target.Length -gt 240 -or $Target.Substring(2) -match '[:*?"<>|/\x00-\x1f]' -or
        $Target -match '(?:[. ](?:\\|$)|\\(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|\\|$))') {throw 'Choose a dedicated absolute local folder.'}
    $dest=[IO.Path]::GetFullPath($Target).TrimEnd('\')
    $drive=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($dest))
    if (!$drive.IsReady -or $drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -notin @('NTFS','ReFS')) {throw 'Use a fixed NTFS or ReFS drive.'}
    foreach ($other in @($Source,$Root,$env:SystemRoot,$env:ProgramFiles,${env:ProgramFiles(x86)},$env:ProgramData)) {
        if (!$other) {continue}
        $otherPath=[IO.Path]::GetFullPath($other).TrimEnd('\')+'\'
        if (($dest+'\').StartsWith($otherPath,[StringComparison]::OrdinalIgnoreCase) -or
            $otherPath.StartsWith($dest+'\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Use a separate folder outside the installation and current data.'}
    }
    foreach ($pathToCheck in @($Source,$dest)) {
        $dir=[IO.DirectoryInfo]::new($pathToCheck)
        while ($dir) {
            if ($dir.Exists -and ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Linked folders are not supported.'}
            $dir=$dir.Parent
        }
    }
    if (![IO.Directory]::Exists($Source) -or [IO.File]::Exists($dest) -or
        ([IO.Directory]::Exists($dest) -and [IO.Directory]::GetFileSystemEntries($dest).Length)) {throw 'Check the source and choose an empty destination.'}
    return $dest
}
function Copy-LuojianStorageTree([string]$Source,[string]$Target) {
    foreach ($item in [IO.DirectoryInfo]::new($Source).EnumerateFileSystemInfos()) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Data contains a linked file or folder.'}
        if ($item.Name -eq '.linkweave.lock') {continue}
        if ($item.Name -eq '.linkweave.recovery.lock') {throw 'Data directory still in use.'}
        $out=Join-Path $Target $item.Name
        if ($item -is [IO.DirectoryInfo]) {
            if ([IO.Directory]::Exists($out)) {throw 'Destination changed during copy.'}
            [void][IO.Directory]::CreateDirectory($out)
            Copy-LuojianStorageTree $item.FullName $out
        } else {
            [IO.File]::Copy($item.FullName,$out,$false)
            if ((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash) {
                throw 'Storage copy failed verification. Original files retained.'
            }
        }
    }
}
function Copy-LuojianServiceData([string]$Source,[string]$Target,[string]$Root) {
    if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
    $dest=Test-LuojianStoragePath $Source $Target $Root
    # The target will include the CA key. Limit access before writing any data.
    [void][IO.Directory]::CreateDirectory($dest)
    $acl=Get-Acl -LiteralPath $dest
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleSpecific($rule) }
    foreach ($sid in @('S-1-5-18','S-1-5-32-544',[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    }
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new('NT SERVICE\LuojianWorkspace','Modify','ContainerInherit,ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $dest -AclObject $acl
    $null=Test-LuojianStoragePath $Source $dest $Root
    $lock=[IO.FileStream]::new((Join-Path $Source '.linkweave.lock'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::DeleteOnClose)
    try {Copy-LuojianStorageTree $Source $dest}
    finally {$lock.Dispose()}
    return $dest
}
