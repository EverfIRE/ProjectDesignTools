# Windows browser enrollment. This script is also used on the server.
[CmdletBinding()]
param([string]$Url, [string]$Address, [string]$CaFile, [switch]$CheckOnly, [switch]$Server)
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
. (Join-Path $PSScriptRoot 'lan-target.ps1')
function Confirm-LuojianChange([string]$Question) {
    if ($CheckOnly) {return $false}
    return (Read-Host "$Question [y/N]") -match '^\s*y(es)?\s*$'
}
function Get-LuojianResolution {
    try {[Net.Dns]::GetHostAddresses($domain) | ForEach-Object {$_.IPAddressToString}} catch {return}
}
function Test-LuojianConnection {
    try {return [LanCertificateProbe]::Verify($Address,$uri.Port,$domain,$ca)}
    catch {
        $cause=$_.Exception.GetBaseException().Message
        throw "无法通过 $Address 连接端口 $($uri.Port) 并核实 $domain 的 HTTPS 证书。请检查服务器监听范围、局域网地址、防火墙和接入包版本。$cause"
    }
}
Write-Host "络简  $Url"
Write-Host "局域网 IP  $Address"
Write-Host "根证书 SHA-256  $pin"
Add-Type -Path (Join-Path $PSScriptRoot 'LanCertificateProbe.cs')
$trusted=Test-LuojianConnection
Write-Host '已通过指定 IP 验证服务、域名和证书签名。'
$found=@(Get-LuojianResolution)
$resolved=($found.Count -gt 0 -and @($found | Where-Object {$_ -ne $Address}).Count -eq 0)
if ($resolved) {Write-Host "本机域名解析正确  $domain → $Address"}
elseif ($found.Count) {Write-Warning "域名解析为 $($found -join ', ')，预期为 $Address。"}
else {Write-Warning "本机无法解析 $domain。"}
$proxy=[Net.WebRequest]::GetSystemWebProxy()
$proxyUsed=!$proxy.IsBypassed($uri)
if ($proxyUsed) {Write-Warning "系统代理将接管该地址。如果浏览器连接中断，请在所用代理的直连列表加入 $domain。"}
if (!$trusted) {Write-Warning '当前 Windows 用户尚未信任该服务的证书。'}
if ($CheckOnly) {return}
if (!(Confirm-LuojianChange '请与服务器显示或管理员单独提供的根证书指纹逐位核对。确认一致并继续吗？')) {
    Write-Host '未修改任何设置。'
    return
}
if (!$resolved -and (Confirm-LuojianChange "允许备份并向本机 hosts 添加 $domain → $Address 吗？需要管理员确认。")) {
    $helper=Join-Path $PSScriptRoot 'set-lan-host.ps1'
    $arguments=@('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"'+$helper+'"'),'-Address',$Address,'-Domain',$domain)
    try {
        $proc=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
        if ($proc.ExitCode) {throw '请核实是否有同名的旧记录、管理员授权或终端策略限制。'}
        $found=@(Get-LuojianResolution)
        $resolved=($found.Count -gt 0 -and @($found | Where-Object {$_ -ne $Address}).Count -eq 0)
        if ($resolved) {Write-Host "已验证本机解析  $domain → $Address"}
        else {Write-Warning '写入后尚未解析到所选地址。请检查本机 DNS 缓存和代理软件。'}
    } catch {Write-Warning "未完成 hosts 设置。$($_.Exception.Message)"}
}
if ($proxyUsed) {
    $internet='HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    $current=Get-ItemProperty -LiteralPath $internet
    $previous=[string]$current.ProxyOverride
    if ($current.ProxyEnable -eq 1 -and !$current.AutoConfigURL -and ($previous -split ';') -notcontains $domain -and
        (Confirm-LuojianChange "将 $domain 单独加入当前 Windows 用户的手动代理例外吗？其他地址和代理设置保留。")) {
        if ([string](Get-ItemProperty -LiteralPath $internet).ProxyOverride -cne $previous) {throw '代理设置已改变，请稍后重新运行。'}
        $next=($previous.TrimEnd(';')+';'+$domain).TrimStart(';')
        $null=New-ItemProperty -LiteralPath $internet -Name ProxyOverride -Value $next -PropertyType String -Force
        Write-Host '已追加该域名。请完全退出并重开浏览器；第三方代理或自动代理仍需单独确认直连规则。'
    }
}
if (!$trusted -and (Confirm-LuojianChange '将已核对的根证书加入当前用户的受信任根证书存储吗？请仅信任由你认可的管理员管理的根证书。')) {
    $store=[Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
    try {$store.Open('ReadWrite');$store.Add($ca)} finally {$store.Close()}
    $trusted=Test-LuojianConnection
}
if (!$trusted) {Write-Warning '尚未确认证书信任，请检查证书提示和组织策略。'}
if ($Server -and (Confirm-LuojianChange "若其他电脑连内网 IP 也打不开，是否允许本地子网访问络简 TCP $($uri.Port)？仅限所选 IP 的专用或域网络，需要管理员确认。")) {
    $helper=Join-Path $PSScriptRoot 'allow-lan.ps1'
    $arguments=@('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"'+$helper+'"'),'-Address',$Address,'-Port',$uri.Port)
    try {
        $proc=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
        if ($proc.ExitCode) {throw '请核对网络类别、组织策略和程序目录。公用网络不会添加该规则。'}
        Write-Host "已设置或找到入站规则 LuojianWorkspace-LAN-$Address-$($uri.Port)，请在另一台电脑复测。"
    } catch {Write-Warning "未确认入站规则。$($_.Exception.Message)"}
}
if (!$resolved) {
    $direct=[UriBuilder]::new('https',$Address,$uri.Port).Uri.GetLeftPart('Authority')
    Write-Warning "域名尚未就绪。可先尝试 $direct，请联系管理员配置内网 DNS。"
}
else {Write-Host "浏览器访问地址  $Url"}
if (!$Server -and $trusted -and $resolved -and (Test-Path -LiteralPath (Join-Path $root 'open-luojian.cmd'))) {
    Write-Host '使用当前电脑的登录名进入工作空间，请双击接入包中的 open-luojian.cmd。'
}
