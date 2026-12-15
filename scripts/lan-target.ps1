# Parse the package once for both read-only diagnosis and enrollment.
$root=Split-Path -Parent $PSScriptRoot
if (!$Url) { $Url=[IO.File]::ReadAllText((Join-Path $root 'lan-client-url.txt')).Trim() }
if (!$Address) { $Address=[IO.File]::ReadAllText((Join-Path $root 'lan-client-address.txt')).Trim() }
if (!$CaFile) { $CaFile=Join-Path $root 'local-ca.crt' }
$uri=[Uri]$Url
$domain=$uri.DnsSafeHost
if ($uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.PathAndQuery -ne '/' -or $uri.Fragment -or $uri.Port -lt 1 -or
    $domain.Length -gt 253 -or $domain -notmatch '\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}\z') { throw '接入包中没有有效的 HTTPS 域名。' }
$ip=[Net.IPAddress]::Parse($Address)
if ($ip.ToString() -cne $Address -or $ip.AddressFamily -ne 'InterNetwork' -or
    $Address -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') { throw '请选择服务器的局域网 IPv4 地址。' }
$pem=[IO.File]::ReadAllText($CaFile).Trim()
if ($pem -cnotmatch '\A-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\s]+)\s+-----END CERTIFICATE-----\z') {throw '需要单个公开根证书文件。'}
$ca=[Security.Cryptography.X509Certificates.X509Certificate2]::new([Convert]::FromBase64String($Matches[1]))
$constraints=$ca.Extensions | Where-Object {$_.Oid.Value -eq '2.5.29.19'}
if (!$constraints.CertificateAuthority -or $ca.Subject -cne $ca.Issuer -or $ca.HasPrivateKey) {throw '需要络简公开根证书。'}
$sha=[Security.Cryptography.SHA256]::Create()
try { $pin=[BitConverter]::ToString($sha.ComputeHash($ca.RawData)).Replace('-','').ToLowerInvariant() }
finally { $sha.Dispose() }
