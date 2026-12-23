import {isLanIPv4} from '../server/lan-domain.js';

// A fixed, single-endpoint check for the local admin console and the stand-alone
// support kit. No project data, credentials, arbitrary commands or URL arguments.
export function policyCommand({address,port,subnet,action='check'}){
  if(!isLanIPv4(address)||typeof subnet!=='string'||!subnet.endsWith('.0/24')||!isLanIPv4(subnet.slice(0,-3))||
     !Number.isInteger(port)||port<1||port>65535||[80,3211,3212,3213].includes(port)||!['check','allow','revoke'].includes(action))
    throw Error('请核对内网网段和工作空间 HTTPS 端口。');
  const network=subnet.slice(0,-3);
  const change=action==='check'?'':action==='allow'?`
    if (!$stored) {
      $null=New-NetFirewallRule -Name $name -DisplayName $name -Program $node -Direction Inbound -Action Allow -Enabled True -Profile Private,Domain -Protocol TCP -LocalPort $port -LocalAddress $ip -RemoteAddress $scope -PolicyStore PersistentStore
      Write-Output '[CREATED]'
    } else { Write-Output '[EXISTS]' }
  `:`
    if ($stored) { Remove-NetFirewallRule -Name $name -PolicyStore PersistentStore -Confirm:$false }
    if (Read-LuojianRule 'ActiveStore') {throw 'STILL_ACTIVE'}
    Write-Output '[REVOKED]'
    exit 0
  `;
  // Kept under cmd.exe's line limit, with no file loads or policy switches.
  const command=String.raw`
    $ErrorActionPreference='Stop'
    $env:PSModulePath=$PSHOME+'\Modules'
    [Console]::OutputEncoding=[Text.Encoding]::UTF8
    $ip='${address}'
    $port=${port}
    $scope='${subnet}'
    $name='LuojianWorkspace-HTTPS-${address}-${port}-From-${network}-24'
    function Read-LuojianRule($store) {
      try { $r=Get-NetFirewallRule -Name $name -PolicyStore $store -ErrorAction Stop }
      catch { if ($_.CategoryInfo.Category -eq 'ObjectNotFound') {return $null} ; throw }
      $a=$r | Get-NetFirewallAddressFilter
      $p=$r | Get-NetFirewallPortFilter
      if (@($r).Count -ne 1 -or $r.Direction -ne 'Inbound' -or $r.Action -ne 'Allow' -or
          (([string]$r.Profile) -replace '\s','') -notin @('Domain,Private','Private,Domain') -or
          $p.Protocol -ne 'TCP' -or [string]$p.LocalPort -ne [string]$port -or
          [string]$a.LocalAddress -ne $ip -or [string]$a.RemoteAddress -notin @($scope,'${network}/255.255.255.0') -or
          ($r | Get-NetFirewallApplicationFilter).Program -ine $node) {throw 'CONFLICT'}
      return $r
    }
    try {
      $nic=@(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $ip)
      if ($nic.Count -ne 1) {throw 'NO_ADAPTER'}
      $conn=@(Get-NetConnectionProfile -InterfaceIndex $nic[0].InterfaceIndex)
      $profile=[string]$conn[0].NetworkCategory
      Write-Output ('[ADAPTER] '+$ip+'/'+$nic[0].PrefixLength+' '+$profile)
      if ($conn.Count -ne 1 -or $profile -notin @('Private','DomainAuthenticated')) {throw 'NETWORK_PROFILE'}
      if ($profile -eq 'DomainAuthenticated') {$profile='Domain'}
      try {
        $returnRoute=Find-NetRoute -RemoteIPAddress '${network.slice(0,-1)}1' | Where-Object {$_.DestinationPrefix} | Select-Object -First 1
        Write-Output ('[RETURN_ROUTE_SAMPLE] '+$returnRoute.DestinationPrefix+' via='+$returnRoute.NextHop+' sameAdapter='+($returnRoute.InterfaceIndex -eq $nic[0].InterfaceIndex))
      } catch { Write-Output '[RETURN_ROUTE_UNKNOWN]' }
      $fw=Get-NetFirewallProfile -Name $profile -PolicyStore ActiveStore
      if (!$fw) {throw 'PROFILE_UNKNOWN'}
      Write-Output ('[POLICY] enabled='+$fw.Enabled+' localRules='+$fw.AllowLocalFirewallRules+' inboundRules='+$fw.AllowInboundRules)
      $base=Join-Path $env:ProgramFiles 'LuojianWorkspaceService'
      $node=Join-Path $base 'node.exe'
      $svc=Get-CimInstance Win32_Service -Filter 'Name=''LuojianWorkspace'''
      $cfg=[IO.File]::ReadAllText((Join-Path $base 'service.json')) | ConvertFrom-Json
      if ($cfg.Node -ine $node -or $cfg.Host -notin @($ip,'0.0.0.0') -or $port -notin @(443,$cfg.Port) -or
          $svc.State -ne 'Running' -or $svc.PathName.Trim([char]34) -ine (Join-Path $base 'LuojianService.exe')) {throw 'SERVICE'}
      $tcp=@(Get-NetTCPConnection -State Listen -LocalPort $port | Where-Object {$_.LocalAddress -in @($ip,'0.0.0.0')})
      if ($tcp.Count -ne 1) {throw 'LISTENER'}
      $proc=Get-CimInstance Win32_Process -Filter ('ProcessId='+$tcp[0].OwningProcess)
      if ($proc.ParentProcessId -ne $svc.ProcessId -or $proc.Name -ine 'node.exe' -or $proc.ExecutablePath -ine $node) {throw 'OWNER_OR_ADMIN'}
      Write-Output '[LISTENER_OK]'
      $stored=Read-LuojianRule 'PersistentStore'
      $live=Read-LuojianRule 'ActiveStore'
      Write-Output ('[RULE] stored='+[bool]$stored+' activeStore='+[bool]$live+' enabled='+$live.Enabled)
      ${action==='revoke'?'':`if ([string]$fw.AllowLocalFirewallRules -eq 'False' -or [string]$fw.AllowInboundRules -eq 'False') {throw 'POLICY_BLOCK'}
      if ($stored -and $stored.Enabled -ne 'True') {throw 'DISABLED'}`}
      ${change}
      if (!(Read-LuojianRule 'PersistentStore')) {throw 'MISSING'}
      $effective=Read-LuojianRule 'ActiveStore'
      if (!$effective -or $effective.Enabled -ne 'True' -or $effective.PrimaryStatus -eq 'Error') {throw 'INACTIVE'}
      Write-Output '[RULE_OK]'
      exit 0
    } catch {
      Write-Output ('[FAILED] '+$_.Exception.Message)
      exit 1
    }
  `.trim().replace(/\s*\n\s*/g,(match,index,s)=>{
    const left=s.slice(0,index),right=s.slice(index+match.length);
    return /(?:\{| -or)$/.test(left)||/^(?:\}|catch)/.test(right)?' ':'; ';
  });
  if(/["%\r\n]/.test(command)||command.length>7400)throw Error('检测命令格式错误。');
  return command;
}

export function policyMessage(output){
  const reason=/\[FAILED\] ([A-Z_]+)\s*$/.exec(output)?.[1];
  return ({
    NETWORK_PROFILE:'网卡未确认为专用或域网络，请联系管理员核对网络类型。',
    POLICY_BLOCK:'当前策略不接受本地或入站规则，请网管核对组策略。',
    OWNER_OR_ADMIN:'请以管理员身份检查监听进程是否属于络简。',
    NO_ADAPTER:'未能确认服务器网卡。',SERVICE:'未能确认已安装的络简服务。',LISTENER:'未能确认唯一的监听进程。',
    CONFLICT:'同名规则范围不同，请管理员核对。',DISABLED:'专用规则已禁用，请管理员核对。',
    MISSING:'未找到专用规则。需要时可点击允许访问。',INACTIVE:'专用规则未在有效策略中启用，请核对组策略。'
  })[reason]||(/\[RULE_OK\]/.test(output)?'专用规则已启用，请从目标网段验证。仍超时请核对阻止规则、两端掩码和路由。':'未能确认规则，请在服务器上以管理员身份检查。');
}
