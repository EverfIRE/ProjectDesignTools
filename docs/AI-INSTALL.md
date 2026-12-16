# 络简 MCP 安装与服务器配对

适用于络简 1.24.4 及更高版本的内置 HTTPS 和 MCP 1.0.3。使用 Node.js 24。在用户授权后，从可信渠道取得安装包和服务器地址。解压后进入客户端目录。

## 已指定服务器的接入包

确认 `lan-mcp-url.txt` 的服务器地址属于目标部署。Windows 可直接运行 `setup-lan-client.bat`。AI 可在有 Codex CLI 的环境执行以下命令。

```powershell
node scripts/lan-client.mjs --mcp --client codex
```

安装器会按所选网卡的 HTTPS 地址下载公开 CA，校验管理员提供的 SHA-256 指纹、证书和服务，再安装并注册 MCP。无需运行浏览器设置脚本，无需管理员权限或系统证书安装。

## 通用接入包或直接配置 MCP

Windows 用户可双击 `setup-lan-client.bat` 后粘贴服务器地址。支持浏览器的同子网 HTTP 直连地址和 HTTPS 服务根地址。命令行安装请替换下面的示例 IP。

```powershell
node scripts/lan-client.mjs --url "http://192.168.1.20" --mcp --client codex
```

已安装的独立插件可直接配置 `{"url":"https://192.168.1.20"}`，也可以设置 `LUOJIAN_URL`。同子网 HTTP 地址仅用于获取原 IP 的 HTTPS 端口。首次接入只填写地址，工具会自动下载并记录首次取得的公开证书，无需修改 Windows 信任。仅在可信网络使用首次信任模式。

需要提前核实服务器身份或配置里已有工程凭据时，让管理员在“局域网接入”选择网卡，复制带 SHA-256 指纹的 MCP 连接地址。把完整地址用作 `--url` 或 `LUOJIAN_URL`，也可分别提供 `url` 和 `caFingerprint`。旧服务器可继续使用已核实的 `caFile` 配置。

## 同步本机署名

普通项目默认使用运行 MCP 的电脑登录名。如果络简网页设了自己的昵称，可以在侧栏昵称窗口选择「导出 MCP 署名」。下载完成后，在接入包目录运行以下命令，将文件路径换成下载文件的实际位置。

```powershell
node third-party/luojian-mcp/dist/server.cjs --import-nickname "C:/Users/你的用户名/Downloads/luojian-mcp-nickname.json"
```

重启 MCP 后，普通工程使用导入的昵称署名。网页改名后可重新导入。网页没有导出按钮时，可在 MCP 配置中填写与网页相同的 `nickname`。显式配置的个人昵称优先。WPS 和现有工程会话使用服务器记录的署名。

## 验证与维护

- 程序安装在当前用户的 `~/.config/luojian-mcp`。配对配置只保存 HTTPS 地址和指纹。每次启动 MCP 时会重新下载并核对公开证书，根证书更换后需取得新地址。不要关闭 TLS 校验。
- 默认保留已有连接。其他客户端可将 `--client codex` 改为 `--client stdio`，导入输出的连接描述文件。同名连接冲突时，使用 `--name luojian-lan` 另建连接。卸载注册可用 `codex mcp remove luojian`，另取名称时替换为实际名称。
- 调用 `join_project` 加入目标工程后，`save_file` 可下载附件、Markdown 和工程备份。未配置 `fileRoot` 时保存在当前用户的 `Downloads/Luojian`。上传需要明确指定交换目录。
- 服务器支持四类 Markdown 导出时，使用 `read_project` 的 `view: "markdown"` 或 `save_file` 的 `kind: "markdown"`。用 `scope` 选择 `project`、`page`、`resource` 或 `document`。除整个工程外需传对应的 `id`。续读和下载可传 `atRevision` 校验修订。旧版单页接口可能不返回修订号。
- 新开 Codex 任务检查 `connection` 和 `workspace`。配对不授予工程访问权。需要登录时由用户在本机配置对应工程和访问凭据。不要在对话里收集密码，也不要把原有工程密码或会话传给其他服务器。
