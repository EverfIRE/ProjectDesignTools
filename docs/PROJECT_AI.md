# 远程 AI 项目连接

复制已发布的共享项目链接，在支持预登记 OAuth 客户端的 AI 工具中使用本站的 MCP 地址，或使用独立 JSON HTTP 接口。授权页显示客户端、回调域、项目及许可范围。私有项目使用对应项目密码，WPS 项目使用当前已登录的成员身份。分享链接只用于选定工程，浏览器会话、WPS 凭据和项目密码留在络简。

## 工程结构与排版建议

远程 AI 调用 `project_context`，本地 MCP 用 `read_project` 读取 `overview` 或 `layout`，均可取得 `editingGuide`。修改前先读目录和相邻页面，预演时再看拟修改后的建议。建议不自动移动页面，也不更改权限。

- `hierarchy`、`types` 和 `links` 说明页面归属、资料类型和引用方式。例如把「结算」放在「产品设计」下，正文用 `diagram.docId` 嵌入流程，跟踪清单用 `smartTable` 复用同一份资料。白板通过专用页绑定，再用 `pageLink.pageId` 从正文进入。
- `layout` 和 `preserve` 说明标题、栏宽、图注、窄屏顺序和内容保护规则。`current` 给出未归档页数、顶层页数和最常用的三种组件栏宽。优先沿用同类页，长文用 12 列，对照用 6+6，图文可用 8+4。
- `checks` 最多返回 8 个带对象 ID 的提示，包括顶层堆放、同级重名、标题跳级和失效引用。按 ID 核对用途后再应用。已有正文、自定义摘要、历史作者及其他页面复用的资料都应保留。

## 开启服务

设置 `WENSHU_PUBLIC_URL` 为 AI 客户端可以访问且信任证书的 HTTPS 站点地址，再登记客户端 ID、显示名称及精确回调地址。

```powershell
$env:WENSHU_PUBLIC_URL = 'https://workspace.example.org'
$env:WENSHU_AI_CLIENTS = '[{"id":"my-assistant","name":"我的 AI","redirectUris":["https://client.example.org/oauth/callback"]}]'
node server/index.js
```

回调可以使用 HTTPS 或带指定端口的 `http://127.0.0.1` / `http://[::1]`。配置的回调地址须与客户端发送的值完全一致。留空 `WENSHU_AI_CLIENTS` 即停用远程 AI 接口。

代理终止 HTTPS 时，需要让代理保留 `Host`，覆盖 `X-Forwarded-Proto` 为 `https`，并以 `WENSHU_AI_TRUSTED_PROXIES` 配置直接连接后端的代理 IP，可用逗号分隔多个 IP。后端监听地址或网络应限制为代理可访问。检查使用实际 TCP 对端；代理收到的用户提供的转发标头需要被覆盖。随附 `compose.https.yaml` 已把 Caddy 固定到专用网络的 `172.30.251.2`，如该网段已被占用，可同时设置 `WENSHU_PROXY_SUBNET` 和 `WENSHU_PROXY_IP`。 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

浏览器和 AI 执行进程都需要能访问该地址，并验证证书。使用当前电脑的 `localhost` 或服务端局域网 IP 时，云端 AI 进程可能无法访问。支持的配置方式为预登记 OAuth 客户端，实际兼容性取决于客户端是否能填写已登记的 `client_id` 与回调 URI。

## 发现与授权

共享项目链接的 HTTP `Link` 标头用 `service-meta` 指向 `/.well-known/linkweave-ai`。此发现地址提供 MCP、JSON HTTP、OAuth 元数据和附件地址模板。MCP 客户端连接 `https://workspace.example.org/mcp`，使用 Streamable HTTP。支持 `2025-11-25`、`2025-06-18` 和 `2025-03-26` 协议版本。MCP POST 响应使用 JSON，初始化通知返回 `202`，GET 返回 `405`，无需保存 MCP 会话。 [Web 服务元数据链接](https://www.rfc-editor.org/rfc/rfc8631) · [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

- `/.well-known/oauth-protected-resource/mcp` 和 `/.well-known/oauth-protected-resource/api/ai/v1` 提供各自的受保护资源元数据。`/.well-known/oauth-authorization-server` 提供授权端与令牌端地址。
- `/oauth/authorize` 使用授权码和 PKCE S256。客户端发送 `response_type=code`、`client_id`、`redirect_uri`、`resource`、`state`、`code_challenge` 和 `code_challenge_method=S256`。`resource` 为完整 MCP 或 JSON HTTP 地址。可选 `scope` 支持 `project:read` 与 `project:edit`，默认为读取。可选 `project_link` 用于预选共享项目，未提供时由用户在络简授权页粘贴。
- `/oauth/token` 使用 `application/x-www-form-urlencoded` 交换授权码，提供 `grant_type=authorization_code`、`client_id`、`redirect_uri`、`resource`、`code` 和 `code_verifier`。客户端校验回调中的 `state`，之后用 `Authorization: Bearer <access_token>` 请求所授权的接口。
- 同一令牌仅用于签发时选定的工程与资源地址，有效期最长 24 小时。项目访问设置修改、项目删除、明确撤销或到期会终止授权。密码和开放模式下的有效授权与回执可跨服务重启。WPS 授权同时受成员身份和当前 WPS 登录会话约束，WPS 注销、会话过期或服务重启后需要重新授权。客户端无需把项目密码、络简会话令牌或 WPS 凭据写入设置。

[MCP OAuth 授权](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) · [OAuth PKCE](https://www.rfc-editor.org/rfc/rfc7636) · [受保护资源元数据](https://www.rfc-editor.org/rfc/rfc9728)

## 读取或修改内容

在 MCP 使用 `tools/list` 查询工具参数、`tools/call` 调用。在 JSON HTTP 使用带 Bearer 的 `GET /api/ai/v1` 查询工具参数，使用 `POST /api/ai/v1`，传入 `{"method":"工具名","arguments":{...}}`。只读授权可读取工程目录、解析本站项目深链、搜索页面、读取页面文字和组件入口、读取图表与独立资料及查询智能表格。索引、正文与资料读取支持分段。读取大型资料时使用同一修订下的分段数据，在修订变化后从首段重读。

使用 `project_context` 获取当前修订及内容 ID。用 `read_home` 查看首页模块、`read_page` 查看页面和内容块、`read_diagram` 查看 Mermaid 源码。这三个工具都支持 `format: "json"` 分段读取完整结构，便于核对模块、排版、节点坐标和连线样式。首页可指定 `moduleId`，页面可指定 `blockId`。对白板、表格等独立资料，按 `resourceId` 调用 `read_resource`。从 `offset: 0` 开始，依次将返回的 `nextOffset` 作为新偏移，直到它为 `null`，拼接同一修订的 `json` 字符串后再解析。保留资料引用的嵌入块可通过其 `resourceId` 继续读取原件。

编辑授权可用 `action_catalog` 列出本服务开放的操作。提供 `{"action":"page.create"}` 可读取单项参数定义，提供 `{"detail":"full"}` 可读取全部。以该目录为准，普通项目会话的 `/api/v1` 和本机 MCP 有不同的权限范围。

| 编辑目标 | 远程接口 |
| --- | --- |
| 项目首页 | `home.title`、`home.module.add`、`home.module.update`、`home.module.move`、`home.block.update`。用模块的 `span` 和 `height` 调整布局，按 `moduleId` 修改内容或引用。基础模块始终保留。 |
| 页面与组件 | 可创建、修改、移动或复制页面和内容块。跨页移动用 `block.move` 的 `targetPageId`。新增页面链接时 `block.add` 的 `pageId` 为所在页、`targetPageId` 为跳转目标，修改链接时用 `block.update` 的 `patch.pageId`。更换图片、视频与模型（`type: model`，FBX 或 OBJ）使用当前工程的 `assetId` 和对应 `url`。 |
| 图表 | 可创建和复制文档、应用 Mermaid 源码、调整方向和布局、修改节点和连线、移动或复制多个节点、分组、设置跳转对和 Collection。可修改连线端点、线形、颜色、控制点及文字。 |
| 白板 | 用 `page.create` 配合 `kind: "board"` 新建白板。可用 `resourceId` 绑定已有 `visualBoard` 资料。对指定 `pageId` 或 `resourceId` 执行 `board.edit`，在 `operations` 传入 `element:add` 或 `element:update`，增改分组、便签、笔画、媒体及连线。 |
| 电子表格 | `spreadsheet.edit` 可写入单元格、调整格式与尺寸、合并或拆分、增加或选择工作表、保存图表视图、悬浮组件和工作簿内的数据区域。每个 `cells` 操作最多写入 200 个单元格。 |
| 智能表格 | `smartTable.create` 可传普通字段、记录和视图。`smartTable.edit` 支持新增、命名和切换数据表，编辑字段与视图、调整顺序、批量增改记录和设置样式。最多 25 个操作，每个批量记录操作最多 25 行。`query_smart_table` 每次最多返回 30 行。 |
| 其他资料与导入 | 可新建、改名和复制资料，更新绘图、渲染和已启用扩展的内容。可使用 `import.mindmap`、`import.graphs`，也可用 `import.markdown` 提供单个普通 Markdown 文本 `source`，指定 `targetPageId` 追加到活动普通页面，另传 `replaceTitle: true` 可用导入的标题替换页面名。默认保留旧标题和自定义摘要。 |

请在络简界面管理项目设置、归档与还原、删除内容、整体替换首页或白板、配置智能表格表单及自动任务。启用自动任务或联系人通知的智能表格不接受委托记录编辑。含 `<!-- linkweave:` 结构化快照的 Markdown 及工程 JSON 请在工作空间预览后导入。批次中的每项均执行相同的权限和内容检查。

`resolve_link` 返回的页面目标使用 `target.kind: "page"` 表示目标类别，用 `target.pageKind` 表示页面类型。已经定位的块、智能表或视图会附带 `selection`，其中包含可用于后续读取的 ID。通过 `extension_types` 分页读取当前启用的扩展资料类型，提供插件 ID、资料类型与数据版本可读取签名契约，例 `{"pluginId":"sample-counter","resourceType":"review-checklist","dataVersion":1}`。写入扩展资料时把契约对应的数据放在 `extension.data`，可以显式使用返回的 `content.defaultData`。

```json
{
  "method": "preview_changes",
  "arguments": {
    "expectedRevision": 5,
    "action": "page.create",
    "args": {"title": "项目安排", "blocks": [{"type": "markdown", "content": "# 当前安排"}]}
  }
}
```

预演返回 `planId`、当时的 `revision`、有效期及已生成的内容 ID。在预演有效且工程修订未变化时，使用 `{"method":"apply_changes","arguments":{"requestId":"add_plan_notes","planId":"返回的 planId"}}` 提交预演内容。每个新写入使用新的 `requestId`。遇到网络中断时，使用 `operation_result` 和原请求 ID 查询，或在原授权仍有效时原样重试。回执保留 24 小时，查询受原授权约束。对于明确的直接修改，可用 `apply_changes` 提供 `requestId`、`expectedRevision`、`action` 和 `args`。未提交的预演计划在五分钟后、重启后或从缓存移除后需要重新生成。

使用 `project.batch` 一次预演或保存 1–64 个内容操作。`args.steps` 中的每项包含 `action` 和 `args`。操作按顺序验证，后续步骤可使用前面的显式内容 ID。某一步失败时整批不写入。导入命令须独立执行。回执包含 `stepCount`，较长的批次用 `omittedSteps` 标记未逐项列出的结果。大量生成 ID 的单项操作可能通过 `omitted` 标注省略数量，可在应用后回读工程核对。

回执中的 `revision` 是操作保存时的修订，`currentRevision` 是返回回执时工程的修订。`link` 指向受影响的页面、图表或资料。确认回执后，可通过 `read_page`、`read_diagram`、`read_resource` 或 `query_smart_table` 回读改动内容。

若服务返回 `503 STORAGE_OUTCOME_UNKNOWN`，本次磁盘保存的持久状态待核对。服务重启后可在原授权仍有效时用原 `requestId` 调用 `operation_result`，核对磁盘上恢复的回执，再决定是否原样重试。

## 附件与撤销

JSON HTTP 的 `GET`、`HEAD /api/ai/v1/assets/{assetId}?projectId={projectId}` 使用读取授权下载同一工程内的附件。附件下载支持 Range 与 `If-Match`。已有附件换版使用同一路径的 `PUT`，凭编辑授权上传原二进制，保持附件 ID、名称和 MIME。传入 `X-Expected-Revision`、`Idempotency-Key`、新文件的十六进制 `X-Asset-Sha256` 与原 MIME 的 `Content-Type`。保存后可依据回执和下载 `ETag` 核对新版内容。

打开线上共享项目的访问设置管理授权。密码和开放项目的编辑者可以撤权，WPS 项目由所有者管理。相关 API 是正常项目会话保护的 `GET /api/projects/{projectId}/ai-delegations` 与 `DELETE /api/projects/{projectId}/ai-delegations/{grantId}`。
