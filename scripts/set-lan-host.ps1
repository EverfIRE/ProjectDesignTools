# Optional local fallback. Prefer a DNS A record on the LAN.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory = $true)]
    [string]$Address,
    [string]$Domain = 'luojian.Project.home'
)
$ErrorActionPreference = 'Stop'
$ip = [System.Net.IPAddress]::Parse($Address)
if ($ip.ToString() -cne $Address -or $ip.AddressFamily -ne 'InterNetwork' -or
    $Address -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') {
    throw 'Use the LAN IPv4 address printed by Luojian.'
}
if ($Domain.Length -gt 253 -or $Domain -cnotmatch '\A(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z][A-Za-z0-9-]{0,62}\z') {
    throw 'Invalid DNS name. Supply only a hostname without a URL or port.'
}
$hostsFile = Join-Path ([Environment]::SystemDirectory) 'drivers\etc\hosts'
$original = [System.IO.File]::ReadAllBytes($hostsFile)
if ($original -contains 0) { throw 'Unexpected hosts file encoding.' }
$found = $false
foreach ($line in ([System.Text.Encoding]::ASCII.GetString($original) -split '\r?\n')) {
    $fields = @((($line -split '#', 2)[0].Trim()) -split '\s+')
    if ($fields.Count -lt 2) { continue }
    foreach ($aliasName in $fields[1..($fields.Count - 1)]) {
        if ($aliasName.TrimEnd('.') -ieq $Domain) {
            if ($fields[0].TrimStart('?') -ne $Address) { throw 'A different local address already exists for this name. No changes made.' }
            $found = $true
        }
    }
}
if ($found) { Write-Output 'The requested mapping already exists.'; return }
if ($PSCmdlet.ShouldProcess($hostsFile, "Add only $Address $Domain")) {
    $backup = $hostsFile + '.luojian-' + [guid]::NewGuid().ToString('N') + '.bak'
    [System.IO.File]::Copy($hostsFile, $backup, $false)
    $stream = [System.IO.File]::Open($hostsFile, 'Open', 'ReadWrite', 'Read')
    try {
        $current = [byte[]]::new($original.Length)
        if ($stream.Length -ne $original.Length -or $stream.Read($current, 0, $current.Length) -ne $current.Length -or
            [Convert]::ToBase64String($current) -cne [Convert]::ToBase64String($original)) { throw 'The hosts file changed. Retry.' }
        $entry = [System.Text.Encoding]::ASCII.GetBytes("`r`n$Address`t$Domain # Luojian LAN`r`n")
        $stream.Write($entry, 0, $entry.Length)
        $stream.Flush($true)
    } finally { $stream.Dispose() }
    Write-Output "Added $Domain -> $Address. Backup: $backup"
}
