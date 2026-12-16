# 络简 MCP 安装与服务器配对

适用于随本次络简 1.25.0 发布的内置 HTTPS 服务和 MCP 1.0.4。使用 Node.js 24。在用户授权后，从可信渠道取得安装包和服务器地址。解压后进入客户端目录。

**升级已有连接**　请同时更新服务和每台使用 MCP 的电脑。从本次发布或更新后的服务取得新接入包。单独更新服务器不会替换已安装的客户端。按下文安装，遇到同名连接时用 `--name luojian-lan` 另建连接，重启 AI 工具并选择新连接。来源仅供运行统计，工程身份与读写权限仍由服务端核验。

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

## 首次授权与切换账号

1. 新连接只需配对服务器。调用 `join_project` 加入受保护工程，MCP 会在当前电脑打开 HTTPS 授权页。请确保浏览器信任服务器证书。只有本人刚刚发起的登录才能确认，核对地址、工程编号、姓名和角色后点击“确认授权”。
2. 默认浏览器已登录该工程时可以沿用当前身份。未登录时，在授权页登录 WPS 或输入协作昵称及工程密码。WPS 回调地址与当前地址不同的，先核实页面列出的登录地址属于同一台服务。免密工程和公开阅读直接加入，免密预览工程需要编辑时将配对配置的 `role` 设为 `editor`。
3. 浏览器未自动打开或等待超过 30 秒时，可在本机浏览器打开返回的 `loginUrl`，完成后在原 MCP 进程再次调用 `join_project`。申请有效期为 5 分钟。无桌面环境可配置 `LUOJIAN_MCP_BROWSER=manual`。请勿转发此链接。
4. 再次加入时，客户端按操作系统用户、HTTPS 地址、证书信任配置、工程和申请角色读取本机授权。权限仍有效时，无需每次登录。临时会话过期后，客户端可自动恢复一次读取。写入失败时，先核对最新版本和实际内容，避免重复提交。
5. 换账号或交还设备前，针对该工程执行 `logout_project`。管理员也可在服务器的“在线与写入”页面点击“读取授权”，核实人员、工程和授权时间后撤销。退出网页登录不会撤销已授予的 MCP 权限。权限降级、禁止访问、修改工程密码、切换访问方式或撤销授权后，原授权不能继续越权使用。

本机文件位于 `~/.config/luojian-mcp/grants/`。Windows 使用当前用户的 DPAPI 保护，macOS 和 Linux 限制为当前用户可读写。请保护该目录，避免复制或同步。服务端保存授权摘要和身份信息。浏览器的密码、Cookie 和 WPS 登录令牌不会写进这些文件或返回给 AI。长期授权只允许已确认的单工程内容操作，不能修改访问权限、删除工程或再次分配授权。

旧配置中明确指定的工程密码、工程会话或 WPS 登录信息仍按原方式使用。需要浏览器登录时，请使用没有预设这些凭据的新连接。旧配置凭据不会因 `logout_project` 被删除。

## 同步本机署名

未使用浏览器授权的普通项目默认使用运行 MCP 的电脑登录名。如果络简网页设了自己的昵称，可以在侧栏昵称窗口选择「导出 MCP 署名」。下载完成后，在接入包目录运行以下命令，将文件路径换成下载文件的实际位置。

```powershell
node third-party/luojian-mcp/dist/server.cjs --import-nickname "C:/Users/你的用户名/Downloads/luojian-mcp-nickname.json"
```

重启 MCP 后，普通工程使用导入的昵称署名。网页改名后可重新导入。网页没有导出按钮时，可在 MCP 配置中填写与网页相同的 `nickname`。显式配置的个人昵称优先。WPS 和现有工程会话使用服务器记录的署名。

## 验证与维护

- 程序安装在当前用户的 `~/.config/luojian-mcp`。配对配置只保存 HTTPS 地址和指纹。每次启动 MCP 时会重新下载并核对公开证书，根证书更换后需取得新地址。不要关闭 TLS 校验。
- 默认保留已有连接。其他客户端可将 `--client codex` 改为 `--client stdio`，导入输出的连接描述文件。同名连接冲突时，使用 `--name luojian-lan` 另建连接。卸载注册可用 `codex mcp remove luojian`，另取名称时替换为实际名称。
- 调用 `join_project` 加入目标工程后，`save_file` 可下载附件、Markdown 和工程备份。未配置 `fileRoot` 时保存在当前用户的 `Downloads/Luojian`。上传需要明确指定交换目录。
- 服务器支持四类 Markdown 导出时，使用 `read_project` 的 `view: "markdown"` 或 `save_file` 的 `kind: "markdown"`。用 `scope` 选择 `project`、`page`、`resource` 或 `document`。除整个工程外需传对应的 `id`。续读和下载可传 `atRevision` 校验修订。旧版单页接口可能不返回修订号。
- 新开 Codex 任务检查 `connection` 和 `workspace`。配对不授予工程访问权。需要登录时请用户在本机浏览器完成。不要在对话里收集密码，也不要把原有工程密码或会话传给其他服务器。
