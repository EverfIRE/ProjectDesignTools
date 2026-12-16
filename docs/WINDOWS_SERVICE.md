# Windows 后台服务

本机管理端口 3211 保持本机限定。使用签名运行包时可在服务器双击 `remote-admin.cmd`，通过 HTTPS 3213 为同子网维护管理员提供状态、服务启停和版本更新。见[首次部署、账号开通与回退](REMOTE_UPDATES.md)。

安装全机可用的 Node.js 22 或更高版本，推荐 24。将程序完整解压至稳定的本地目录，确保服务账户能读取程序与 Node.js。服务宿主由 64 位 Windows 自带的 .NET Framework 4.x C# 编译器生成，无需下载安装服务管理软件。

管理面板右上角的外观默认跟随系统，也可切换到浅色或深色。此设置保存在当前浏览器的管理地址下，独立于工作空间主题。

## 在服务器管理面板复制局域网地址

打开“运行环境”，从“局域网访问地址”或“同子网访问地址”选择地址并复制。显示的端口来自服务运行状态。已经开启的同子网 HTTP 直连会优先显示并标记为未加密，其次是服务使用的 HTTPS 域名和实际监听的内网 IPv4。电脑有多个可用网卡时，按网卡名称和网段选择，复制按钮跟随选择。仅监听回环地址、服务运行状态未确认或没有可用地址时，复制按钮禁用。

此处只提供工作空间入口。管理面板仍在服务器本机打开。选择地址不会改变服务监听配置，也不会自动打开防火墙。客户端能否访问取决于路由、防火墙和网络隔离，使用 HTTPS 还需确认域名解析和证书信任。参见[局域网接入](LAN_DOMAIN.md)。

## 修复 1.24.0 的服务启动故障

如果启动时显示 `Startup failed`，日志中只有 `Node.js, server entry or data directory is not accessible.`，可直接覆盖更新已停止的服务。

1. 将 1.24.1 修复包中的 `LuojianWorkspace` 合并到原程序目录。例如原入口为 `D:\LuojianWorkspace\start.bat`，解压到 `D:\` 后应当看到 `D:\LuojianWorkspace\scripts\service-runtime.ps1`，避免多套一层目录。
2. 保留原 `data`、`lan.config.json` 和已安装的系统服务。双击原来的 `start.bat`，确认 Windows 管理员提示。无需预先卸载或删除目录锁。
3. 已停止的服务会更新宿主、重新检查 Node.js 路径及服务账户权限，沿用配置中的工程目录、域名、端口和连接数。已经运行的服务不会因再次点击启动器而中断。要升级正在运行的服务，请先在维护时间正常停止。
4. 如有错误，窗口会显示本次启动的日志。查看 `%ProgramFiles%\LuojianWorkspaceService\logs\service.log` 末尾新增的内容。请只分享必要的错误行，不要发送密钥或工程文件。

| 错误信息 | 操作 |
| --- | --- |
| `Cannot locate Node.js` 或 `Cannot read Node.js executable` | 安装全机 Node.js 24，或在程序目录执行 `.\start.bat -NodePath "D:\nodejs\node.exe"`。确认系统盘有足够空间存放一个 Node.js 运行文件。 |
| `Missing or inaccessible program file`、`Cannot read server entry` 或 `ws dependency` | 核对程序目录是否解压完整、位于本机实际磁盘，检查明确拒绝服务读取的权限。缺文件时用完整部署包补齐。 |
| `Configured data directory missing` 或 `Cannot access data directory for writing` | 核实原数据盘盘符、目录和可写权限。程序不会用空目录替代消失的已配置目录。 |
| `Cannot grant` 或 `Linked folder` | 请使用普通本机目录，检查系统服务专用账户对指定路径的访问权，不要给所有用户开放写入权限。 |

首次安装及停止后手动启动时，启动器将可用的 Node.js 运行文件校验并同步至 `%ProgramFiles%\LuojianWorkspaceService\node.exe`。Windows 开机时服务直接使用专用副本，启动服务无需用户登录。更新 Node.js 后，请正常停止并运行一次 `start.bat` 刷新副本。启动器不会修改用户目录或原 Node.js 安装的权限。

## 安装和启停

- 首次双击 `start.bat` 会申请管理员权限，安装并启动系统服务 `LuojianWorkspace`。服务随 Windows 启动，关闭快捷启动窗口或注销用户后仍在运行。
- 双击 `stop.bat` 通知服务结束网络连接、等待写入完成并释放目录锁。停止后依然保留开机自启，停用开机启动可用 Windows 服务管理器。
- 双击 `start-lan.bat` 可在服务停止时开启局域网域名。也可以配置启动目录下的 `lan.config.json`，然后使用普通启动器。域名和接入包见 [局域网说明](LAN_DOMAIN.md)。
- 同一可信子网的普通浏览器访问可在服务运行时使用 `enable-lan-ip.cmd`。管理员确认后保留 HTTPS，同时在选定的内网 IPv4 提供未加密的 HTTP 服务。先尝试 80，再尝试 3212。`diagnose-lan.cmd` 可生成本机网络检查报告，详见[同子网 IP 直连](LAN_DOMAIN.md)。
- 服务由 Windows 服务控制管理器管理，宿主以 `NT AUTHORITY\LocalService` 运行，安装时向服务 SID 授予运行所需的程序与依赖读取、执行权限，向数据与日志目录授予修改权限。程序目录只应允许受信任的管理员部署代码。请使用固定本地磁盘，避免登录用户独有的映射盘和临时目录。

在管理员 PowerShell 中运行下列命令。`Install` 只安装或更新停止状态下的服务，普通启动器首次运行会自动完成安装。

```powershell
.\scripts\windows-service.ps1 -Action Install -DataDir "D:\LuojianData" -Port 3210
.\start.bat
.\scripts\windows-service.ps1 -Action Status
.\scripts\windows-service.ps1 -Action Restart
.\stop.bat
```

管理员设置在 `%ProgramFiles%\LuojianWorkspaceService\service.json`。首次安装默认使用服务端程序目录下的 `data`，可以使用 `start.bat -ChooseDataDir` 选择独立目录。切换目录前停止服务并备份，保留工程、附件、备份与 `.tls`。命令行指定目录时不会自动迁移原文件。启动后核对工作空间编号与证书指纹。

服务日志在 `%ProgramFiles%\LuojianWorkspaceService\logs\service.log`，超过 4 MiB 后保留上一份。启动失败可检查日志、端口和目录权限。不要在两个进程中使用同一数据目录。由旧前台进程切换时，应先用 Ctrl+C 让原进程正常退出。如遇目录锁，请先核实记录的主机、进程、端口和数据目录，切勿直接删除正在使用的锁。

## 独立管理页面

在服务器上用部署程序的 Windows 用户执行下列命令，启动本机管理进程并打开浏览器。它可以在主服务停止时继续工作。注销或重启后再运行一次即可打开。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\manage-server.ps1
```

- 管理页仅监听 `http://127.0.0.1:3211/`。启动器核对本机控制器身份后自动登录。直接打开地址需输入当前用户的 `%LOCALAPPDATA%\Luojian\Admin\access.key`。密钥只在当前标签页会话中保存，退出管理会清除登录状态。请勿把密钥或带有密钥的链接提供给其他人。
- “运行概览”每 4 秒获取服务状态、协作连接、工程、内存、上传和操作队列，按服务连接收发的字节数计算近 60 秒流量，包含监测请求。运行日志可按内容检索最近 48 条。缺少运行数据时显示横线。自定义的 TLS 证书须支持本机地址和受信链，默认监测使用数据目录的公开 CA。
- “局域网接入”展示实际分享地址和内网 IP，支持按网卡核验域名、证书并下载接入包。默认尝试额外监听 HTTPS 443，保留原服务端口。地址和设置以重启后检测的结果为准。也可以直接运行 `repair-lan.cmd`，详见[接入步骤](LAN_DOMAIN.md)。
- “服务配置”可修改域名、HTTPS 端口、局域网监听范围、全站及单工程连接上限和工程存储目录。应用前检查配置是否已被修改。启停、重启和保存均需确认，非管理员进程会请求 Windows 提权。运行中保存会重启服务，已停止的服务保留停止状态。更改地址后需另外更新 DNS、客户端连接和接入包。
- “工程存储”填写独立的本机固定磁盘目录，例如 `D:\LuojianData`。选择程序、系统与现有数据目录之外的新目录或空目录，使用 NTFS 或 ReFS。先备份并预留充足空间。管理页会在停服后复制整个数据目录，包括工程、附件、备份、示例和证书，逐文件校验 SHA-256。新目录设置为执行迁移的用户、管理员、SYSTEM 和服务专用权限。校验后切换，旧目录保留，失败时尝试恢复原配置和原运行状态。失败产生的目标文件会保留供检查，重试请选择空目录。切换时不要在其他进程中写入原目录，也不要手动启动第二个服务。
- 浏览器本地记录和会话按工作空间标识隔离。换目录后标识会变化，需要重新加载页面并加入工程，新工作空间会单独初始化昵称，原工作空间的本地记录仍保留。如要改用已有的另一套数据，请停止服务，核实并备份后用 `start.bat -ChooseDataDir`，不会合并或覆盖该目录。

## 更新与卸载

1. 停止原服务，备份数据及本机配置。保留 `lan.config.json`，如有自定义证书和服务环境设置也需保留。
2. 在原位置更新程序，执行 `.\scripts\windows-service.ps1 -Action Install` 更新服务宿主，再用 `start.bat` 启动。
3. 改变程序根目录时，先在原目录执行 `.\scripts\windows-service.ps1 -Action Uninstall`。此操作注销服务并保留数据、宿主、日志和设置。新位置安装时明确指定原来的 `-DataDir`。

## 并发和文件传输

停止服务后，可通过安装参数设置连接上限和监听网卡。下例使用默认容量。`MaxClients` 是整台服务器的 WebSocket 连接上限，`ProjectClients` 是单个项目的上限，多个窗口可能占用多个连接。数值范围为 1 至 10000，单个项目的实际限制不超过全站上限。

```powershell
.\scripts\windows-service.ps1 -Action Install -BindAddress 0.0.0.0 -Port 3210 -MaxClients 1024 -ProjectClients 256
.\start.bat
```

Windows 服务默认使用 16 个 libuv 工作线程。命令行或 Docker Compose 可设置 `WENSHU_MAX_CLIENTS`、`WENSHU_PROJECT_CLIENTS`、`UV_THREADPOOL_SIZE`。服务使用自己的进程环境，切换地址或数据目录请使用安装参数。优先使用有线网卡和低延迟磁盘，并预留临时文件及备份空间。

附件在单独的临时文件中并行接收，同一工程最多 16 路，全站最多 64 路。提交前复核登录状态、写入权限、文件内容、重复上传标识与剩余容量。已开始的上传完成后才能删除项目。现有项目附件合计上限为 8 GiB，单文件按类型限制。只有获得授权才会返回文件内容和条件请求结果。

如需评估本机，下面的命令在临时目录中单独启动 HTTPS 实例，使用随机回环端口。它不会连接现有工程。运行期间会占用 CPU、内存和磁盘带宽，建议在空闲时执行。

```powershell
node scripts/lan-load-check.mjs 256
node scripts/lan-load-check.mjs 256 --burst
```

输出包含在线连接数、握手重试、成员位置同步、上传及校验下载速度。普通模式分批建立连接，`--burst` 同时发起握手并对被拒绝的连接有限重试。实际跨机性能需要在目标局域网另行测量。
