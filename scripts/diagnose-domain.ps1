# Read-only DuckDNS checks. Connect to the selected adapter using the domain
# for SNI, certificate validation and HTTP Host. Separately try the normal URL.
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) { $env:PSModulePath="$PSHOME\Modules" }
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
    $file=Join-Path (Split-Path -Parent $PSScriptRoot) 'domain-check.json'
    if ((Get-Item -LiteralPath $file).Length -gt 1024) { throw 'size' }
    $settings=[IO.File]::ReadAllText($file) | ConvertFrom-Json
    $domain=$settings.domain
    $address=$settings.address
    $expected=$settings.fingerprint
    if ($null -ne $expected -and ($expected -isnot [string] -or $expected -cnotmatch '\A(?:[0-9A-F]{2}:){31}[0-9A-F]{2}\z')) { throw 'fingerprint' }
    if ($domain -isnot [string] -or $domain -cnotmatch '\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.duckdns\.org\z' -or
        $address -isnot [string] -or $address -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' -or
        [Net.IPAddress]::Parse($address).ToString() -cne $address) { throw 'target' }
} catch {
    Write-Host '[CONFIG_FAIL] 请完整解压管理员提供的诊断包，保持文件目录不变。'
    exit 2
}
Write-Host "域名 https://$domain   预期网卡 $address   仅向可信管理员反馈结果。"
if (!$expected) { Write-Host '[TLS_NO_REFERENCE] 未提供站点证书参考值，只能对照两条路径，无法排除相同的代理。' }
function Show-LuojianRoute([string]$Target) {
    if (!(Get-Command Find-NetRoute -ErrorAction SilentlyContinue)) {return}
    try {
        $items=@(Find-NetRoute -RemoteIPAddress $Target -ErrorAction Stop)
        $route=$items | Where-Object {$_.DestinationPrefix} | Select-Object -First 1
        if (!$route.InterfaceAlias) {throw 'route'}
        $label=($route.InterfaceAlias -replace '[\x00-\x1f\x7f]','').Trim()
        Write-Host "[ROUTE] $Target  →  $label  $($route.DestinationPrefix)"
    } catch {Write-Host "[ROUTE_UNKNOWN] 无法确定到 $Target 的出站网卡。"}
}
Show-LuojianRoute $address
try {
    $proxy=[Net.WebRequest]::GetSystemWebProxy()
    if (!$proxy.IsBypassed([Uri]"https://$domain/")) {
        Write-Host '[PROXY_USED] 系统代理接管此域名。请核对规则模式下该域名是否使用 DIRECT。'
    } else {Write-Host '[PROXY_DIRECT] 系统代理对此域名直连。VPN 或 TUN 仍可能接管路由。'}
} catch {Write-Host '[PROXY_UNKNOWN] 无法读取系统代理状态。'}
try {
    $lookup=[Net.Dns]::GetHostAddressesAsync($domain)
    if (!$lookup.Wait(5000)) { throw 'timeout' }
    $answers=@($lookup.Result | ForEach-Object { $_.ToString() } | Select-Object -Unique)
    if (!$answers.Count) { throw 'empty' }
    $dnsOK=$answers.Count -eq 1 -and $answers[0] -eq $address
    if ($dnsOK) { Write-Host '[DNS_OK] 系统解析与预期网卡一致。' }
    else {
        Write-Host ('[DNS_MISMATCH] 系统解析为 '+(($answers | Select-Object -First 8) -join '、')+'。检查 DNS 缓存、代理、VPN 或内网地址过滤。虚拟代理地址可能仍可访问，以下方域名实测为准。')
        $virtual=$answers | Where-Object {$_ -match '^198\.(18|19)\.'} | Select-Object -First 1
        if ($virtual) {
            Write-Host '[VIRTUAL_DNS] 结果位于常用的 Fake-IP 地址段。若使用 Clash，请查看连接记录中此域名的实际出站策略。'
            Show-LuojianRoute $virtual
        }
    }
} catch { Write-Host '[DNS_FAIL] 系统解析失败或超时。请核对域名、内网 DNS 和代理。' }

function Test-LuojianHealth([IO.Stream]$Stream,[bool]$Headers) {
    # The native listener sends a small JSON body with Content-Length. Bound
    # the entire read, never print an upstream page, header or exception.
    $buffer=[byte[]]::new(12288)
    $count=0
    $watch=[Diagnostics.Stopwatch]::StartNew()
    do {
        if ($watch.ElapsedMilliseconds -gt 6000 -or $count -eq $buffer.Length) { throw 'limit' }
        $n=$Stream.Read($buffer,$count,$buffer.Length-$count)
        $count+=$n
    } while ($n -gt 0)
    $raw=[Text.Encoding]::UTF8.GetString($buffer,0,$count)
    if ($Headers) {
        $parts=$raw -split "`r`n`r`n",2
        if ($parts.Count -ne 2 -or $parts[0] -notmatch '^HTTP/1\.[01] 200 ') { throw 'status' }
        $raw=$parts[1]
    }
    if ($raw.Length -gt 4096) { throw 'size' }
    $body=$raw | ConvertFrom-Json
    if ($body.ok -isnot [bool] -or !$body.ok -or $body.version -isnot [string] -or
        $body.version -cnotmatch '\A[0-9][0-9A-Za-z._+-]{0,63}\z') { throw 'service' }
    return $body.version
}

function Get-LuojianLeaf([Security.Cryptography.X509Certificates.X509Certificate]$Certificate) {
    if (!$Certificate) { return $null }
    $sha=[Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Certificate.GetRawCertData())).Replace('-',':') }
    finally { $sha.Dispose() }
}

# This comparison supplements Windows chain and name validation. A reference
# supplied by the diagnostic ZIP never grants trust to an unknown issuer.
function Confirm-LuojianLeaf($Certificate,$Fingerprint,[string]$Mode) {
    if (!$Fingerprint) {
        Write-Host "[TLS_UNVERIFIED] $Mode 未读取到站点证书，无法确认目标。请暂停登录并核对代理和浏览器证书。"
    } elseif ($Certificate.Issuer -match 'Luojian Workspace Local CA') {
        Write-Host "[TLS_LOCAL_CA] $Mode 收到了络简本地证书，请暂停登录并核对 DuckDNS 的公开证书与 443 监听。"
    } elseif ($expected -and $Fingerprint -cne $expected) {
        Write-Host "[TLS_DIFFERENT] $Mode 站点证书与诊断包不一致，请暂停登录，核对签发者和代理。续签后请重新下载诊断包。"
    } elseif ($directLeaf -and $Fingerprint -cne $directLeaf) {
        Write-Host '[TLS_DIFFERENT] 域名访问与网卡直连的站点证书不同。请暂停登录，核对代理、目标地址和证书签发者。'
    } elseif (!$expected -and !$directLeaf) {
        Write-Host '[TLS_UNVERIFIED] 无法取得直连证书且缺少参考值，未能确认目标。请下载带证书参考值的诊断包。'
    } else { return $true }
    return $false
}

$directLeaf=$null
$directOK=$false
$client=[Net.Sockets.TcpClient]::new()
$ssl=$null
$step='TCP'
try {
    if (!$client.ConnectAsync([Net.IPAddress]::Parse($address),443).Wait(5000)) { throw 'timeout' }
    Write-Host '[TCP_OK] 已连接预期网卡的 TCP 443。'
    $step='TLS'
    $ssl=[Net.Security.SslStream]::new($client.GetStream(),$false)
    $ssl.ReadTimeout=5000
    $ssl.WriteTimeout=5000
    if (!$ssl.AuthenticateAsClientAsync($domain).Wait(6000)) { throw 'timeout' }
    $directLeaf=Get-LuojianLeaf $ssl.RemoteCertificate
    if (!(Confirm-LuojianLeaf $ssl.RemoteCertificate $directLeaf '网卡直连')) { $step='CERT'; throw 'certificate' }
    Write-Host '[TLS_OK] 直连时系统已验证域名和证书链。'
    $step='HEALTH'
    $query=[Text.Encoding]::ASCII.GetBytes("GET /api/v1/health HTTP/1.1`r`nHost: $domain`r`nConnection: close`r`n`r`n")
    $ssl.Write($query,0,$query.Length)
    $version=Test-LuojianHealth $ssl $true
    $directOK=$true
    Write-Host "[HEALTH_OK] 指定网卡的络简健康接口正常，版本 $version。"
} catch {
    switch ($step) {
        'TCP' { Write-Host '[TCP_FAIL] 未能连接指定网卡的 443。核对监听地址、端口、防火墙入站规则、访客网络和无线隔离。' }
        'TLS' { Write-Host '[TLS_FAIL] 直连 TLS 握手或证书验证失败。核对服务器证书链、域名、系统时间和安全代理。请勿跳过警告。' }
        'HEALTH' { Write-Host '[HEALTH_FAIL] 证书验证通过，但未收到络简健康响应。核对 443 对应的服务和反向代理。' }
    }
} finally {
    if ($ssl) { $ssl.Dispose() }
    $client.Dispose()
}

$domainOK=$false
$response=$null
$request=$null
$http=$null
try {
    $url="https://$domain/api/v1/health"
    if ($PSVersionTable.PSVersion.Major -ge 7 -and [Environment]::Version.Major -ge 5) {
        # Modern .NET does not populate ServicePoint.Certificate. Observe the
        # authenticated stream for this request without altering TLS validation.
        if (!('LuojianHealthHandler' -as [type])) {
            Add-Type -TypeDefinition @'
using System.Net.Http;
using System.Net.Security;
using System.Threading.Tasks;
public sealed class LuojianHealthHandler {
    public byte[] Leaf;
    public HttpClient CreateClient() {
        var handler = new SocketsHttpHandler { AllowAutoRedirect = false };
        handler.PlaintextStreamFilter = (context, token) => {
            var ssl = context.PlaintextStream as SslStream;
            Leaf = ssl?.RemoteCertificate?.GetRawCertData();
            return new ValueTask<System.IO.Stream>(context.PlaintextStream);
        };
        return new HttpClient(handler) { MaxResponseContentBufferSize = 4096 };
    }
}
'@
        }
        $probe=[LuojianHealthHandler]::new()
        $http=$probe.CreateClient()
        $http.Timeout=[TimeSpan]::FromSeconds(8)
        $response=$http.GetAsync($url).GetAwaiter().GetResult()
        $certificate=$null
        if ($probe.Leaf) { $certificate=[Security.Cryptography.X509Certificates.X509Certificate2]::new($probe.Leaf) }
        $stream=$response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    } else {
        $request=[Net.WebRequest]::Create($url)
        $request.Timeout=8000
        $request.ReadWriteTimeout=5000
        $request.AllowAutoRedirect=$false
        $request.UseDefaultCredentials=$false
        $request.KeepAlive=$false
        $response=$request.GetResponse()
        $certificate=$request.ServicePoint.Certificate
        $stream=$response.GetResponseStream()
    }
    $normalLeaf=Get-LuojianLeaf $certificate
    if (!(Confirm-LuojianLeaf $certificate $normalLeaf '域名访问')) { throw 'certificate' }
    if ([int]$response.StatusCode -ne 200) { throw 'status' }
    $version=Test-LuojianHealth $stream $false
    $domainOK=$true
    Write-Host "[DOMAIN_OK] 此机通过域名访问络简成功，版本 $version。若浏览器仍告警，请核对完整 HTTPS 域名、浏览器独立 DNS、代理和证书签发者。"
} catch {
    if ($_.Exception.Message -eq 'certificate') { Write-Host '[DOMAIN_FAIL] 域名访问未通过站点证书比对。' }
    elseif ($directOK) { Write-Host '[DOMAIN_FAIL] 网卡直连成功，常规域名访问失败。请检查 DNS、系统代理和 VPN 是否允许该域名访问内网。' }
    else { Write-Host '[DOMAIN_FAIL] 常规域名访问也未通过，请结合上方检查结果联系管理员。' }
} finally {
    if ($response) { $response.Dispose() }
    if ($request) { $request.Abort() }
    if ($http) { $http.Dispose() }
}
if (!$domainOK) { exit 1 }
exit 0
