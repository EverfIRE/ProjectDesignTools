# Collect evidence on the server or, optionally, inside an exported client kit.
# No elevated privileges, proxy changes, certificate imports or firewall edits.
[CmdletBinding()]
param([string]$Url,[string]$Address,[string]$CaFile,[switch]$Server,[switch]$NoDomain,[switch]$HttpUnavailable,
      [ValidateRange(0,65535)][int]$ServicePort=0,[string]$HttpUrl,
      [string]$ReportDirectory=(Join-Path $env:USERPROFILE 'Downloads'))
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -eq 5) {$env:PSModulePath="$PSHOME\Modules"}
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
. (Join-Path $PSScriptRoot 'lan-target.ps1')
$role=if($Server){'server'}else{'client'}
$lines=[Collections.Generic.List[string]]::new()
function Record-Luojian([string]$Code,[string]$Detail) {
    $line="[$Code] $Detail"
    $lines.Add($line)
    Write-Host $line
}
$meta=Join-Path $root 'lan-network.json'
$prefixLength=0
if (!$Server -and (Test-Path -LiteralPath $meta)) {
    $info=[IO.File]::ReadAllText($meta) | ConvertFrom-Json
    if (!$ServicePort -and $info.servicePort -ge 1 -and $info.servicePort -le 65535) {$ServicePort=[int]$info.servicePort}
    $prefixLength=[int]$info.prefixLength
    $HttpUrl=[string]$info.httpUrl
}
$lines.Add('络简局域网诊断  '+$role+'  '+[DateTimeOffset]::Now.ToString('s'))
if (!$NoDomain) {Record-Luojian 'TARGET' "$Url  →  $Address"}
else {Record-Luojian 'DOMAIN_OFF' "未启用 HTTPS 自定义域名。所选 IP 为 $Address。"}
if ($HttpUnavailable) {Record-Luojian 'HTTP_IP_FAIL' '未找到已配置的 IP 入口。请核对网卡地址、端口 80 和 3212。'}
elseif ($Server -and !$HttpUrl) {Record-Luojian 'HTTP_IP_OFF' '所选网卡未启用同子网 HTTP 入口。'}
Record-Luojian 'CA_SHA256' $pin
$messages=@{
    IP_OK='已按指定 IP 直连，域名、签名和络简健康接口均通过。'
    TCP_TIMEOUT='等待超时。核对网卡 IP、服务器入站规则、访客 Wi-Fi、无线隔离和网络路由。'
    TCP_REFUSED='连接被拒绝。核对 IP、监听端口、服务状态和主动拒绝规则。'
    TCP_UNREACHABLE='无法到达主机或网络。核对网段、网关、VPN 和无线隔离。'
    TCP_ERROR='TCP 连接失败。核对所选地址和网络策略。'
    TLS_HANDSHAKE='TCP 已连接，TLS 握手未完成。检查该端口的服务、代理或拦截软件。'
    TLS_NAME='证书与目标域名不匹配。检查是否接到了其他站点或使用了旧接入包。'
    TLS_CA='证书链与目标根证书不匹配或无效。核实服务器及证书，暂停安装。'
    TLS_DATE='证书有效期校验失败。请核对两端系统时间与证书日期。'
    HTTP_NOT_LUOJIAN='站点签名通过，但络简健康接口没有返回预期结果。'
}
function Check-LuojianServerPort([int]$Port,[string]$BindAddress){
    try{
        $listening=@(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
            Where-Object {$_.LocalAddress -in @($BindAddress,'0.0.0.0','::')})
        if ($listening.Count) {Record-Luojian 'LISTEN_OK' "TCP $Port 正在所选网卡或全部网卡监听。"}
        else {Record-Luojian 'LISTEN_UNCONFIRMED' "未查到该网卡上的 TCP $Port 监听，请检查监听范围或查询权限。"}
    }catch{Record-Luojian 'LISTEN_UNKNOWN' "无法读取 TCP $Port 的监听状态。"}
    try {
        $ruleName="LuojianWorkspace-LAN-$BindAddress-$Port"
        $rule=Get-NetFirewallRule -Name $ruleName -PolicyStore ActiveStore -ErrorAction Stop
        $net=$rule | Get-NetFirewallAddressFilter
        $ports=$rule | Get-NetFirewallPortFilter
        $program=($rule | Get-NetFirewallApplicationFilter).Program
        $expected=(Join-Path $env:ProgramFiles 'LuojianWorkspaceService\node.exe')
        if ($rule.Enabled -eq 'True' -and $rule.Action -eq 'Allow' -and $rule.Direction -eq 'Inbound' -and
            $program -ieq $expected -and $ports.Protocol -eq 'TCP' -and "$($ports.LocalPort)" -eq "$Port" -and
            "$($net.LocalAddress)" -eq $BindAddress -and "$($net.RemoteAddress)" -eq 'LocalSubnet') {
            Record-Luojian 'FW_RULE' "TCP $Port 存在络简本地子网允许规则。仍需排除其他阻止策略和网络隔离。"
        } else {Record-Luojian 'FW_MISMATCH' "TCP $Port 的络简规则与程序、网卡或端口不符。"}
    } catch {
        if ($_.CategoryInfo.Category -eq 'ObjectNotFound') {
            Record-Luojian 'FW_MISSING' "未查到 TCP $Port 的络简专用规则。其他策略仍可能放行，请核对入站规则。"
        } else {Record-Luojian 'FW_UNKNOWN' "无法核实 TCP $Port 的有效规则。可由管理员重新运行诊断。"}
    }
}
if ($Server) {
    try{
        $nic=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Address
        $category=(Get-NetConnectionProfile -InterfaceIndex $nic.InterfaceIndex).NetworkCategory
        Record-Luojian 'ADAPTER' "$Address/$($nic.PrefixLength)  $category"
        if ($category -notin @('Private','DomainAuthenticated')) {
            Record-Luojian 'FW_PUBLIC' '当前网卡不属于专用或域网络，络简不会为其放行。请由管理员确认网络是否可信。'
        }
    }catch{Record-Luojian 'ADAPTER_UNKNOWN' '无法确认网卡和网络类别。'}
    Check-LuojianServerPort $uri.Port $Address
}
if ($HttpUrl) {
    try{
        $direct=[Uri]$HttpUrl
        if ($direct.Scheme -ne 'http' -or $direct.Host -ne $Address -or $direct.UserInfo -or $direct.Fragment -or
            $direct.PathAndQuery -ne '/' -or $direct.Port -notin @(80,3212)) {throw 'Invalid local URL'}
        if ($Server) {Check-LuojianServerPort $direct.Port $Address}
        $request=[Net.HttpWebRequest]::Create($direct.GetLeftPart('Authority')+'/api/v1/health')
        $request.Proxy=$null
        $request.AllowAutoRedirect=$false
        $request.Timeout=4500
        $request.ReadWriteTimeout=4500
        $response=$request.GetResponse()
        try {
            $reader=[IO.StreamReader]::new($response.GetResponseStream())
            $buffer=[char[]]::new(4096)
            $count=$reader.ReadBlock($buffer,0,$buffer.Length)
            $health=[string]::new($buffer,0,$count) | ConvertFrom-Json
            if ([int]$response.StatusCode -ne 200 -or !$health.ok -or !$health.version) {throw 'Not ready'}
            Record-Luojian 'HTTP_IP_OK' "本机直连 $HttpUrl 健康检查通过。HTTP 未加密。"
        }finally{$response.Dispose()}
    }catch{Record-Luojian 'HTTP_IP_FAIL' 'IP 直连未通过。请核对选用的网卡、子网和监听端口。'}
}
if (!$NoDomain) {
$dns=$null
try {$dns=[Net.Dns]::GetHostAddressesAsync($domain)}catch{}
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'LanCertificateProbe.cs')
    $main=[LanCertificateProbe]::Inspect($Address,$uri.Port,$domain,$ca)
    Record-Luojian $main.Code "HTTPS $($uri.Port)  $($messages[$main.Code])"
    $source=$main.Source
    if ($ServicePort -and $ServicePort -ne $uri.Port) {
        $other=[LanCertificateProbe]::Inspect($Address,$ServicePort,$domain,$ca)
        if ($other.Code -eq 'IP_OK') {
            Record-Luojian 'SERVICE_PORT_OK' "原端口 $ServicePort 可达且证书正确。"
            if ($main.Code -ne 'IP_OK') {Record-Luojian 'PORT_DIFFERENCE' "仅主入口失败，请优先核对 TCP $($uri.Port) 的监听、证书和入站规则。"}
        }else{Record-Luojian 'SERVICE_PORT_FAIL' "原端口 $ServicePort  $($other.Code)。仅开放主入口时原端口可以不通。"}
        if (!$source) {$source=$other.Source}
    }
}catch{Record-Luojian 'PROBE_ERROR' '本机无法完成 TLS 检测，请检查 PowerShell 策略和工具完整性。'}
if (!$Server -and $prefixLength -gt 0 -and $prefixLength -le 32) {
    try {
        if (!$source) {
            $route=[Net.Sockets.UdpClient]::new()
            try {$route.Connect($ip,$uri.Port);$source=$route.Client.LocalEndPoint.Address.ToString()}finally{$route.Dispose()}
        }
        $peer=[Net.IPAddress]::Parse($source).GetAddressBytes()
        $target=$ip.GetAddressBytes()
        $same=$true
        for ($i=0;$i -lt $prefixLength;$i++) {
            $index=$i -shr 3
            if ((($peer[$index] -bxor $target[$index]) -band (128 -shr ($i % 8))) -ne 0) {$same=$false; break}
        }
        if ($same) {Record-Luojian 'SUBNET_MATCH' "按服务器 /$prefixLength 掩码属于同一子网。"}
        else {Record-Luojian 'SUBNET_DIFFERENT' "按服务器 /$prefixLength 掩码属于不同子网。IP 直连仅限同一子网，请检查路由和 VPN。"}
    }catch{Record-Luojian 'SUBNET_UNKNOWN' '无法确认到服务器的本机路由。'}
}
try{
    $registered=(Test-Path -LiteralPath "Cert:\CurrentUser\Root\$($ca.Thumbprint)") -or (Test-Path -LiteralPath "Cert:\LocalMachine\Root\$($ca.Thumbprint)")
    if ($main.Trusted) {Record-Luojian 'ROOT_OK' 'Windows 已通过此站点信任检查。'}
    elseif (!$registered) {Record-Luojian 'ROOT_UNTRUSTED' 'Windows 未找到这张受信根证书。仅 HTTPS 受影响。'}
    else {Record-Luojian 'ROOT_PRESENT' '能找到根证书，但本次未确认站点信任。'}
}catch{Record-Luojian 'ROOT_UNKNOWN' '无法读取 Windows 受信根。'}
try{
    $found=@()
    if ($dns -and $dns.Wait(3500)) {$found=@($dns.Result|ForEach-Object {$_.IPAddressToString})}
    if (!$found.Count){Record-Luojian 'DNS_MISSING' '系统未解析到地址或查询超时。'}
    elseif ($found -notcontains $Address) {Record-Luojian 'DNS_WRONG' '系统解析结果不含所选服务器地址。'}
    elseif (@($found|Where-Object {$_ -ne $Address}).Count){Record-Luojian 'DNS_MIXED' '系统还返回其他地址，请核对多余的 A 或 AAAA 记录。'}
    else{Record-Luojian 'DNS_OK' '该电脑的系统解析指向所选地址。'}
}catch{Record-Luojian 'DNS_MISSING' '系统无法解析该域名。'}
try{
    $hostsFile=Join-Path ([Environment]::SystemDirectory) 'drivers\etc\hosts'
    foreach($line in [IO.File]::ReadLines($hostsFile)){
        $parts=($line -split '#',2)[0].Trim() -split '\s+'
        if ($parts.Length -gt 1 -and $parts[1..($parts.Length-1)] -contains $domain){
            if ($parts[0] -eq $Address){Record-Luojian 'HOSTS_LOCAL' '此电脑有对应 hosts 记录，其他电脑不会继承。'}
            else{Record-Luojian 'HOSTS_WRONG' '此电脑还有指向其他地址的 hosts 记录，请核对。'}
        }
    }
}catch{Record-Luojian 'HOSTS_UNKNOWN' '未能读取本机 hosts。'}
try{
    $answers=@(Resolve-DnsName -Name ($domain+'.') -Type A -DnsOnly -NoHostsFile -QuickTimeout | Where-Object {$_.Type -eq 'A'} | ForEach-Object {$_.IPAddress})
    if ($answers.Count -eq 1 -and $answers[0] -eq $Address) {Record-Luojian 'DNS_A_OK' '独立 DNS 查询返回预期 IPv4。'}
    else {Record-Luojian 'DNS_A_CHECK' '独立 DNS 查询未唯一指向所选地址。'}
}catch{Record-Luojian 'DNS_A_UNKNOWN' '忽略 hosts 后未查到 DNS A 记录或查询不可用。'}
try{
    $proxy=[Net.WebRequest]::GetSystemWebProxy()
    if ($proxy.IsBypassed($uri)) {Record-Luojian 'PROXY_DIRECT' '系统代理配置对该域名直连。'}
    else {Record-Luojian 'PROXY_USED' '系统代理会接管域名。请核对代理对该站点的处理。'}
    if ($direct -and !$proxy.IsBypassed($direct)) {Record-Luojian 'PROXY_IP' '系统代理会接管 IP 链接，请核对组织代理策略。'}
}catch{Record-Luojian 'PROXY_UNKNOWN' '无法读取系统代理状态。'}
}
if ($Server) {Record-Luojian 'LIMIT' '服务器自身检查不代表其他设备可达。请在同子网电脑直接打开 IP 链接。'}
$null=[IO.Directory]::CreateDirectory($ReportDirectory)
$file=Join-Path $ReportDirectory ("Luojian-LAN-$role-"+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'.txt')
$stream=[IO.File]::Open($file,'CreateNew','Write','None')
try {
    $writer=[IO.StreamWriter]::new($stream,[Text.UTF8Encoding]::new($true))
    try{foreach($line in $lines){$writer.WriteLine($line)}}finally{$writer.Dispose()}
}finally{$stream.Dispose()}
Write-Host "报告已保存  $file"
