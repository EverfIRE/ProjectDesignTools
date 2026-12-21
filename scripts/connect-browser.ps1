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
if ($dnsEntry) {Write-Host '已验证域名证书、签名和所选网卡的服务响应。请确认客户端可解析该域名。'}
else {Write-Host '已验证内网 IP、证书签名和服务响应。'}
$proxy=[Net.WebRequest]::GetSystemWebProxy()
$proxyUsed=!$proxy.IsBypassed($uri)
if ($proxyUsed) {Write-Warning "系统代理将接管该地址。如果浏览器连接中断，请在所用代理的直连列表加入 $domain。"}
if (!$trusted) {Write-Warning '当前 Windows 用户尚未信任该服务的证书。'}
if ($CheckOnly) {return}
if (!(Confirm-LuojianChange '请与服务器显示或管理员单独提供的根证书指纹逐位核对。确认一致并继续吗？')) {
    Write-Host '未修改任何设置。'
    return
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
        Write-Host '已追加该地址。请完全退出并重开浏览器；第三方代理或自动代理仍需单独确认直连规则。'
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
Write-Host "浏览器访问地址  $Url"
