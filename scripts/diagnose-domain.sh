# Called with the domain and selected interface from the generated launcher.
# No credentials, redirects, local trust changes or inherited curl options.
domain=$1
address=$2
expected=${3-}
direct_leaf=
printf '域名 https://%s   预期网卡 %s   仅向可信管理员反馈结果。\n' "$domain" "$address"
if ! command -v curl >/dev/null 2>&1; then
  echo '[CONFIG_FAIL] 找不到 curl，请联系管理员。'
  exit 2
fi
show_domain_route() {
  case "$(uname -s)" in
    Darwin) nic=$(route -n get "$1" 2>/dev/null | awk '/interface:/{print $2;exit}') ;;
    Linux) nic=$(ip -4 route get "$1" 2>/dev/null | awk '{for(i=1;i<NF;i++)if($i=="dev"){print $(i+1);exit}}') ;;
    *) return ;;
  esac
  if [ -n "$nic" ]; then printf '[ROUTE] %s → %s\n' "$1" "$nic"; fi
}
show_domain_route "$address"
if [ -z "$expected" ]; then
  echo '[TLS_NO_REFERENCE] 未提供站点证书参考值，只能对照两条路径，无法排除相同的代理。'
fi

# The certificate must come from the very same curl transaction (including
# its proxy route). A separate openssl s_client would not establish that.
check_domain_leaf() {
  leaf=
  if command -v openssl >/dev/null 2>&1; then
    cert=$(printf '%s\n' "$result" | awk '
      /^LJ_CHECK [0-9][0-9][0-9] /{printing=0;finished=0;pem="";seen=1;next}
      seen&&!finished&&/-----BEGIN CERTIFICATE-----/{printing=1;sub(/^.*-----BEGIN/,"-----BEGIN")}
      printing{pem=pem $0 "\n"}
      printing&&/-----END CERTIFICATE-----/{printing=0;finished=1}
      END{if(finished)printf "%s",pem}' |
      openssl x509 -noout -issuer -fingerprint -sha256 2>/dev/null)
    leaf=$(printf '%s\n' "$cert" | sed -nE 's/^[^=]*[Ff]ingerprint=(([A-F0-9]{2}:){31}[A-F0-9]{2})$/\1/p')
  fi
  if [ -z "$leaf" ]; then
    printf '[TLS_UNVERIFIED] %s 系统 TLS 已通过，但无法取得实际站点证书。需要支持 certs 输出的 curl 和 openssl。不能确认目标站点。\n' "$mode"
    return 1
  fi
  if [ "$mode" = DIRECT ]; then direct_leaf=$leaf; fi
  case "$cert" in
    *'Luojian Workspace Local CA'*)
      printf '[TLS_LOCAL_CA] %s 收到了络简本地证书。请暂停登录，核对 DuckDNS 公开证书和 443 监听。\n' "$mode"
      return 1 ;;
  esac
  if [ -n "$expected" ] && [ "$leaf" != "$expected" ]; then
    printf '[TLS_DIFFERENT] %s 站点证书与诊断包不符。请暂停登录，核对代理和签发者。若已续签请重新下载诊断包。\n' "$mode"
    return 1
  fi
  if [ -n "$direct_leaf" ] && [ "$leaf" != "$direct_leaf" ]; then
    echo '[TLS_DIFFERENT] 两条路径的站点证书不同。请暂停登录，核对代理、目标地址和签发者。'
    return 1
  fi
  if [ -z "$expected$direct_leaf" ]; then
    echo '[TLS_UNVERIFIED] 未能取得直连证书且没有站点证书参考值。请下载带证书参考值的诊断包。'
    return 1
  fi
  return 0
}

check_domain_health() {
  mode=$1
  shift
  result=$(curl -q --silent --max-filesize 4096 --connect-timeout 5 --max-time 10 --proto '=https' \
    --write-out '\nLJ_CHECK %{http_code} %{remote_ip}\n%{certs}' "$@" "https://$domain/api/v1/health")
  code=$?
  if [ "$code" -eq 0 ]; then
    status=$(printf '%s\n' "$result" | sed -nE 's/^LJ_CHECK ([0-9]{3} [0-9a-fA-F:.]+)$/\1/p' | tail -n 1)
    peer=${status#* }
    if [ "$mode" = DOMAIN ] && [ "$peer" != "$address" ]; then
      printf '[PEER_MISMATCH] 此次连接到了 %s，可能经过代理或虚拟网卡。请结合域名访问结果检查网络。\n' "$peer"
      case "$peer" in
        198.18.*|198.19.*) show_domain_route "$peer" ;;
      esac
    fi
    if ! check_domain_leaf; then
      printf '[%s_FAIL] 未确认目标站点证书，暂停登录并核对结果。\n' "$mode"
      return 1
    fi
    version=$(printf '%s\n' "$result" | sed -nE '1s/^\{"ok":true,"version":"([0-9][0-9a-zA-Z._+-]{0,63})"\}$/\1/p')
    if [ "${status%% *}" = 200 ] && [ -n "$version" ]; then
      printf '[%s_OK] 已验证域名和证书，络简健康接口正常，版本 %s。\n' "$mode" "$version"
      return 0
    fi
    reason='健康接口未返回预期结果，请核对 443 服务和反向代理。'
  else
    case "$code" in
      5|6) reason='域名或代理解析失败，请核对内网 DNS 和代理。' ;;
      7|28) reason='连接失败或超时，请核对公司网络、路由和 TCP 443 入站规则。' ;;
      35|51|60|77|83|90|91) reason='TLS 连接失败，请核对证书链、系统时间与代理，请勿跳过警告。' ;;
      *) reason='域名检查未完成，请将 curl 错误码反馈给管理员。' ;;
    esac
  fi
  printf '[%s_FAIL] %s (curl %s)\n' "$mode" "$reason" "$code"
  return 1
}
check_domain_health DIRECT --noproxy "$domain" --resolve "$domain:443:$address"
check_domain_health DOMAIN
