# WPS 登录部署与项目授权

此功能由服务器管理员选配。未部署 WPS 应用时，普通工程照常运行，WPS 访问方式明确显示尚未配置。

## 1. 开放平台准备

使用可以实际开通用户授权的 WPS 开放平台应用，取得 APPID、APPKEY，并申请最小权限 `kso.user_base.read`。在开发者后台的安全配置中登记络简授权回调地址，例如：

```
https://192.168.1.20/api/auth/wps/callback
```

应使用实际部署、用户可以访问的地址，并按控制台要求完成应用发布/可用范围配置。WPS 对个人应用的公开说明存在差异，本版不保证任意个人账号都能自行申请；以你的开发者后台可开通的应用类型和权限为准。

官方接入依据：[用户授权流程](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/flow)、[获取用户 access_token](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/get-token/get-user-access-token)、[获取用户信息](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/user-info)。其他观察见 [调研记录](WPS_LOGIN_RESEARCH.md)。

## 2. 服务器配置

### 统一登录入口

服务器依据「服务配置 → 统一访问地址」和实际 HTTPS 端口生成回调。示例入口 `https://192.168.1.20/` 对应 `https://192.168.1.20/api/auth/wps/callback`。切换到 `https://team.example.org:3210/` 后，回调为 `https://team.example.org:3210/api/auth/wps/callback`。

1. 在 WPS 开发者后台「安全配置 → 用户授权回调配置」登记完整地址。若应用允许多个回调，建议同时登记两个入口。详见 [WPS 用户授权流程](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/flow)。
2. 保存服务配置并等待重启。在「WPS 配置」核对生效地址及端口。运行中的统一入口会自动用于登录、换取令牌、云文件、云关联与知识库授权，无需重填密钥或手改旧回调。不要将维护端口或 MCP 指纹填入 WPS。
3. 确认浏览器信任新站点后重新登录。切换过程中未完成的登录请关闭再试，旧站点的授权码和会话不会转发。保留原应用 ID，避免已有 WPS 工程失去对应的身份。

### Windows 服务管理页

换电脑后提示“WPS 登录未配置”时，先在**新服务器**完成以下步骤。发行包、工程备份和数据目录都不带应用密钥。Windows 服务以 LocalService 运行，当前终端中的临时变量也不会自动传给服务。

1. 新装时，从部署目录运行 `start.bat`。覆盖升级时，先停止原服务、备份数据，再更新程序并运行 `start.bat`。用执行安装或启动的 Windows 账号在该目录运行 `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\manage-server.ps1`。详见[Windows 服务管理](WINDOWS_SERVICE.md)。
2. 在“WPS 配置”点击“读取配置”，按提示确认 Windows 管理员授权。核对应用 ID 和回调地址。这里读取的是本机受保护的配置，密钥不会回显。首次配置及更换应用时必须输入密钥，同一应用修改回调等设置时可留空保留原密钥。
3. 填写 APPID、APPKEY 和与开放平台登记一致的完整回调地址。使用现有工程时请保留原 APPID。请复制当前回调地址并在开放平台登记。需要分配成员时，勾选“启用企业通讯录与用户组”，按下方步骤[检测通讯录与用户组](#检测通讯录与用户组)。只有已获邮箱权限时才启用邮箱查询。单独配置登录不会自动开通通讯录、用户组或云文件。
4. 提醒在线用户先保存，再点击“保存配置”。原来运行中的服务会自动重启，已停止的服务仍需启动。若提示配置已变化，请重新读取并核对。若提示重启未确认，先核对服务状态与“运行日志”，再读回设置。不要反复提交密钥。
5. 服务加载配置后，在“WPS 配置”中点击“复制 WPS 登录入口”。在客户端从该地址进行下方登录自查。绑定工程后，由服务器管理员在“项目权限”授权。管理页地址 `http://127.0.0.1:3211/` 仅用于本机管理，不可填作 WPS 回调。

**换机时的回调**　IP 或端口改变时，先同步更新 WPS 平台和服务器配置，再分发新入口和接入包。浏览器须能到达回调地址，服务器须能访问 WPS。不要把密钥写入聊天、截图、项目或客户端配置。

### 检测通讯录与用户组

1. 在“WPS 配置”中，企业 ID 和根部门 ID 可先留空，点击“检测通讯录与用户组”。填写密钥时使用表单内的应用凭据，密钥留空时使用运行中服务的同一应用凭据。检测只读，不保存配置、不重启服务。
2. 先看应用凭据与[服务主体](https://open.wps.cn/documents/app-integration-dev/wps365/server/app/get-sp)的检测结果，核对应用所属企业及启用状态。**企业 ID 区分大小写**，注意 `I`、`l`、`1` 和 `O`、`0`。确认企业无误后优先点击“填入企业 ID”。即使部分通讯录接口未通过，服务主体仍可能返回企业 ID。
3. 应用只获准查看部分部门时，选择「通讯录入口 → 按 WPS 授权范围」再检测。服务使用应用令牌[读取组织架构授权范围](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/range/get-range)，[批量查询部门](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/dept/batch-dept-info)，不请求企业根部门。检测会列出可读的部门数量，并抽查最多 5 个部门的下级部门和人员。WPS 只返回个人、没有返回部门时，页面会提示检查数据权限。保存后「项目权限」会按部门显示入口，联系人和部门字段使用同一范围。此选项会跟随 WPS 数据授权变化，不会自动授予任何人项目权限。
4. 若要限制在单一部门，请选择「指定根部门」。从企业根部门开始浏览时，可点击“填入两个 ID”。若只需某个子部门，请保留其实际 ID，勿填 `0` 或用企业根部门覆盖。再次检测会检查指定部门的子部门和成员，指定 ID 无效时不会自动切换范围。用户组单独检测，可见范围可能超出该部门。填入后请重新检测，核对通过后点击“保存配置”。

[获取根部门](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/dept/get-root-dept)返回 `403000001` 时，还应核对「权限管理 → 数据权限 → 通讯录权限范围」是否覆盖企业根部门。用户身份调试成功无法证明应用也能读取此部门。若出现 `invalid_scope`，按失败项核对企业自建应用的**只读应用权限**。部门与成员需要 `kso.contact.read`，用户组需要 `kso.group.read`。个人登录授权无法代替应用授权。若检测通过但列表为空或缺人，请核对指定部门、通讯录数据范围和应用可用范围。按 WPS 的[权限申请说明](https://open.wps.cn/documents/app-integration-dev/guide/self-app/develop-app)调整后，[提交版本发布](https://open.wps.cn/documents/app-integration-dev/guide/self-app/release-app)，待企业管理员审核通过、版本已发布后重新检测。

### Node.js 和容器部署

在实际启动服务的进程环境中配置以下变量。Windows 服务也可使用下文的管理员脚本。本机与局域网管理页及项目授权流程依赖 Windows 服务，单独启动 Node.js 或容器时，这些变量只启用相应的 WPS 能力，无法通过普通工程客户端分配成员。

| 变量 | 内容 |
| --- | --- |
| `WENSHU_WPS_APP_ID` | 应用 APPID |
| `WENSHU_WPS_APP_SECRET` | 应用 APPKEY，仅保存在服务端受保护环境 |
| `WENSHU_WPS_REDIRECT_URI` | 后台登记的完整授权回调地址 |

在配置了这些变量的同一环境中启动络简。APPKEY 不要放入项目、浏览器代码、工程 ZIP、聊天或截图。生产环境建议使用 HTTPS 反向代理。服务器须能访问 `https://openapi.wps.cn`。反向代理应保留对外的 Host（含非默认端口），由代理覆盖设置 `X-Forwarded-Proto: https`，并转发 WebSocket。代理访问日志应屏蔽回调查询串中的授权码和 state。

用户应通过回调地址对应的同一服务来源访问络简。协议、主机和端口都要与登记的回调一致。本次单机联调使用已登记的局域网 IPv4 地址和 HTTPS 完成了登录。实际部署时，请确认每台客户端都能访问该地址并信任对应证书。服务器更换地址后，需要同步更新开放平台回调和服务器配置。不要把其他电脑的入口设为 `localhost`，该地址指向访问者自己的电脑。

配置缺失或无效、WPS 不可达、用户取消授权、返回身份无效时均拒绝签发 WPS 项目会话。不会改用项目密码或开放访问作为回退。配置状态可由 `GET /api/auth/wps/status` 检查，该接口不会返回 APPKEY 或 OAuth token。

### Windows 服务的命令行配置

如需从命令行配置，请先安装 Windows 服务，在对应部署目录打开**管理员权限的 64 位 Windows PowerShell 5.1**。可用以下命令代替管理页的配置步骤。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\configure-wps.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\windows-service.ps1 -Action Restart
node .\scripts\wps-preflight.mjs https://192.168.1.20
```

1. 第一条命令依次询问 APPID、完整回调 URL 和 APPKEY。请使用不含查询参数的回调地址。密钥在隐藏提示中输入，勿粘进命令行。重新配置时需再次输入密钥，同一应用默认沿用原目录设置。
2. 需要启用第 6 节的企业目录与联系人时，在第一条命令末尾加 `-Directory`，按提示提供企业 ID、根部门 ID，只有取得企业邮箱授权时才选 `y`。加 `-DisableDirectory` 可关闭目录。重启会中断在线编辑，请提前通知用户。
3. 第三条命令将示例地址替换为用户实际访问的协议、主机和端口。若使用内置证书且 Node 未信任其签发机构，可在已信任该证书的浏览器访问下一节的状态地址。无参数预检读取当前终端，无法检查 Windows 服务的专用配置。

服务专用配置存放在 `%ProgramFiles%\LuojianWorkspaceService\wps-login.dpapi`，覆盖同名的服务环境变量。使用 Windows [DPAPI 本机保护](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.dataprotectionscope?view=netframework-4.8.1)，文件只允许管理员、SYSTEM 和[络简服务 SID](https://learn.microsoft.com/en-us/windows/win32/api/winsvc/ns-winsvc-service_sid_info) 读取。请勿分享、复制该文件，或把密钥写入 `service.json`。迁移到新机器时重新配置。卸载服务会保留设置，停用前可在管理页选择“移除配置”，或运行第一条命令并加 `-Remove`，确认后重启服务，原有服务环境变量仍会生效。

### 接入前自查

在部署目录运行下列命令。第一条检查当前进程环境中的登录配置，设置了联系人或部门目录时还会校验企业 ID、根部门 ID 和功能开关。第二条请换成实际访问地址，它只读取运行中服务的匿名状态，不发送本机密钥，也不跟随跳转。两条命令都不会发起 WPS 授权，失败时退出码为 1。

```sh
node scripts/wps-preflight.mjs
node scripts/wps-preflight.mjs https://192.168.1.20
```

Windows 服务与交互式终端可能使用不同的环境变量，重点核对运行中服务的结果。两份 Compose 配置已支持传入第 2、6、7 节的登录与目录设置。修改环境变量后需要重新创建容器。可在容器里运行 `docker compose exec linkweave node scripts/wps-preflight.mjs` 检查实际环境。使用独立 HTTPS 配置时需加上 `-f compose.https.yaml`。不要将含密钥的 .env 或完整 Compose 配置输出分享给他人。

1. 确认已保存配置并启动服务。环境变量方式需重启使用这些变量的服务。密钥首尾不要带空格。回调路径必须是 `/api/auth/wps/callback`，不能预填 `state`、`code` 或 `error`。
2. 从用户将要使用的浏览器打开 `https://192.168.1.20/api/auth/wps/status`，先把示例 IP 和端口换成实际地址。未登录时应看到 `available: true` 和 `authenticated: false`。若 `available: false`，根据 `message` 检查应用配置，或改用与回调完全相同的协议、主机和端口。这个检查只验证本地配置和访问来源，无法验证密钥是否正确、外网是否可达或租户是否已允许授权。
3. 在同一浏览器打开服务地址下的 `/api/auth/wps/start`，使用测试账号授权。独立窗口会向服务器核验当前登录状态，成功后显示账号姓名和“进入工作空间”。也可以在同一窗口检查状态接口中的 `authenticated: true` 及 `identity` 中的应用、企业和用户 ID。网络失败或超时先检查服务器到 WPS 的网络。若授权失败，核对密钥、已登记回调、应用发布范围、权限和服务器时钟。取消或超时后点击“重新登录 WPS”，不要重复使用带授权码的回调链接。

## 3. 先创建工程，再分配权限

选择“服务器工程”与“WPS 账号与项目成员”。创建阶段无需填写成员名单。可以选择以下任一路径。

- **立即登录**。完成 WPS 登录后创建工程。当前账号成为所有者，初始只有所有者可以进入。公开工程名称也不会授予其他账号阅读权限。
- **创建后再登录 WPS**。勾选此项并设置编辑密码。绑定前按密码保护方式运行。持有编辑密码的人员可以更改访问设置，请保管好密码。之后在“分享项目 → 访问设置”选择 WPS，核对当前登录账号后点击“绑定 WPS”。原密码和旧工程会话随绑定失效，绑定账号成为所有者。

服务器管理员在本机或通过同子网 HTTPS 控制台打开“项目权限”，选择已绑定的 WPS 工程。在“组织架构”中点击“添加部门”授权整个部门及其下级部门，点击部门名可展开添加个人。在“用户组”中可预览成员并选择整个组。人员、部门、用户组均可设置“不可见”“可阅读”“可下载”“可编辑”“可管理”。核对后点击“保存权限”。管理页仅列出 WPS 工程，未绑定的密码工程需先由客户端完成绑定。保存遇到权限版本冲突时，重新读取工程权限后再操作。

- 最多设置 200 条个人规则（含禁止访问），部门和 WPS 通讯录用户组合计最多 50 条。
- 个人规则始终优先。删除个人规则后，按所属部门和用户组的最高权限访问。个人不可见可阻止通过组加入。
- 项目管理者可在「分享 → 访问设置」分配成员权限。单独设置页面时请使用「页面选项 → 分享页面」。详见[五档权限与版本回退](ACCESS.md)。
- 部门和用户组按登录者的真实 WPS 归属分别核验。服务端读取[用户所在部门](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/user/get-user-dept)，直属部门缺少父部门 ID 时再查询部门详情，按 ID 逐级确认到当前目录入口。无法核实的路径不授予权限。服务器在会话期间定期复核，常规查询在同一登录下最多复用 60 秒。保存权限后，此工程不再采用保存前的查询。加入工程和在浏览器中确认 MCP 授权时重新查询所需的组织归属。WPS 自身的同步延迟另计。
- 首次登录时，主窗口收到回调、重新获得焦点或发现登录窗口关闭时会查询服务器。只有当前工作空间、项目和表单仍有效且服务器已确认登录，才继续加入。手机提示已登录但授权尚未返回时，仍须完成 WPS 授权。切换账号和额外云授权继续要求相应窗口返回确认。
- 工作空间、账号入口与在线成员显示已核验的 WPS 头像。旧的 HTTP 和省略协议的受信地址统一尝试 HTTPS。普通尺寸、版本、格式参数可以保留。含签名等参数的地址由服务端按登录会话临时读取，前端只拿到随机地址。图片只在内存缓存，退出或会话过期后原地址失效。头像为空、来源不受支持或加载失败时保留图标或姓名首字。头像链接不写入工程。
- 同一应用、企业和用户在同一工程只显示一个在线成员。本人优先显示本设备的身份，其他成员优先显示当前页面的活动。同名的不同账号仍分别显示。每台设备独立同步，断开一台不会让其他设备离线。维护更新仍按实际连接判断。
- 退出或取消授权可回到原表单点击“重新检查登录”。从项目账号菜单退出 WPS 后，共用该登录身份的其他标签页也需要重新登录。

### 授权后仍无法加入

1. 在「服务器管理 → 项目权限」选择相同工程编号，确认部门或用户组的权限至少为「可阅读」，点击「保存权限」。若账号有个人「不可见」规则，请按企业 ID 和用户 ID 核对。需要恢复按组继承时，移除该个人规则并保存。
2. 成员核对登录框中的 WPS 身份。已登录且账号正确时，点击「检查权限并加入」，无需重新扫码或清理站点数据。只有登录身份不对时才换号。早于 1.28.14 的客户端点击「加入」才会提交工程权限检查。
3. 如提示未返回可核实的组织归属，检查应用通讯录范围是否覆盖成员及其所在部门，或在「用户组 → 成员」中核对本人。WPS 配置检测成功只代表对应接口可用。成员归属仍以 WPS 在本次查询返回的数据为准。
4. 如提示无法读取组织架构，请在「WPS 配置」检查应用权限和网络。组织服务不可用时，服务器不能凭过期归属授予权限。

### 组织和用户组配置

在第 2 节的基础上启用企业通讯录。Windows 服务在“WPS 配置”中设置，或使用 `scripts/configure-wps.ps1 -Directory`，其他部署设置 `WENSHU_WPS_ENTERPRISE_CONTACTS=1`、`WENSHU_WPS_DIRECTORY_COMPANY_ID` 和 `WENSHU_WPS_DIRECTORY_ROOT_ID` 并重启服务。详见第 6 节。仅配置基础登录时可创建个人独享的 WPS 工程并调整既有授权。关闭目录后不能新增人员和组，依赖组授权的成员可能无法加入。

- 组织架构依赖应用权限 `kso.contact.read`，从指定部门或授权部门列表开始，按可见范围查询[部门人员](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/user/get-dept-user)。
- WPS 用户组授权依赖应用权限 `kso.group.read`。使用当前企业向应用开放的 [WPS 通讯录用户组](https://open.wps.cn/documents/app-integration-dev/wps365/server/group/mgr/get-group-list)和[组成员](https://open.wps.cn/documents/app-integration-dev/wps365/server/group/member/get-member-list)。组的可见范围由 WPS 决定，可能超出上述根部门。WPS 协作聊天群和通知推送目标不会自动获得工程权限。
- 企业 ID、根部门 ID 和应用密钥均由管理员配置。项目所有者无需手填人员编号。

## 4. 访问与管理

成员打开项目链接并登录后，服务器按 WPS 身份和个人、部门和用户组权限决定其角色。管理员保存实际权限变更后，旧工程会话失效，用户需重新加入。已移除且无其他授权的成员无法继续使用旧 HTTP 会话、协作连接、媒体凭据或导出链接。

WPS 工程不能用密码提权或更换所有者。永久删除和迁移工程仍限所有者。

登录时浏览器只取得不透明的 HttpOnly 会话 Cookie，服务端验证用户信息后不保留普通登录的访问令牌或刷新令牌。单独授权的云功能在服务器内存中保留短期访问令牌。服务重启后需要重新登录，有效期上限为 WPS 返回的凭证有效期与一天中的较短者。

普通登录窗口的状态有效期为 10 分钟，只能使用一次。重新发起登录或退出时，之前绑定到当前浏览器的未完成登录作废。创建、加入、首次绑定或退出时，客户端可用 `X-WPS-Expected-Principal` 传递 `encodeURIComponent(JSON.stringify([appId, companyId, userId]))`。若实际登录账号已变化，服务端返回 `409 WPS_IDENTITY_CHANGED`，用户应先核对新账号再提交。该请求头只检查账号是否一致，权限始终由服务端会话和项目成员名单决定。

更换 APPID 会改变账号作用域，原项目会拒绝错误应用的身份；变更应用前请先备份并规划成员迁移。

## 5. 备份和实际验收

工程内容导出不包含 APPKEY、OAuth token 或登录会话。复制完整服务器数据目录可保留项目 WPS 成员设置；恢复到另一服务时应配置原应用，再重新登录。将工程 ZIP 导入为新项目时由创建者选择新的访问方式，创建后再授权成员，不从内容中的伪字段授予权限。

本机模拟授权与单机基础登录的验证范围见[验证记录](VALIDATION.md)。实际部署仍需用已注册应用分别验证所有者、阅读者、编辑者、组成员和名单外账号，核对回调、应用可用范围、目录范围和网络连通性。

建议使用独立浏览器配置文件同时测试，不同标签页通常共用同一登录 Cookie。创建者和编辑者进入同一测试项目，确认阅读者不能写入、名单外账号不能加入，随后让编辑者退出，确认创建者看到的协作者列表同步移除该账号。再用两个共用 Cookie 的标签页测试切换账号，确认旧表单不会以新账号误提交。

## 6. 智能表格部门目录

企业可单独开启「部门」字段的目录查询。使用企业已授权的自建应用，在现有登录配置之外申请应用权限 `kso.contact.read`，并给服务端设置下列变量。

| 变量 | 内容 |
| --- | --- |
| `WENSHU_WPS_DIRECTORY_COMPANY_ID` | 此应用获准查询通讯录的企业 ID |
| `WENSHU_WPS_DIRECTORY_ROOT_ID` | 单一部门用实际部门 ID。按应用授权的部门范围浏览时使用 `@wps:org` |

同企业 WPS 项目的编辑者可以选择该范围下的部门。自动获取使用单选联系人字段与同项目的已验证 WPS 成员，部门超出授权范围时留空。目录凭证仅在服务端内存中缓存，表格保存部门名、稳定标识及可用路径。部署前需用真实企业应用核验通讯录范围及账号 ID，当前测试使用模拟租户响应。 [应用凭证](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/get-token/selfapp-tenant-access-token) · [子部门查询](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/dept/get-dept-list) · [用户部门查询](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/user/get-user-dept)

## 7. 联系人和创建人的人员信息

「获取更多信息」沿用第 6 节的企业目录配置。应用可用范围和目录部门范围都需覆盖对应成员。部门、直属领导和工号使用 `kso.contact.read`。企业邮箱需要另外申请应用权限 `kso.user_mailbox.read` 并设置 `WENSHU_WPS_DIRECTORY_MAILBOX=1`，读取开通的 WPS 企业邮箱地址。 [批量查询用户](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/user/batch-get-user) · [企业邮箱查询](https://open.wps.cn/documents/app-integration-dev/wps365/server/email/user_mailbox/get-user-mailbox)

有效的 WPS 阅读者和编辑者可请求 `POST /api/projects/{projectId}/smart-person-info`，使用项目会话 Bearer token。请求包含 `requests` 数组，每批最多 40 个不同的 `contactId`，各自列出所需的 `parts`。服务端按当前项目成员与已保存的表格字段校验请求，响应的 `people` 数组只包含本次查询获得的信息。字段代码和响应形状见离线 OpenAPI。 [接口定义](api/openapi.json)

人员信息结果只在当前授权会话内显示。本地项目、离线快照和工程备份仅保留字段设置。目录未配置时实时查询返回 `503`，请求超出已保存表格设置时返回 `403`。旧记录中的联系人若已脱离项目或企业范围，查询会跳过该联系人，其余联系人仍可显示。

## 8. 智能表格云文件

设置 `WENSHU_WPS_CLOUD_FILES=1`，沿用第 2 节的应用配置和授权回调地址。在 WPS 开发者后台启用以下用户授权权限，并确认应用可用范围覆盖需要选择云文件的账号。 [WPS 用户授权流程](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/flow)

| 用户授权权限 | 用途 |
| --- | --- |
| `kso.user_base.read` | 校验授权账号与当前文枢 WPS 账号一致 |
| `kso.file.read` | 浏览文件夹，读取文件元数据、预览和下载权限，获取原格式下载地址 |
| `kso.file.search` | 浏览最近、我的云文档和共享给我的文件，按名称搜索已授权的 WPS 云文件 |
| `kso.doclib.read` | 列出用户可见的团队文档库 |

使用 WPS 登录共享项目的编辑者，在「图片和附件」单元格打开「WPS 云文件」后按提示授权。授权窗口使用当前浏览器的 WPS 身份会话。授权到期或退出 WPS 登录后需重新授权。「星标」和「常用」可选当前账号能够预览的候选文件。确认添加时，文枢重新核对权限及稳定原件链接，任一个文件无法核对时会显示错误。保存表格后，项目成员可以在 WPS 中打开已保存的链接，访问仍由原件的 WPS 权限控制。 [文件搜索](https://open.wps.cn/documents/app-integration-dev/wps365/server/yundoc/file/search-file) · [团队文档库](https://open.wps.cn/documents/app-integration-dev/wps365/server/yundoc/teams-doclib/get-doclib-list) · [文件元信息](https://open.wps.cn/documents/app-integration-dev/wps365/server/yundoc/file/get-file-info-by-id)

项目阅读者和编辑者都可在已保存的 WPS 云附件上点「下载」。文枢确认当前工程仍引用该原件，再使用该成员自己的授权复核原件标识和 WPS 下载权限。浏览器使用即时签发的 HTTPS 地址下载原格式文件。项目持久数据和备份保存稳定链接及文件标识，WPS 云文件授权凭据保留在服务端内存。旧版和手动添加的分享链接从 WPS 打开。 [文件权限](https://open.wps.cn/documents/app-integration-dev/wps365/server/yundoc/file/get-file-info-by-id) · [获取下载地址](https://open.wps.cn/documents/app-integration-dev/wps365/server/yundoc/file/get-file-download)

接口 `GET /api/auth/wps/cloud-files/start` 使用现有 WPS 浏览器会话开启授权流程。项目云文件接口同时校验 Bearer token 和对应的 WPS 浏览器会话。状态和单件下载接口接受项目阅读者和编辑者，目录浏览和选择需要编辑权限。选择接口最多接受 20 个文件，逐个复核后返回原件链接、显示名称及文件标识。 [接口定义](api/openapi.json)

自动化验收使用合成 WPS 响应。真实租户需复核许可范围、各来源的可见文件、不同成员的下载权限和较旧文件的存储域名。如果 WPS 返回的下载域名不在公开接口列出的品牌域范围内，用户可从原件页面下载。

## 9. 单向关联的 WPS 多维表来源

设置 `WENSHU_WPS_CLOUD_RELATIONS=1` 并沿用第 2 节的应用配置和回调地址。在同一 WPS 应用中启用第 8 节列出的四项**用户授权**权限，并增加查询多维表的 `kso.dbsheet.read`。附件云文件和多维表关联分别授权，两项功能可独立启用。普通 WPS 登录仍只申请基础身份权限。 [WPS 用户授权](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/flow) · [多维表读取权限](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/get-schema)

项目编辑者在「单向关联」中打开「从其他文件关联」，选择「WPS 云文件」并完成授权。选择 `.dbt` 文件后可选择来源数据表。可用的来源视图必须通过记录范围校验。确认字段设置后，在文枢保存表格。通过 WPS 登录的阅读者和编辑者都可以在已有该关联的智能表格中使用「授权 WPS 关联来源」，用各自的账号读取原件。成员还需在 WPS 具备对应文件和记录的读取权限。 [WPS 视图接口](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/views/get-view) · [WPS 记录分页](https://open.wps.cn/documents/app-integration-dev/wps365/server/dbsheet/records/list-record)

在选择器中，「共享给我」列出收到的文件，「我分享的」列出当前账号对外分享的文件，「星标」和「常用」读取该账号的 WPS 列表。输入名称可搜索当前账号有权访问的 WPS 多维表格。清除关键词或选择「返回目录」可回到先前浏览的位置。 [WPS 文件搜索](https://open.wps.cn/documents/app-integration-dev/wps365/server/yundoc/file/search-file) · [WPS CLI 官方接口目录](https://github.com/wps365-open/cli/releases/tag/v0.3.6)

设置 `WENSHU_WPS_CLOUD_WIKI=1` 可启用「知识库」来源。在 WPS 开放平台启用用户授权 `kso.wiki.readwrite`，再由编辑者在知识库标签页单独授权。文枢使用该授权读取知识库、目录和文件元信息，使用多维表授权核对原件权限和读取记录。工程保存的是原件标识。项目成员读取已有的关联时使用各自的多维表授权。 [WPS CLI 官方接口目录](https://github.com/wps365-open/cli/releases/tag/v0.3.6) · [WPS 知识库权限](https://open.wps.cn/documents/app-integration-dev/guide/open-components/agentspace-chat-websdk)

授权凭据只保存在服务端内存中。文枢表格保存来源文件、数据表和所选记录的标识，工程备份与离线渲染只使用已保存的内容。授权会话中的智能表格按读取到的来源数据计算关联和查找引用。接口会报告无法用于关联的视图，某些无法按文枢字段类型精确表达的结果以文本提供。源文件授权、记录或视图变化时，用当前原件权限和返回内容重新校验。

WPS 登录工程的所有者已有多维表读取授权时，保存启用「内容变更时通知联系人」的任务，会安排首次后台读取并建立比较基准。所有者成功刷新已保存的云来源也可以建立基准并登记后台检查。监控范围包括手动单向关联的源记录标题、自动匹配结果、查找和汇总结果，以及依赖这些外部值的公式。同一组来源全部可读时，服务比较前后两次读取的结果。结果发生变化后，规则按已保存的条件生成提醒。收件人从目标记录已保存的联系人字段与工程成员名单取交集。收件箱显示目标表、任务、记录及成功检测时间。

提醒确认保存后，在线收件人的智能表格会更新通知未读数和已打开的收件箱。工程 WebSocket 只传递更新信号，内容通过当前收件人的通知接口读取。重新连接工程后也会刷新收件箱。

所有者关闭浏览器标签后，服务仍可在 WPS 登录和来源授权有效期间读取，单组来源的后台检查至少间隔 30 秒。每组按自己的到期时间唤醒，与收件箱的定时检查独立。服务可同时检查四组来源。一组完成后，已到检查时间的另一组即可接续。仅由暂停任务使用的来源组停止读取并保留原到期时间。授权仍有效时，恢复任务后已到期的组进入待检查队列，未到期的组按原时间检查。首次完整读取重新建立基准，暂停期间的变更不会补发。退出 WPS 登录、授权过期或来源拒绝读取会撤销后台检查登记。比较指纹和监控登记只保存在服务端内存，来源值仅在本次读取和计算期间使用。访问权限、任务所在智能表或其关联的本地来源表发生变更后重新建立比较基准。改动资料名称或其他无关智能表时继续使用原比较基准。所有者重新加入工程并完成关联来源授权后，已启用的任务会在后台建立新基准，包括服务重启后的首次加入。先授权再加入也会恢复检查。读者的个人授权只供其查看来源。

`GET /api/auth/wps/cloud-relations/start` 使用现有 WPS 浏览器会话启动单独授权。项目接口同时校验项目 Bearer token 和对应的 WPS 浏览器会话。

| 接口 | 权限与用途 |
| --- | --- |
| `GET /api/projects/{projectId}/wps-cloud-relations/status` | 阅读者或编辑者查看此浏览器会话的授权状态 |
| `GET /api/projects/{projectId}/wps-cloud-relations` | 已单独授权的编辑者浏览文件及目录 |
| `POST /api/projects/{projectId}/wps-cloud-relations/select` | 已单独授权的编辑者读取一个候选云文件，选择操作无需先保存关联 |
| `POST /api/projects/{projectId}/wps-cloud-relations/read` | 已单独授权的阅读者或编辑者刷新一个来源，工程中必须已有已保存的文件引用 |

两个读取接口均接受只含一项 `{driveId, fileId}` 的 `entries` 数组。响应包含可读的表结构和记录，以及适用时的校验提示。自动化验收使用合成 WPS 数据。真实租户需复核应用权限、个人盘和团队文档、原件分级权限及允许读取的视图和字段。 [接口定义](api/openapi.json)

## 10. 联系人企业通讯录

设置 `WENSHU_WPS_ENTERPRISE_CONTACTS=1` 并沿用第 6 节的企业 ID、根部门 ID 和自建应用凭据。管理员在 WPS 授予应用 `kso.contact.read`，将通讯录可见范围覆盖需要读取的部门。当前企业的 WPS 项目编辑者可在联系人选择器浏览所选入口及范围内的子部门成员。 [WPS 部门成员查询](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/user/get-dept-user)

在联系人框输入姓名，或点「从通讯录选择 → 企业通讯录」后搜索。服务器通过 WPS 部门成员接口按页查询授权范围内的活跃成员，按姓名片段匹配，忽略空白、大小写和全半角差异。搜索覆盖尚未浏览的页面。名单较大时先显示已找到的成员，可补全姓名或继续搜索。清空关键词后可继续浏览原名单。查询失败可重试。选择器使用符合限制的 WPS HTTPS 头像地址，缺失或加载失败时显示姓名首字。保存的联系人包含姓名及作用域内的稳定标识。工程访问和文枢通知接收资格仍由项目成员授权决定，部门自动同步和人员扩展沿用各自的授权规则。

`GET /api/projects/{projectId}/wps-enterprise-contacts` 接受可选姓名参数 `q`（最多 256 个字符）和翻页参数 `cursor`。每次返回最多 50 人。如有 `nextCursor`，即使本批没有匹配项，也应携带原查询词和该游标继续。游标绑定当前项目、会话和查询，10 分钟后失效。 [接口定义](api/openapi.json)

此配置授权的是企业目录。WPS 把个人账号目录称为「我的联系人」。金山文档开放平台的权限表列有 `user_contacts`，公开接口总览目前未给出对应的读取接口。WPS 协作客户端的 `chooseContact` 需要应用配置可信域名并完成 JSAPI 鉴权，个人目录的读取和选人回读仍待联调。 [WPS 联系人字段教程](https://bbs.wps.cn/topic/18232) · [金山文档权限说明](https://developer.kdocs.cn/server/guide/permission.html) · [API 总览](https://developer.kdocs.cn/server/guide/api-overview.html) · [WPS 客户端选人](https://open.wps.cn/documents/app-integration-dev/wps365/client/web-jsapi/business/contact/chooseContact)

## 11. 联系人关联组织通讯录

设置 `WENSHU_WPS_PARTNER_CONTACTS=1`，使用第 6 节的企业应用凭据及 `kso.contact.read` 应用授权。当前企业的 WPS 项目编辑者可在「从通讯录选择 → 关联组织」浏览 WPS 返回的活跃关联组织、可用部门及成员。能读取哪些组织和部门由 WPS 应用授权与关联组织可见范围决定。 [关联组织列表](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/partners/get-partners) · [关联组织部门](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/partners/get-partners-dept-list) · [关联组织成员](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/partners/get-partners-dept-user-list)

项目接口 `GET /api/projects/{projectId}/wps-partner-contacts` 每页最多返回 50 项。组织、部门和翻页凭据限当前项目会话，10 分钟有效。表格仅保存所选联系人的姓名及按关联关系生成的稳定标识。工程访问和通知资格仍按已验证的项目成员身份授权。 [接口定义](api/openapi.json)

## 12. 智能表格按钮发送 WPS 协作消息

部署方可为企业自建应用启用协作消息。设置 `WENSHU_WPS_MESSAGES=1` 和 `WENSHU_WPS_MESSAGES_COMPANY_ID`，沿用登录的 `WENSHU_WPS_APP_ID` 与 `WENSHU_WPS_APP_SECRET`。在 WPS 开发者后台启用应用机器人的发消息能力，给发布版本授予应用权限 `app:kso.chat_message.readwrite`，将目标成员加入应用可用范围。群聊还需先加入该应用机器人。服务端会向 WPS 核对租户凭据对应的应用、企业和服务主体状态。 [应用机器人](https://open.wps.cn/documents/app-integration-dev/guide/robot/app) · [服务主体](https://open.wps.cn/documents/app-integration-dev/wps365/server/app/get-sp) · [发送消息](https://open.wps.cn/documents/app-integration-dev/wps365/server/im/message/single-create-msg)

群聊由部署方设置 `WENSHU_WPS_MESSAGE_GROUPS`，格式如下。使用实际群聊 ID 和已创建的文枢项目 ID。字段面板显示群聊名称，保存群聊别名。

```json
[
  { "id": "support", "label": "项目支持群", "chatId": "oc_example_001", "projectIds": ["P0123456789AB"] }
]
```

在使用 WPS 登录的共享项目中，编辑者可为按钮选择个人或群组。个人可以指定项目成员，也可引用当前记录的联系人字段。联系人须属于同一企业、同一应用且仍有项目权限。一次最多发送给 20 位成员。卡片标题和正文可以插入本记录的字段值。可添加最多 3 个打开 HTTP 或 HTTPS 页面链接的按钮。卡片接收后直接在 WPS 协作显示。 [卡片整体结构](https://open.wps.cn/documents/app-integration-dev/guide/card/card-structure)

保存按钮后，点击记录中的按钮才会发送。文枢从服务器读取已保存的按钮和记录，再将标题、正文和配置的链接发送给 WPS。若数据在发送前变化，需要检查最新记录。发送成功表示 WPS 接受请求。若服务超时或只接受了部分发送，先查看接收端。相同请求标识在当前服务进程内五分钟去重。已使用模拟 WPS 响应验证，真实送达需经租户授权实测。 [接口定义](api/openapi.json)

协作消息也可添加到多步骤按钮和分支。流程先保存前面的记录改动，再读取当前触发记录生成消息。WPS 接受发送后继续后面的步骤。发送失败或结果未知时，流程停在该步，前面已保存的记录改动仍有效。流程尝试发送前会保存请求标识，同一请求在 15 分钟内重试不会再次发送，即使服务已重启。服务重启后如提示无法确认该次运行结果，可先查看接收端和表格。

### 个人消息卡片互动

在 WPS 开发者后台的「事件与回调 → 回调配置」登记实际部署的 HTTPS 地址，例如 `https://wenshu.example.com/api/wps/card-callback`，并订阅「WPS 协作消息卡片」回调 `xz_card`。将「加密配置」中的 `encrypt_key` 设置为文枢服务端环境变量 `WENSHU_WPS_CARD_CALLBACK_KEY`。后台验证地址前，先启动配置了此密钥和同一 `WENSHU_WPS_APP_ID` 的文枢。代理应将原始请求路径、正文和 `X-Kso-Date`、`X-Kso-Authorization` 请求头完整转发。 [接收并处理回调](https://open.wps.cn/documents/app-integration-dev/wps365/server/callback-subscription/receive-callback)

个人消息可选链接按钮或互动按钮。最多配置 3 个互动按钮，每个可修改触发记录或向指定数据表新增一条记录。只有收到该卡片且仍拥有同企业项目编辑权限的成员可执行。执行成功后，按钮显示配置的点击后文案。每位接收者的每个按钮有 7 天有效期，可完成一次操作。项目访问设置变更后需发送新卡片。 [WPS 交互回传](https://open.wps.cn/documents/app-integration-dev/guide/card/interactive-widget/callback)

## 13. 自动任务和联系人提醒的 WPS 投递

完成第 12 节的 WPS 协作消息配置后，可将 `WENSHU_WPS_NOTIFICATION_PROJECT_IDS` 设为工程 ID 的 JSON 数组，例如 `["P0123456789AB"]`。重启服务后，名单内且启用 WPS 登录的共享项目可以额外投递 WPS 协作卡片。默认使用文枢收件箱。

自动任务使用项目所属企业的应用身份发送。联系人提醒沿用本次明确选择的通知对象及五秒撤回期，发送前复核发起者的编辑权限。两种提醒都只投递给与发起身份属于同一应用、同一企业且仍有工程权限的成员。WPS 卡片显示通用提醒，表格和记录信息在文枢收件箱查看。

外部来源的变更提醒成功保存到收件箱后，会立即安排一轮已有的 WPS 卡片投递。服务端在请求 WPS 前持久化本次尝试，并再次核对当前工程权限和记录。发送失败或结果未知时，文枢收件箱仍保留提醒，相同通知只尝试投递一次。本功能使用模拟服务验证，真实租户送达仍待联调。 [WPS 发送消息](https://open.wps.cn/documents/app-integration-dev/wps365/server/im/message/single-create-msg)

## 14. 智能表格按钮执行 AirScript

在 WPS 文件创建脚本后，从脚本菜单复制 webhook 链接，从中取得文件 ID 和脚本 ID。在 WPS 脚本编辑器获取脚本令牌。部署方设置 `WENSHU_WPS_AIRSCRIPT=1`，并在 `WENSHU_WPS_AIRSCRIPT_REGISTRY` 中登记实际的工程、企业、脚本以及保管令牌的环境变量。可设置固定的 `argv` 和 `sheetName`，在 `fieldArgs` 登记最多 20 个可绑定字段的参数名。每个动态参数名单独登记，固定 `argv` 使用不同的名称。 [脚本令牌](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/AirScript/script-token/AirScript-apitoken-instro)

```json
[
  { "projectId": "P0123456789AB", "companyId": "company_example", "id": "sync_orders", "label": "同步订单", "fileId": "file_example", "scriptId": "V2-example", "tokenEnv": "WENSHU_WPS_AIRSCRIPT_TOKEN_ORDERS", "argv": { "mode": "summary" }, "fieldArgs": ["amount"], "sheetName": "订单" }
]
```

将真正的令牌填入上例中的 `WENSHU_WPS_AIRSCRIPT_TOKEN_ORDERS` 环境变量并重启服务。已通过工程所属企业 WPS 登录的编辑者可从按钮的「执行操作 → 执行 AirScript」选择已登记脚本。在「脚本入参」中可将 `amount` 等参数绑定到本表字段，保存字段与表格后点击记录上的按钮。工程保存脚本别名和参数到字段的绑定。

文枢读取所点击记录的已保存值，将已绑定参数与固定参数一同发给 WPS，脚本从 `Context.argv.amount` 等名称读取。支持文本、数值、日期、时间、复选框和单选及多选等普通录入字段。已绑定的空单元格传入 `null`，选择「不传递」会省略对应参数。WPS 使用令牌指定的权限在登记的文件内执行，文枢显示运行状态，脚本结果和日志可在 WPS 查看。 [同步执行接口](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/AirScript/script-token/AirScript-apitoken-api)

在按钮设置中点「配置脚本流程」，可以增加登记的脚本并调整先后。首个脚本运行前，服务端验证所有脚本、参数来源和已保存的字段值。服务端按流程顺序执行，每步开始前重新检查编辑权限和已保存的版本。发生错误、工程版本变化或整个流程超过 20 秒时停止，并显示已完成数量和停止步骤。已完成的 WPS 脚本可能已修改相应文件。 [WPS 流程设置](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/AirScript/AirScript-quickstart)

需要将脚本返回值作为后续入参时，在来源脚本的登记中加入 `"shareResult": true`，在目标脚本登记 `"resultArgs": ["payload"]` 等允许接收返回值的参数名。`fieldArgs` 和 `resultArgs` 合计最多 20 个不同的参数名，固定 `argv` 使用其他名称。配置流程时，从目标步骤「脚本入参」下拉菜单中选择较早的脚本。同一流程内按 WPS `data.result` 的原始字符串传递。目标脚本从 `Context.argv.payload` 等名称读取。结果缺失、来源删除、步骤顺序无效或参数超过 8 KiB 时，文枢显示相应错误。运行回执只记录执行状态和进度，完整日志可在 WPS 查看。 [同步执行响应格式](https://open.wps.cn/documents/app-integration-dev/guide/dbsheet/AirScript/script-token/AirScript-apitoken-api)
