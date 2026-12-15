# WPS 登录部署与项目授权

此功能由服务器管理员选配。未部署 WPS 应用时，普通工程照常运行，WPS 访问方式明确显示尚未配置。

## 1. 开放平台准备

使用可以实际开通用户授权的 WPS 开放平台应用，取得 APPID、APPKEY，并申请最小权限 `kso.user_base.read`。在开发者后台的安全配置中登记络简授权回调地址，例如：

```
https://luojian.example.com/api/auth/wps/callback
```

应使用实际部署、用户可以访问的地址，并按控制台要求完成应用发布/可用范围配置。WPS 对个人应用的公开说明存在差异，本版不保证任意个人账号都能自行申请；以你的开发者后台可开通的应用类型和权限为准。

官方接入依据：[用户授权流程](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/flow)、[获取用户 access_token](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/get-token/get-user-access-token)、[获取用户信息](https://open.wps.cn/documents/app-integration-dev/wps365/server/certification-authorization/user-authorization/user-info)。其他观察见 [调研记录](WPS_LOGIN_RESEARCH.md)。

## 2. 服务器配置

从服务器环境变量提供：

| 变量 | 内容 |
| --- | --- |
| `WENSHU_WPS_APP_ID` | 应用 APPID |
| `WENSHU_WPS_APP_SECRET` | 应用 APPKEY，仅保存在服务端受保护环境 |
| `WENSHU_WPS_REDIRECT_URI` | 后台登记的完整授权回调地址 |

在配置了这些变量的同一环境中启动络简。APPKEY 不要放入项目、浏览器代码、工程 ZIP、聊天或截图。生产环境建议使用 HTTPS 反向代理。服务器须能访问 `https://openapi.wps.cn`。反向代理应保留对外的 Host（含非默认端口），由代理覆盖设置 `X-Forwarded-Proto: https`，并转发 WebSocket。代理访问日志应屏蔽回调查询串中的授权码和 state。

用户应通过回调地址对应的同一服务来源访问络简。若从另一个局域网 IP/域名开始登录，浏览器无法把绑定在原来源的登录事务 Cookie 带到不同来源的回调中；请统一入口域名和登记回调。公开文档未明确所有私网地址/localhost 的注册支持范围，实际以开放平台控制台校验为准。

配置缺失或无效、WPS 不可达、用户取消授权、返回身份无效时均拒绝签发 WPS 项目会话。不会改用项目密码或开放访问作为回退。配置状态可由 `GET /api/auth/wps/status` 检查，该接口不会返回 APPKEY 或 OAuth token。

### Windows 服务安装与配置

使用 `start.bat` 的服务器由 Windows 的 LocalService 账号运行，交互式终端中的临时变量不会自动传入服务。请先从新版部署目录运行一次 `start.bat` 完成安装，然后从同一目录打开**管理员权限的 64 位 Windows PowerShell 5.1**，依次执行下列命令。升级已有服务时，先确认服务配置指向本次更新的部署目录。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\configure-wps.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\windows-service.ps1 -Action Restart
node .\scripts\wps-preflight.mjs https://luojian.example.com
```

1. 第一条命令依次询问 APPID、完整回调 URL 和 APPKEY。请使用不含查询参数的回调地址。密钥在隐藏提示中输入，勿粘进命令行。重新配置时需再次输入密钥，同一应用默认沿用原目录设置。
2. 需要启用第 6 节的企业目录与联系人时，在第一条命令末尾加 `-Directory`，按提示提供企业 ID、根部门 ID，只有取得企业邮箱授权时才选 `y`。加 `-DisableDirectory` 可关闭目录。重启会中断在线编辑，请提前通知用户。
3. 第三条命令将域名替换为用户实际访问的协议、主机和端口。若使用内置证书且 Node 未信任其签发机构，可在已信任该证书的浏览器访问下一节的状态地址。无参数预检读取当前终端，无法检查 Windows 服务的专用配置。

服务专用配置存放在 `%ProgramFiles%\LuojianWorkspaceService\wps-login.dpapi`，覆盖同名的服务环境变量。使用 Windows [DPAPI 本机保护](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.dataprotectionscope?view=netframework-4.8.1)，文件只允许管理员、SYSTEM 和[络简服务 SID](https://learn.microsoft.com/en-us/windows/win32/api/winsvc/ns-winsvc-service_sid_info) 读取。请勿分享、复制该文件，或把密钥写入 `service.json`。迁移到新机器时重新配置。卸载服务会保留设置，停用前可运行第一条命令并加 `-Remove`，确认后重启服务，原有服务环境变量仍会生效。

### 接入前自查

在部署目录运行下列命令。第一条检查当前进程环境中的登录配置，设置了联系人或部门目录时还会校验企业 ID、根部门 ID 和功能开关。第二条请换成实际访问地址，它只读取运行中服务的匿名状态，不发送本机密钥，也不跟随跳转。两条命令都不会发起 WPS 授权，失败时退出码为 1。

```sh
node scripts/wps-preflight.mjs
node scripts/wps-preflight.mjs https://luojian.example.com
```

Windows 服务与交互式终端可能使用不同的环境变量，重点核对运行中服务的结果。两份 Compose 配置已支持传入第 2、6、7 节的登录与目录设置。修改环境变量后需要重新创建容器。可在容器里运行 `docker compose exec linkweave node scripts/wps-preflight.mjs` 检查实际环境。使用独立 HTTPS 配置时需加上 `-f compose.https.yaml`。不要将含密钥的 .env 或完整 Compose 配置输出分享给他人。

1. 将三个变量设置在实际启动服务器的账号与进程环境里，重启服务。密钥首尾不要带空格。回调路径必须是 `/api/auth/wps/callback`，不能预填 `state`、`code` 或 `error`。
2. 从用户将要使用的浏览器打开 `https://luojian.example.com/api/auth/wps/status`，先把域名换成实际地址。未登录时应看到 `available: true` 和 `authenticated: false`。若 `available: false`，根据 `message` 检查应用配置，或改用与回调完全相同的协议、主机和端口。这个检查只验证本地配置和访问来源，无法验证密钥是否正确、外网是否可达或租户是否已允许授权。
3. 用实际测试账号发起一次授权。成功后再次访问状态接口，确认 `authenticated: true` 及 `identity` 中的应用、企业和用户 ID。网络失败或超时先检查服务器到 WPS 的网络。若授权失败，核对密钥、已登记回调、应用发布范围、权限和服务器时钟。取消或超时后重新发起，避免重复使用回调链接。

## 3. 创建项目与添加成员

1. 新建工程，保存位置选择“服务器工程”。
2. 访问方式选择“WPS 账号与项目成员”。
3. 点击“登录 WPS”，在登录弹窗完成真实 WPS 授权。原表单内容保留。
4. 登录状态会显示经过验证的企业 ID、用户 ID 和姓名；当前账号自动成为项目创建者。
5. 在成员栏配置允许进入的账号，每行格式为：

```
企业ID,用户ID,reader
企业ID,另一用户ID,editor
```

`reader` 为阅读者，`editor` 为编辑者，最多 200 位成员。创建者无需重复填写。账号 ID 必须来自同一应用下的真实 WPS 登录结果；名称相同不能代替账号 ID。不同企业的同名用户分别处理。

待授权成员可以先从项目链接完成 WPS 登录，查看登录面板中自己的企业 ID/用户 ID，再由创建者添加。未列入成员时仍无法进入项目。应用本身的 WPS 可用范围也须允许该账号授权。

如果弹窗无法通知原窗口，授权完成并关闭弹窗后，可在原表单点击“重新检查登录”，确认账号后再提交。项目与图表左侧账号菜单均可退出本浏览器中的络简 WPS 会话。共用登录状态的其他标签页访问 WPS 项目时也需要重新登录。

## 4. 访问与管理

成员打开项目链接并登录后，服务器决定其实际角色。创建者从“分享项目 → 访问设置”维护名单；修改后旧会话撤销，当前创建者取得新会话。移除成员后，其已有 HTTP、WebSocket、媒体 Cookie、导出链接和 API 权限均失效。

客户端角色、昵称和访问设置缓存只用于展示，不能作为授权凭据。WPS 模式不接受项目密码提高权限；编辑者不能更改名单、切换访问模式或永久删除整个工程。创建者可以按访问设置明确切换回其他模式，届时所有旧会话也会重新认证。

登录时浏览器只取得不透明的 HttpOnly 会话 Cookie，服务端验证用户信息后不保留普通登录的访问令牌或刷新令牌。单独授权的云功能在服务器内存中保留短期访问令牌。服务重启后需要重新登录，有效期上限为 WPS 返回的凭证有效期与一天中的较短者。

普通登录窗口的状态有效期为 10 分钟，只能使用一次。重新发起登录或退出时，之前绑定到当前浏览器的未完成登录作废。创建、加入、修改 WPS 访问设置或退出时，客户端可用 `X-WPS-Expected-Principal` 传递 `encodeURIComponent(JSON.stringify([appId, companyId, userId]))`。若实际登录账号已变化，服务端返回 `409 WPS_IDENTITY_CHANGED`，用户应先核对新账号再提交。该请求头只检查账号是否一致，权限始终由服务端会话和项目成员名单决定。

更换 APPID 会改变账号作用域，原项目会拒绝错误应用的身份；变更应用前请先备份并规划成员迁移。

## 5. 备份和实际验收

工程内容导出不包含 APPKEY、OAuth token 或登录会话。复制完整服务器数据目录可保留项目 WPS 成员设置；恢复到另一服务时应配置原应用，再重新登录。将工程 ZIP 导入为新项目时由创建者明确选择新的访问方式和成员配置，不从内容中的伪字段授予权限。

本轮自动化使用独立本机 OAuth 测试服务，验证了浏览器弹窗、绑定 Cookie、回调、项目创建/成员管理、阅读者和未授权账号、旧权限失效及失败保护，没有借用现有浏览器的 WPS 会话。真实部署仍需用已注册应用分别验证创建者、阅读者、编辑者和名单外账号，并核对实际回调域名、应用可用范围和网络连通性。

建议使用独立浏览器配置文件同时测试，不同标签页通常共用同一登录 Cookie。创建者和编辑者进入同一测试项目，确认阅读者不能写入、名单外账号不能加入，随后让编辑者退出，确认创建者看到的协作者列表同步移除该账号。再用两个共用 Cookie 的标签页测试切换账号，确认旧表单不会以新账号误提交。

## 6. 智能表格部门目录

企业可单独开启「部门」字段的目录查询。使用企业已授权的自建应用，在现有登录配置之外申请应用权限 `kso.contact.read`，并给服务端设置下列变量。

| 变量 | 内容 |
| --- | --- |
| `WENSHU_WPS_DIRECTORY_COMPANY_ID` | 此应用获准查询通讯录的企业 ID |
| `WENSHU_WPS_DIRECTORY_ROOT_ID` | 此应用获准读取的实际部门 ID，使用具体 ID |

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

设置 `WENSHU_WPS_ENTERPRISE_CONTACTS=1` 并沿用第 6 节的企业 ID、根部门 ID 和自建应用凭据。管理员在 WPS 授予应用 `kso.contact.read`，将通讯录可见范围覆盖需要读取的部门。当前企业的 WPS 项目编辑者可在联系人选择器浏览该根部门及范围内的子部门成员。 [WPS 部门成员查询](https://open.wps.cn/documents/app-integration-dev/wps365/server/address-book/user/get-dept-user)

从「从通讯录选择」进入后，切换到「企业通讯录」。每页读取最多 50 位活跃成员，可搜索已加载名单。选择器使用符合限制的 WPS HTTPS 头像地址，缺失或加载失败时显示姓名首字。保存的联系人包含姓名及作用域内的稳定标识。工程访问和文枢通知接收资格仍由项目成员授权决定，部门自动同步和人员扩展沿用各自的授权规则。

`GET /api/projects/{projectId}/wps-enterprise-contacts` 接受该项目会话的可选 `cursor`。继续浏览使用上一次响应的 `nextCursor`。暂存翻页凭据作用域为当前项目会话，10 分钟后失效。 [接口定义](api/openapi.json)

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
