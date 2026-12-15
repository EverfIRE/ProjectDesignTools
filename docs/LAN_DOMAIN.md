# 局域网域名与首次接入

## 只有服务器管理权限，同事点链接访问

同一可信子网可选用 **IP 直连**。所有配置在服务器完成。客户端只需浏览器，无需改 hosts、导入根证书或安装接入包。此模式默认关闭。

1. 升级前备份数据目录和 `lan.config.json`。在服务器运行 `stop.bat`，将更新包中 `LuojianWorkspace` 内的文件合并到原程序目录，运行 `start.bat`。保留原数据和 `.tls`。
2. 在服务器双击 `enable-lan-ip.cmd`，选择同事所在网络的以太网或 Wi-Fi，核对 IP 和提示，输入 `y` 并确认 Windows 管理员提示。也可以打开“服务配置”，选择“允许局域网访问”和“同子网 IP 直连（HTTP）”下的实际网卡，保存并重启。无需先启用自定义域名。若管理页进程尚未更新，可直接使用上述脚本。
3. 把脚本或“局域网接入”显示的**完整链接**发给同事。例如 `http://192.168.1.20`。保留开头的 `http://`。端口 80 被其他程序占用时，会尝试 `http://192.168.1.20:3212`，此时保留后缀。示例 IP 需换成工具实际显示的地址。不要把 `127.0.0.1` 或 `localhost` 发给别人。
4. 用同一子网的另一台设备验证，首次访问照常填写昵称。关闭时再运行脚本选 `0`，或在服务配置中选择“关闭”。网卡 IP 改变后重新选择并分发新链接。`enable-lan-ip.cmd --check` 只读取当前状态。

**安全边界**　HTTP 不加密。密码、会话与工程内容可能被读取或篡改，浏览器也可能标注“不安全”。只在可信且允许明文传输的内网使用。敏感内容继续使用 HTTPS。浏览器本地目录授权、摄像头和部分 GPU 功能需要安全上下文。IP 入口与 HTTPS 使用同一份服务器工程和协作状态，浏览器本地记录按来源分开。IP 分享链接请从 IP 入口复制。

启用时会重启服务并检查 Windows 网卡类别，只在专用或域网络为已核实的服务程序、所在子网、所选本机 IP 与实际端口设置入站允许规则。不修改网络类别，不停用防火墙。关闭 IP 入口后服务不再通过该地址提供 HTTP 工作空间，已建的防火墙规则可在 Windows 中按 `LuojianWorkspace-LAN-地址-端口` 核对。端口被改占或网络变更时，请重新运行脚本。正常启动不会抢占其他应用的端口。

### 仍打不开时怎样定位

在服务器双击 `diagnose-lan.cmd`，或把独立诊断包解压到任意新目录再运行。独立包支持已安装的 1.24.2 Windows 服务，无需更新程序、重启或安装客户端。选择同事能够访问的真实网卡。工具不修改系统设置，报告保存在当前用户的“下载”目录，文件名为 `Luojian-LAN-server-*.txt`。报告包含所选内网地址、域名和公开证书指纹，不包含私钥、工程正文或登录凭据，不会自动上传。

| 报告中的结果 | 如何处理 |
| --- | --- |
| `HTTP_IP_OK` | 服务器能用自己的 HTTP 地址访问络简。还需同事从另一台电脑打开同一条完整链接。 |
| `HTTP_IP_OFF` 或 `HTTP_IP_FAIL` | 检查所选网卡、服务版本、监听范围和端口。1.24.2 只提供 HTTPS 和有限的 HTTP 跳转。 |
| `FW_PUBLIC`、`FW_MISSING` 或 `FW_UNKNOWN` | 核对网络类别和实际入站策略。未查到专用规则并不能证明连接被阻止。 |
| `HOSTS_LOCAL` 和 `DNS_A_UNKNOWN` | 本机能靠 hosts 打开，但没有核实到全网 DNS 记录。用 HTTP IP 链接，或由网络管理员统一设置 DNS。 |
| `TCP_TIMEOUT`、`TCP_REFUSED`、`SUBNET_DIFFERENT` | 核实是否同一子网，有无访客 Wi-Fi、AP 隔离、VLAN、VPN、访问策略或代理干扰。 |
| `TLS_NAME`、`TLS_CA` 或 `ROOT_UNTRUSTED` | 核对 HTTPS 域名、站点证书、根证书和信任范围。IP 的 HTTP 入口不依赖这些证书。 |

单机报告不能确认来自另一台电脑的请求是否通过了网络。如果需要进一步区分两端差异，HTTPS 站点验证通过时诊断工具还会输出可选的 `Luojian-LAN-*.zip`。在受影响的 Windows 设备解压并运行其中的 `diagnose-lan.cmd` 可生成 `Luojian-LAN-client-*.txt`，无需安装或授权更改。普通访问无需这一步。

## 保留内网域名与 HTTPS

内网 DNS 可以把 `sdc.project.docment` 这样的自定义域名指向局域网 IP。仅在服务器修改 hosts 对其他设备无效。若客户端没有信任签发者，域名即使解析正确也可能看到证书警告。只有服务器管理权限时，不能统一设置其他设备的 DNS 和证书信任。自定义域名模式的默认名称为 `luojian.Project.home`。

### 在 Windows 上修复 HTTPS

1. 先备份原数据目录和程序根目录的 `lan.config.json`。用 `stop.bat` 停止服务，将更新包内 `LuojianWorkspace` 的内容合并到原程序目录，运行 `start.bat`。保留原数据目录和 `.tls`。服务配置中选择“允许局域网访问”，启用域名并确认拼写。例如填 `sdc.project.docment`，保存后使用 `https://sdc.project.docment`。
2. 在服务器双击 `repair-lan.cmd`，选择同事能连到的以太网或 Wi-Fi 的 IPv4。即使域名尚未解析，工具也能通过该 IP 核对服务、域名、站点证书和根证书。验证成功后会在当前用户的“下载”目录生成 `Luojian-LAN-*.zip`。也可从管理页的“局域网接入”选择网卡并下载。
3. 命令行会继续检查服务器本机的解析、代理和证书信任。逐项核对后按需确认。只在其他电脑无法访问内网 IP 且管理员允许时添加入站规则。工具只为核实过的络简服务程序、所选 IP 和端口，在专用或域网络允许本地子网连接。
4. 向获授权的同事提供本服务器生成的 ZIP，并通过独立可信渠道给出服务器显示的根证书 SHA-256 指纹。各 Windows 用户解压后运行 `setup-browser.cmd`，无需 Node.js。指纹完全一致再确认。未统一设置 DNS 时可授权写入本机 hosts。浏览器需要信任内置证书时可授权将根证书安装到当前用户。仅信任你认可的管理员控制的根证书。
5. 打开带 `https://` 的完整链接。在地址栏看到“连接中断”时，可先用管理页列出的内网 IP 直连。如果 IP 可达，检查客户端的域名解析和代理。工具可以按确认将该域名加入 Windows 手动代理例外。第三方代理、自动代理及浏览器独立代理需另行将域名设为直连，修改后重启浏览器。

只检查、不改动系统且不写入接入包，可在服务器执行 `.\repair-lan.cmd --check --address 192.168.1.20`，用实际网卡地址替换示例 IP。服务器地址变化后请检查 DNS、旧 hosts 记录、代理和防火墙，重新生成接入包。

### 地址和监听端口

- Windows 服务、显式 `--lan` 或启用域名的 `lan.config.json` 默认保留原 HTTPS 端口（通常为 3210），同时尝试监听 HTTPS 443。成功后，管理页、分享链接和接入包使用无端口号的地址。新旧入口使用同一份工程、证书和在线协作会话。
- HTTP 80 可用时，只为指定域名的 GET 和 HEAD 请求提供 HTTPS 跳转。80 被占用或网络未放行时，直接打开完整的 HTTPS 链接。443 被占用或无权监听时，服务保留原地址，管理页会提示。要使用无端口号的地址，请先协调占用或配置支持 WebSocket 的反向代理。
- 管理员可取消“优先使用不带端口号的 HTTPS 地址”，或设置 `"standardPorts": false` 后重启。显式设置 `WENSHU_PUBLIC_URL` 时按已配置地址工作。仅通过环境变量为普通容器启用域名时，仍沿用已发布的端口。

## 服务器管理员

1. 给服务器分配稳定的局域网 IPv4 地址，或在路由器中为该网卡保留 DHCP 地址。
2. 在路由器的本地 DNS 或单位内网 DNS 服务中添加一条 A 记录，将 `luojian.Project.home` 指向服务器的局域网 IPv4。使用客户端能访问的网卡地址。若使用 `Project.home` 这个区域，主机名填 `luojian`。请让客户端使用这台 DNS 服务器。
3. Windows 在服务停止时运行 `start-lan.bat`（详见 [Windows 服务](WINDOWS_SERVICE.md)），macOS / Linux 运行 `./start.sh --lan`。继续使用原来的数据目录，包括其中的 `.tls` 目录。Windows 服务用 `-DataDir`、`-ChooseDataDir` 和 `-Port` 设置目录和端口。在启动日志里核对实际地址、DNS 结果和 SHA-256 指纹。
4. 从另一台电脑验证解析和端口。放行所需的内网 TCP 端口即可，无需公网端口转发。

```powershell
[System.Net.Dns]::GetHostAddresses("luojian.Project.home")
Test-NetConnection luojian.Project.home -Port 443
```

每台电脑的 hosts 映射仅对本机有效。若无法配置内网 DNS，在需要接入的 Windows 电脑上以管理员身份运行下面的命令，把 IP 换成服务器实际地址。脚本先备份 hosts，再追加指定的一行。已有同名不同地址时会拒绝写入。IP 变动后应核对并更新该行。

```powershell
.\scripts\set-lan-host.ps1 -Address 192.168.1.20 -Domain luojian.Project.home
```

### 自定义域名

将 `examples/lan.config.json` 复制为启动器同一目录下的 `lan.config.json`，按需要修改。不要把协议、端口或路径写入 `domain`。

```json
{
  "enabled": true,
  "domain": "luojian.Project.home",
  "standardPorts": true
}
```

启用后，正常运行 `start.bat` 或 `node server/index.js` 也会使用这个域名。更改后同步更新 DNS 和客户端配置，再重启服务。使用 `--no-lan` 可以临时停用，永久停用可将 `enabled` 改为 `false` 并清除环境变量，然后使用普通启动器。`start-lan.bat` 会主动开启域名模式。

部署环境可直接设置 `WENSHU_LAN_DOMAIN`，该值优先于文件设置并启用内网域名。Docker Compose 也支持此变量，使用默认端口时可直接设置。容器内端口与外部访问端口不同时，请按 README 的反向代理说明配置 `WENSHU_PUBLIC_URL` 与 `WENSHU_TLS_NAMES`。

```powershell
$env:WENSHU_LAN_DOMAIN = "design.Project.home"
$env:PORT = "3210"
.\start.bat
```

服务会在内置站点证书中添加指定域名，保留 localhost、本机 IP、主机名和原 `WENSHU_TLS_NAMES`。设置 `WENSHU_PUBLIC_URL` 时需与所选地址一致。已有自备证书必须覆盖新域名。服务端不会修改路由器、客户端 DNS、系统证书库或防火墙。Windows 服务将证书路径及指纹写入日志，浏览器证书信任由客户端接入工具单独确认。

### 生成本服务器的接入包

启动服务后，在服务器目录运行下面的命令。指定网卡 IP 后，导出时可以直接核验站点证书。脚本自动读取同一程序目录安装的 Windows 服务所配置的存储目录和端口，也可传入 `--data-dir` 和 `--url` 明确指定。把示例 IP 换成实际内网地址，已有 DNS 时也可省略 `--address`。脚本会验证在线服务器和公开根证书的匹配关系，再生成一个新的 ZIP 文件。

```powershell
node scripts/export-lan-client.mjs --address 192.168.1.20 --output Luojian-LAN-Client.zip
```

## MCP 自动下载公开证书

使用内置 HTTPS 的络简 1.24.4 及以上版本，MCP 1.0.1 可独立通过服务器内网 IP 连接。即使未启用自定义域名，管理员也能在“局域网接入”选择监听网卡。安装 MCP 无需更改浏览器或 Windows 信任设置。

1. 管理员选择其他设备能访问的网卡，点击“验证并下载接入包”。通过可信渠道提供给使用者。专用包包含完整 MCP 连接地址和配套程序，启用域名时还附带可选的浏览器工具和公开证书。严禁分发 `local-ca.pem`、私钥或数据目录。
2. 已安装的 MCP 只需在配置文件填写实际服务器地址，例如 `{"url":"http://192.168.1.20"}` 或 `{"url":"https://192.168.1.20:3210"}`。也可设置环境变量 `LUOJIAN_URL`。Windows 客户端使用 Node.js 24，解压运行 `setup-lan-client.bat`。专用包预填地址，通用包只需粘贴服务器地址。其他系统及 AI 安装见 [安装说明](AI-INSTALL.md)。
3. 通过同子网 HTTP 入口访问时，MCP 只向 `GET /api/v1/mcp/endpoint` 匿名查询 HTTPS 端口，主机固定为原 IP。随后通过 HTTPS 的 `GET /api/v1/mcp/ca.crt` 下载当前服务的公开 CA，核对证书签名、有效期和主机名。请求不携带密码、Cookie 或会话，不跟随重定向。工程请求始终使用正常的 HTTPS 校验。
4. 只填地址时，首次连接依赖当时的网络可信。请仅在可信内网使用，首次不要附带密码或会话。公开证书按地址保存到 `~/.config/luojian-mcp/known-servers`，不安装到系统信任库。后续连接必须匹配已保存的 SHA-256 指纹。需要首次就核对身份时，使用管理员通过可信渠道分享的“复制 MCP 连接地址”，并保留末尾的指纹。
5. 旧版 `caFile` 和 `--ca` 仍可用于指定已核对的本地证书。配对地址与 `caFile` 二选一。指纹变化时停止并联系管理员重新配对，勿跳过校验。使用自有受信任证书的服务直接配置 HTTPS 地址。
6. 公开证书只用于验证服务器身份。加入工程后，可通过 `save_file` 从该服务器下载指定附件、备份等。未设置 `fileRoot` 时下载至当前用户的 `Downloads/Luojian`，上传仍需要明确指定目录。访问受保护的工程仍须相应权限。浏览器需要信任内置 CA 时按上面的浏览器流程另行核对指纹。

## 旧地址与升级

原有 IP、localhost 和新域名指向同一个服务器工作空间。浏览器本地工程绑定、登录和草稿按来源隔离，旧地址的浏览器数据不会自动迁移。先沿用原地址核对本地资料，再按需在新地址重新授权原文件夹。WPS 登录回调和远程 OAuth 配置如使用旧地址，请先与相应管理员核对新回调地址。

升级前备份并保留原数据目录及启动器旁的 `lan.config.json`。通用运行包不包含实例配置、证书和用户数据。只要复用原根证书，普通重启或给站点证书添加新域名无需重新信任根证书。
