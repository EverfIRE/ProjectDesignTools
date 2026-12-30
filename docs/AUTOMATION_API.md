# 络简项目自动化接口

络简提供版本化 HTTP API、同页 JavaScript 接口、操作参数目录和服务器浏览器截图。脚本可以读取项目、创建内容、试运行、保存，并通过布局和截图检查修改结果。

## 1. 从哪里开始

服务默认地址为 `https://localhost:3210`。在其他电脑调用时，把 localhost 换成服务器的局域网 IP。若使用服务生成的证书，请将 `NODE_EXTRA_CA_CERTS` 指向服务器的 `data/.tls/local-ca.crt` 的可信副本，再启动客户端。

| 入口 | 内容 |
| --- | --- |
| `/api-docs.html` | 可搜索的接口参考页面 |
| `GET /api/v1/catalog` | 63 个高层内容命令、33 个原子操作及参数、当前限制 |
| `GET /api/v1/schema.json` | JSON Schema 2020-12；对象、命令、操作与截图请求 |
| `GET /api/v1/openapi.json` | OpenAPI 3.1 接口定义 |
| `GET /api/v1/render/status` | 浏览器是否可用、当前渲染任务和限制 |
| `GET /api/v1/health` | 服务健康状态与版本 |
| `GET /api/v1/workspace` | 当前数据目录的工作空间 ID 和项目列表。配置正式访问地址时也提供 `publicUrl` |
| `window.WenShu` | 当前 Wiki 或图表标签页的操作接口 |

离线参数副本位于 [api/openapi.json](api/openapi.json)、[api/automation-schema.json](api/automation-schema.json) 和 [api/action-catalog.json](api/action-catalog.json)。运行时目录是当前版本的准确信息；不要从本说明猜测字段。源码改动后执行 `npm run api:docs` 更新这些副本，`node scripts/api-docs.mjs --check` 检查一致性。

包内 [../examples/wenshu-client.mjs](../examples/wenshu-client.mjs) 使用 Node.js 22+ 自带 fetch，不依赖额外 SDK。完整示例为 [../examples/project-edit.mjs](../examples/project-edit.mjs)：加入项目、创建一页、保存前后截图与布局、将两个内容块调整为双列。该示例会在所选项目中新建页面，请填写要编辑的项目编号和密码。

```sh
NODE_EXTRA_CA_CERTS=/absolute/path/local-ca.crt \
WENSHU_URL=https://127.0.0.1:3210 \
WENSHU_PROJECT_ID=P你的项目编号 \
WENSHU_PASSWORD=你的编辑密码 \
WENSHU_OUTPUT=./project-edit-output \
node examples/project-edit.mjs
```

Windows PowerShell 可先设置 `$env:NODE_EXTRA_CA_CERTS`、`$env:WENSHU_URL`、`$env:WENSHU_PROJECT_ID`、`$env:WENSHU_PASSWORD`，再运行同一个 Node 命令。不要将实际密码写入源码或提交到仓库。

## 2. 创建、加入与认证

### 创建项目

```http
POST /api/v1/projects
Content-Type: application/json

{
  "name": "产品资料",
  "password": "your-editor-password",
  "readerPassword": "your-reader-password",
  "nickname": "自动化编辑员"
}
```

`accessMode` 可选 `protected`（默认）、`public-read` 或 `open`。前两者需要编辑密码；`protected` 可另设 `readerPassword`，`public-read` 不设阅读密码，`open` 不需要任何密码。创建成功返回 201，包含 `token`、`clientId`、`nickname`、`role`、安全的 `access` 元数据和 `project`。同时可传入现有 `home`、`pages`、`documents`，与界面的“带入当前项目资料”一致；媒体二进制需要上传或用完整 ZIP 恢复。

### 加入项目

```http
POST /api/v1/projects/PROJECT_ID/join
Content-Type: application/json

{"password":"your-editor-password","nickname":"自动化编辑员","role":"editor"}
```

阅读会话使用 `role:"reader"`。编辑者可以修改；阅读者可以读取内容、搜索、导出和截图，不能写入项目或上传媒体。`public-read` 的阅读身份和 `open` 的两种身份均可省略 `password`；仍会取得真实会话。省略 `role` 时，`public-read` 默认阅读者，其他模式默认编辑者。需要只读访问时请显式发送 `role:"reader"`。没有访问模式字段的旧工程继续按 `protected` 处理。

### 查询和修改访问设置（v1.14）

- `GET /api/v1/projects/{projectId}/access` 无需会话，只返回项目编号及 `{mode, hasEditorPassword, hasReaderPassword}`，不返回内容或密码摘要。
- `PUT /api/v1/projects/{projectId}/access` 需要编辑者 Bearer 会话，发送 `{expectedRevision, accessMode, password?, readerPassword?}`。例如把工程改为免密预览，可发送 `{"expectedRevision":12,"accessMode":"public-read"}` 并沿用已有编辑密码。
- 原本没有编辑密码的 `open` 工程改回受保护模式时，必须提供新编辑密码。已有密码时省略或留空编辑密码表示保留；在 `protected` 下省略阅读密码表示保留，传空字符串表示清除独立阅读密码。
- 保存后项目修订增加，旧会话与旧下载票据失效；响应包含新项目快照、`access` 及当前编辑者的新会话。调用方必须改用响应中的新 token，不能继续重试旧 token。完整规则见 [ACCESS.md](ACCESS.md)。

后续项目请求使用：

```http
Authorization: Bearer YOUR_SESSION_TOKEN
```

令牌只授权一个项目，有效期 24 小时；服务器重启或访问设置改变后重新加入。令牌不得放在 URL 的 `token` 参数中。昵称作为实际会话署名，不允许通过页面 patch 伪造 `updatedBy`。浏览器的 `window.WenShu.state()` 不返回令牌。

HTTP 请求既可从本机程序发出，也可由同源页面调用。应用对浏览器请求执行同源检查。局域网内的服务端程序可直接调用接口。

## 3. 读取项目与结构

以下路径均以 `/api/v1/projects/{projectId}` 开头，并要求项目 Bearer 会话。JSON 结果包含 `projectId` 和 `revision`，再附表中的字段。

| GET 路径 | 结果 / 用途 |
| --- | --- |
| `/` | `project`：完整项目快照 |
| `/home` | `home`：首页标题、模块顺序、列宽与内容 |
| `/pages` | `pages`；默认只列未归档页面 |
| `/pages?archived=all` | 包含回收站的全部页面；`true` 仅归档页面 |
| `/pages?parentId=null` | 根页面；也可指定父页面 ID |
| `/pages/{pageId}` | `page` 和 `breadcrumbs` |
| `/pages/{pageId}/blocks` | `pageId` 和 `blocks` |
| `/pages/{pageId}/blocks/{blockId}` | `pageId` 和 `block` |
| `/pages/{pageId}/backlinks` | 引用该页面的 `backlinks` |
| `/documents` | 图表文档 `documents` |
| `/documents/{documentId}` | `document`，含 mode、source、graph |
| `/documents/{documentId}/analyze` | 图形节点数、边数、环、DAG 等 `analysis` |
| `/search?q=关键词&tag=标签` | 未归档页面的全文搜索结果 |
| `/layout` | 全项目可编辑布局结构，无需安装浏览器 |
| `/export.json` | 兼容项目 JSON 导出结果 |
| `/markdown` | 整个工程的 Markdown，含首页、归档页面、图表及独立资料 |
| `/pages/{pageId}/markdown` | 当前页面 Markdown 文本 |
| `/resources/{resourceId}/markdown` | 单份资料的 Markdown |
| `/documents/{documentId}/markdown` | 图表 Markdown，保留节点、布局及连线 |
| `/documents/{documentId}/mermaid` | 图表 Mermaid 文本 |

`/layout` 返回作者设置的结构：home 配置、页面的父级/顺序/块类型/列宽/图表引用，以及图表节点坐标和连接点。这里的节点坐标是图形数据的坐标，页面列宽是 12 栅格中的 12、6、4；它们不是浏览器测量出的页面像素坐标。需要实际换行、高度和溢出信息时调用第 6 节的 `/render/layout`。

## 4. 修改、试运行与协作

### 高层命令

```http
POST /api/v1/projects/PROJECT_ID/actions
Authorization: Bearer YOUR_SESSION_TOKEN
Content-Type: application/json

{
  "requestId": "ai_create_page_001",
  "expectedRevision": 12,
  "action": "page.create",
  "args": {
    "id": "p_project_intro",
    "title": "项目说明",
    "tags": ["说明"],
    "blocks": [
      {"id":"b_goal","type":"markdown","span":6,"content":"## 目标\n\n填写项目目标。"},
      {"id":"b_plan","type":"markdown","span":6,"content":"## 计划\n\n填写阶段安排。"}
    ]
  }
}
```

常规成功结果：

```json
{
  "projectId": "PROJECT_ID",
  "revision": 13,
  "requestId": "ai_create_page_001",
  "applied": true,
  "deduplicated": false,
  "dryRun": false,
  "result": {"pageId":"p_project_intro"},
  "project": {"id":"PROJECT_ID","revision":13}
}
```

上述 `project` 为节选；真实响应返回完整项目快照，保留它作为下一次操作的依据。自动分配的页面/块/节点 ID 在 `result` 中返回，字段随命令变化；也可按参数目录显式传入合法 ID。

### 关键规则

- `expectedRevision` 必须等于服务器当前修订号。其他成员已保存修改时返回 409，重新读取、比较并重新规划，不能把旧修改机械换一个修订号再发送。
- `requestId` 为 1–128 位字母、数字、下划线或连字符。网络断开、不确定是否成功时，使用**同一会话、同一 requestId、完全相同请求**重试。
- 同一 requestId 换成不同内容返回 `IDEMPOTENCY_CONFLICT`。重复成功请求不再次写入，返回原始 action 结果与当前项目快照。
- 去重窗口为每个会话最近 2048 次受理的修改；不是永久的跨会话业务去重服务。会话失效或服务器重启后，先重新加入并读取项目确认结果。
- 真实变更通过原来的协作队列验证、落盘、确认和 WebSocket 广播，在线编辑者会收到更新。无实际变化不会提高修订号或改写作者日期。
- 同一个请求整体校验、整体保存；失败不会留下半份页面或半批操作。上限可从 catalog 的 `limits` 获取。

### 试运行

起草前先读取当前项目的 `editingGuide.aiRules`。在授权范围内，项目规范优先于通用模板和历史写法。1.28.23 起，填写了规范原文的工程要求 `/actions` 与 `/operations` 先预演。核对预演的 `editingGuide.review` 和完整原稿，用同一会话、客户端类型、修订和内容在 5 分钟内提交。每个会话保留最近 32 个预演，重新登录、项目更新或内容变化后请重新预演。收到 `AI_PREVIEW_REQUIRED` 时也按此流程处理。程序校验可执行条件，语义与文风由写入方逐条复核。详见[项目规范的优先级](PROJECT_AI.md#项目规范的优先级)。

在同一请求加入 `"dryRun":true`。结果返回拟议的 `project` 与 `result`，`applied:false`，不落盘、不广播、不提高修订号，也不占用去重 ID。正式提交前仍需检查最新修订；自动生成的实体 ID 可能与试运行不同。需要逐项对照时，自行提供稳定 ID。

试运行校验结构、引用、权限和容量。它不调用完整浏览器 Mermaid 引擎，不保证任意源码在语法层面可渲染。源码模式的错误会在真实渲染的 `warnings` 中暴露，供调用方继续调试。

### 原子操作批次

模型组件支持 `model:annotate`，参数和并发处理见[三维模型批注](MODEL_ANNOTATIONS.md)。

需要在一次修订中调整多个实体时调用 `/operations`：

```json
{
  "requestId": "ai_columns_002",
  "expectedRevision": 13,
  "ops": [
    {"kind":"block:update","pageId":"p_project_intro","id":"b_goal","patch":{"span":6}},
    {"kind":"block:update","pageId":"p_project_intro","id":"b_plan","patch":{"span":6}}
  ]
}
```

注意高层命令字段是 `blockId` / `nodeId` / `documentId`，底层原子操作沿用 `id` / `docId`。批次须含 1–4096 个原子操作，同时受约 2 MiB 操作载荷和项目容量限制；不要只按条数估计可提交大小。JSON 请求体总上限为 8 MiB。

## 由 AI 创建组合页面

在一次 `project.batch` 中依次准备资料、图表和页面。先从项目快照取修订号，通过 `dryRun: true` 检查引用、结构和权限。确认预览后，用同一份操作列表提交，结果按步骤返回。HTTP 仅在实际提交时记录 `requestId`，网络超时可用原请求重试。

| 操作 | 用途 |
| --- | --- |
| `project.batch` | 组合最多 64 条高层操作，失败时返回步骤编号并保留原项目 |
| `smartTable.create` | 从字段、视图及初始记录创建共享智能表格，返回资料 ID 和数据表 ID |
| `smartTable.edit` | 向独立资料、专用页面或内容块提交字段、记录和视图操作 |
| `graph.router.create` | 创建可双向跳转的 NameRouter 节点对 |
| `graph.collection.create` / `graph.collection.remove` | 打包或解除打包，保留原节点与连线 |
| `plot.example.create` / `webgl.example.create` | 分别创建 `interference` 和 `galaxy` 内置示例资料 |

在浏览器表面已打开项目时可直接执行下面的示例。自动化作者应先读取 `project.get` 或 HTTP 项目快照，选用未占用的 ID。资料和图表先于引用它们的页面创建。用 `WenShu.list()`、`GET /api/v1/catalog` 或 OpenAPI 查看各动作的完整参数。

```js
const steps = [
  { action: 'document.create', args: { id: 'overview', name: '实施总览' } },
  { action: 'document.create', args: { id: 'detail', name: '验收详情' } },
  { action: 'graph.router.create', args: {
    documentId: 'overview', targetDocumentId: 'detail',
    name: '验收', entryId: 'review_entry', exitId: 'review_exit'
  } },
  { action: 'node.create', args: { documentId: 'detail', id: 'check_scope', label: '核对范围' } },
  { action: 'edge.create', args: { documentId: 'detail', source: 'review_exit', target: 'check_scope' } },
  { action: 'graph.collection.create', args: {
    documentId: 'detail', id: 'review_steps',
    label: '验收步骤', nodeIds: ['review_exit', 'check_scope']
  } },
  { action: 'smartTable.create', args: {
    id: 'tasks', name: '责任清单', tableId: 'work',
    fields: [
      { id: 'task', title: '任务', type: 'text' },
      { id: 'done', title: '完成', type: 'checkbox' }
    ],
    records: [{ id: 'scope', values: { task: '核对范围', done: false } }]
  } },
  { action: 'page.create', args: {
    id: 'delivery', title: '验收记录',
    blocks: [
      { type: 'heading', content: '范围与步骤' },
      { type: 'diagram', docId: 'overview' },
      { type: 'smartTable', resourceId: 'tasks' }
    ]
  } }
];
const expectedRevision = WenShu.state().revision;
const preview = await WenShu.call('project.batch', { steps }, { expectedRevision, dryRun: true });
// 核对 preview.project 和 preview.result.steps 后，使用相同 expectedRevision 保存。
```

在 HTTP 中将 `action: "project.batch"`、`args: { steps }`、`requestId`、`expectedRevision` 和可选的 `dryRun` 发往项目的 `/actions`。Node 示例客户端也可调用 `client.batch(steps, { dryRun: true })`。

智能表格记录值以字段 ID 为键。例如将上面的记录设为完成，可在 `smartTable.edit` 提交 `{resourceId:"tasks", operations:[{type:"record:update", tableId:"work", recordId:"scope", values:{done:true}}]}`。字段、记录、视图的结果校验使用和编辑器相同的规则。

查询使用浏览器的 `smartTable.query`，或 `POST /api/v1/projects/{projectId}/smart-tables/query`。可传 `{resourceId:"tasks", tableId:"work", fieldIds:["task","done"], offset:0, limit:50}`。也可使用专用表格页的 `pageId`，或普通页面的 `pageId` 与 `blockId`。返回当前视图中的计算值、记录数及 `nextOffset`，按需传 `viewId` 和 `query`。HTTP 支持工程的阅读和编辑会话，分页上限为 200 条。

在图表浏览器中，`WenShu.call('ui.collection.setExpanded', {collectionId, expanded: true})` 控制当前视图，`WenShu.call('ui.router.follow', {nodeId})` 跳到另一端。这两项是界面操作，展开状态属于当前图表会话，项目中保存的是 Collection 的成员和 NameRouter 配对关系。

### 查询视觉白板

对 `POST /api/v1/projects/{projectId}/boards/query` 传入 `{"pageId":"review","frameId":"chapter","tags":["待审"],"limit":20}`，或在页面内调用 `WenShu.call('board.query', {pageId:"review",frameId:"chapter",tags:["待审"],limit:20})`。读者和编辑者都可查询有权访问的白板。支持 `elementId`、`elementIds`、`connectedTo`、`direction`、`depth` 和标签统计，完整用法见[视觉白板查询](PROJECT_AI.md#视觉白板查询)与 OpenAPI 的 `BoardQuery`。

## 5. 界面能力与调用入口

所有参数以 `/api/v1/catalog` 中对应命令的 `parameters` 为准，未知参数会被拒绝。内容命令在 HTTP 与两种浏览器同页接口中共用实现。

| 用户操作 | 命令 / 接口 |
| --- | --- |
| 创建、加入项目 | `POST /projects`、`POST /projects/{id}/join` |
| 修改项目名称 | `project.rename` |
| 创建、改属性、移动层级、归档、恢复、复制页面 | `page.create/update/move/archive/restore/duplicate` |
| 添加、编辑、删除、排序、复制内容块 | `block.add/update/remove/move/duplicate` |
| 首页标题、整份排版 | `home.title`、`home.replace` |
| 首页模块增加、修改、移动、移除 | `home.module.add/update/move/remove` |
| 首页内容块编辑 | `home.block.update` |
| 新建、改名、删除、复制图表 | `document.create/update/remove/duplicate` |
| 整图替换、源码、自动排布、方向、模板 | `graph.replace/source.apply/layout/direction/template` |
| 创建、编辑、删除节点 | `node.create/update/remove` |
| 批量拖动、复制、补齐完全图、分组、取消分组 | `nodes.move/duplicate/connectAll/group/ungroup` |
| 新增、编辑、删除、反转连线 | `edge.create/update/remove/reverse` |
| 分组添加、调整、删除 | `group.create/update/remove` |
| 批量编辑 | `project.batch`，按顺序预演和提交 1–64 个命令，不可嵌套 |
| 独立资料增改、复制及移除 | `resource.create/update/duplicate/remove` |
| 按对象、分组、标签和连线查询或局部编辑白板 | `POST /boards/query`、`board.edit` |
| 电子表格及其视图、悬浮组件、工作簿内的区域智能表格 | `spreadsheet.edit` |
| 独立智能表格、数据表、记录、视图和字段 | `smartTable.create/edit`，查询用 `POST /smart-tables/query` |
| 路由与集合 | `graph.router.create`、`graph.collection.create/remove` |
| 函数与渲染示例 | `plot.example.create`、`webgl.example.create` |
| Markdown / 项目 JSON 追加导入 | `import.markdown`、`import.json` |
| 完整 ZIP 导入、导出 | 第 8 节的项目备份接口 |
| 上传、列出、读取媒体 | 第 8 节的 assets 接口 |
| 搜索、反向链接、图形分析、文本导出 | 第 3 节的读取接口 |
| 收藏、最近阅读、导航、编辑/阅读、视图、草稿、撤销 | 当前标签页的 `window.WenShu`，见第 9 节 |

### 服务器工程的 AI 编辑

本机 MCP 使用项目会话和 `/api/v1/catalog`。远程 OAuth 客户端使用单独的 [AI 授权接口](PROJECT_AI.md)，当前编辑范围包含 48 个内容命令。两类客户端应从各自的实时目录获取参数。预演不会写入，正式提交须核对修订号，再用工程或单项读取接口核对结果。

| 目标 | 用法与限制 |
| --- | --- |
| 白板 | 用 `page.create` 提供 `kind:"board"` 新建，或引用已有 `visualBoard` 资料。对 `board.edit` 提供 `pageId` 或 `resourceId`，以及 1–200 个 `operations`。其中 `element:add` 传 `element`，`element:update` 传 `elementId` 和 `patch`，原生会话的 `element:remove` 传 `elementId`。修改连线可保留端点，仅设置 `label`、`stroke`、`lineType`、`waypoints` 或 `curveControls` 等属性。 |
| 跨页移动 | `block.move` 传入来源 `pageId`、`blockId` 和普通目标页 `targetPageId`，可选 `beforeId` 指定目标位置。目标 ID 已被使用或目标页面不可编辑时整次拒绝。 |
| 电子表格 | `spreadsheet.edit` 支持 `sheet.activate`、`sheet.add`，以及 `view`、`floating`、`smartTable` 的 `.upsert` 和 `.remove`。单项格式设为 `null` 可清除。高级工作簿可追加空白表，删除、重命名工作表及增删行列仍用高级编辑器。 |
| 智能表格 | `smartTable.edit` 支持 `table:activate`、`record:style`、`record:pasteLinks`、`workdayCalendar:update`、`formulaDashboards:update`。使用字段和记录 ID 指定目标。 |
| Markdown | `import.markdown` 传入单个 `source`，或 `files:[{name,text}]` 批量导入。单文件可指定 `targetPageId` 追加正文或白板便签。指定目标页后，可同时传 `replaceTitle: true` 使用导入标题替换页面名，默认保留原名。**导入表格页会替换该页引用的表格，其他引用会同步变化。** 原生工程导入需要显式 `includeHome:true` 才会替换首页。导出响应头含 `X-WenShu-Revision`。请保留结构化注释，媒体仅含引用，详见 [Markdown 说明](MARKDOWN.md)。 |

### 排版与内容约束

首页的 `search`、`pages`、`recent`、`tags` 各保留一个；可以移动、调整列宽，不能删除。可添加 `featured`、`graphs`、`content` 模块。内容块类型包括 `markdown`、`heading`、`callout`、`image`、`video`、`diagram`、`pageLink`、`divider`、`code`、`spreadsheet`、`smartTable`、`plot`、`webgl`、`extension`。列宽 `span` 为 12、6、4，小屏幕会按现有响应式规则重排。

页面复制只复制当前一页，分配新的内容块 ID；图表和媒体继续引用原资源，不递归复制子页面。完整独立迁移使用 ZIP 导入。`import.json` 默认追加，只有显式 `includeHome:true` 才替换首页。归档与恢复继续采用原有父子页面规则；原生编辑会话可用 `page.purge` 和 `trash.empty` 永久移除归档页面，不删除媒体原件。

图表连线可设置 `sourcePort` / `targetPort` 为 `top`、`right`、`bottom`、`left` 或 `auto`。显式 pin 在节点移动后保留；`edge.reverse` 同时交换两端 pin。`graph.source.apply` 默认保留匹配节点的手工坐标和 pin。不能可靠转成可拖拽图形的 Mermaid 保留在 text 模式，不静默丢弃语法。

例：

```json
{
  "requestId":"ai_edge_003",
  "expectedRevision":14,
  "action":"edge.create",
  "args":{
    "documentId":"doc_flow",
    "source":"n_input","target":"n_output",
    "sourcePort":"right","targetPort":"left",
    "label":"整理","direction":"forward","style":"solid"
  }
}
```

## 6. 后台真实布局与截图

### 配置浏览器

文档读写、协作和结构布局接口仍只需要 Node.js。真实 DOM 布局与 PNG 需要服务器已安装 Chrome、Edge 或 Chromium。应用自动检查常见安装路径，也支持明确指定可执行文件：

```sh
WENSHU_BROWSER_PATH=/usr/bin/chromium node server/index.js
```

Windows PowerShell：

```powershell
$env:WENSHU_BROWSER_PATH='C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
node server/index.js
```

路径必须指向浏览器可执行文件，不是浏览器目录或带参数的命令。实际路径以本机安装为准。浏览器没有随本 ZIP 分发；安装或离线分发需由部署方处理。已有基础 Dockerfile 仅安装 Node，默认不包含浏览器；需要截图时在自建镜像中安装 Chromium，并设置此路径及必要系统库。

普通部署保留浏览器沙箱。确需运行在不支持 Chromium 沙箱的隔离容器中时，可由部署管理员显式设置 `WENSHU_RENDER_NO_SANDBOX=1`；不要把它当作普通安装的默认步骤。应用不自动为启动失败关闭沙箱。

中文后备字体及许可已随包放在 `public/assets/fonts/`，缺少系统中文字体时也能离线显示。不同操作系统的首选系统字体仍可能造成少量字宽差异。PNG 表示服务器浏览器在给定视口下的实际结果，不代表所有终端都逐像素相同。

### 请求

以下三个 POST 接口使用同一请求体：

- `/render/layout`：返回实际浏览器布局 JSON 和警告。
- `/render/screenshot`：返回布局 JSON、警告与 Base64 PNG。
- `/render/screenshot.png`：直接返回 PNG，响应头附 `X-WenShu-Project-Id`、`X-WenShu-Revision`。

完整路径前缀仍为 `/api/v1/projects/{projectId}`。

```json
{
  "target": {"kind":"page","id":"p_project_intro"},
  "viewport": {"width":1440,"height":1000,"deviceScaleFactor":1},
  "fullPage": true,
  "format": "png",
  "expectedRevision": 15
}
```

目标为 `{"kind":"home"}`、`{"kind":"page","id":"…"}` 或 `{"kind":"document","id":"…"}`。已归档页面需先恢复才能作为阅读目标渲染。视口缺省为 1280×900、DPR 1；`expectedRevision` 可省略，但 自动化调整流程应传入，以确认检查的是指定修订。

服务先冻结授权项目快照，再进入渲染队列。即使队列等待期间有人编辑，该次 PNG、layout 和返回修订仍对应同一份快照。渲染失败不修改项目，调用方也不会因此丢掉已经保存的内容。

### 布局结果

JSON envelope 为 `{projectId, revision, layout, warnings}`；截图 JSON 再增加 `image:{mimeType:"image/png",encoding:"base64",data:"…"}`。

`layout` 的主要字段：

| 字段 | 意义 |
| --- | --- |
| `target`、`projectId`、`revision` | 正在检查的实体和冻结修订 |
| `coordinateSystem` | `document-css-pixels`，文档左上角为原点 |
| `viewport` | 视口宽、高、像素比例 |
| `document` | 实际文档内容的完整宽、高 |
| `content` | 正文容器的矩形 |
| `elements` | 可定位实体列表；带 kind、稳定 ID、所属页/块/图表以及 rect |
| `rect` | `{x,y,width,height}`，CSS 像素；不包含设备像素比例乘法 |
| `overflow` | 横向/纵向溢出、client 与 scroll 尺寸 |
| `assets` | 图片/视频加载状态、尺寸、来源和所属内容块 |
| `fonts` | 字体加载状态 |
| `screenshot` | 实际输出尺寸、clip、是否裁切 |
| `warnings` | 媒体、图表、超时或截断等具体问题 |
| `ready`、`renderedAt` | 布局是否完成及渲染时间 |

将坐标映射到 PNG 时，先减去 `screenshot.clip.x/y`，再乘以 `deviceScaleFactor`。坐标仍以完整文档为基准，可能存在超出截图裁切范围的元素。根据稳定 ID 修改内容，不要根据数组下标或某次截图中的绝对像素位置猜测对象。

图文内容复用既有阅读组件；界面边框和响应式排布由同一套 CSS 产生。截图使用服务器已保存内容的阅读视图，不包含某位成员的本机收藏、折叠状态、编辑焦点或未提交草稿。动态图像与视频会在截图时取当前可显示帧，截图不是 GIF/视频录制。媒体不可播放或加载失败会报告状态。

### 资源与超长页面

渲染使用独立临时浏览器，不访问人员的浏览器会话。页面只能加载应用自身阅读资源、内置媒体和当前授权项目的媒体；外部 URL、其他项目媒体及跳转到不允许地址的资源会被阻止并报告。若要让远程图片进入截图，先将合法图片上传到当前项目，再引用项目媒体地址。

浏览器和媒体的边界可从 `/render/status` 获取：默认同时处理 1 个任务、最多等待 4 个，单任务 30 秒；视口宽 320–1920、高 240–1440、DPR 只取 1 或 2；PNG 最多 1600 万像素、32 MiB，布局 JSON 最多 4 MiB。超长页面会按像素上限截取，并返回 `SCREENSHOT_CLIPPED` 和 `screenshot.clipped:true`。接口不把截断的图片称为完整长图；完整的实体布局仍可用于定位。`fullPage:false` 仅截视口范围。

没有浏览器时返回 `503 RENDER_BROWSER_UNAVAILABLE`，不会返回示意图片冒充截图。诊断页面确认 available 仅说明发现可执行文件，最终启动、字体、媒体和实际页面仍以 capture 响应为准。

## 7. 自动化调整流程

1. 加入项目，读取 catalog 和完整快照，取得 revision、页面 ID、块 ID。
2. 优先使用高层 action；需要同时改多个块时使用原子 operations。
3. 用 `dryRun:true` 校验结构和约束；需要稳定对照时自行提供实体 ID。
4. 使用最新预期修订提交。409 时读取远端修改并重新规划。
5. 对保存后的修订调用 `/render/screenshot`，同时检查 image、elements、overflow 和 warnings。
6. 根据实体 ID 改列宽、顺序、文字或图表坐标，再截同一视口比较。
7. 等待写入确认后导出 ZIP。需要记录恢复点时，自己保存截图、布局和项目修订；截图接口不自动创建项目版本历史。

固定相同 viewport 和 DPR 才适合比较前后排版。一个成功的 HTTP 写入响应说明数据已保存，并不说明文字质量、图表逻辑或视觉效果已经符合预期；仍需根据真实渲染反馈迭代。

## 8. 媒体与完整项目迁移

### 媒体

- `GET /api/v1/projects/{id}/assets` 列出媒体。
- `POST /api/v1/projects/{id}/assets?name=文件名` 上传**原始二进制**，Content-Type 使用文件对应的 MIME（模型为 `model/obj`、`model/fbx`）；不是 multipart，也不是 Base64 JSON。v1 入口也接受 `application/octet-stream`，根据受支持的文件扩展名检查格式，并继续验证实际二进制签名。
- `GET` / `HEAD /api/v1/projects/{id}/assets/{assetId}` 读取或检查文件，支持单个字节范围。已授权的 PDF 请求可使用 `?preview=1` 取得内嵌预览响应，`download=1` 优先并强制下载。

返回的媒体 URL 可用于支持该格式的内容块或智能表格附件。即使入口是 v1，资源 URL 仍可能采用兼容的 `/api/projects/.../assets/...` 路径。上传要求编辑身份，阅读身份可以读取。通用单文件上限为 100 MiB，PPT、PPTX 和现代 Keynote 可达 200 MB，MP4、MOV、MP3 和 FLAC 可达 6 GB。每项目总量上限为 8 GiB。导入 JSON 后仍需上传媒体文件。

文件名可通过 query 的 `name` 提供，也可通过 `X-File-Name` 请求头提供 URL 编码后的名称；同时提供时 query 优先。解码后的名称限制为 1–255 个字符，不能包含路径或控制字符。

### ZIP

| 请求 | 行为 |
| --- | --- |
| `GET /api/v1/projects/{id}/export` | 下载完整 ZIP；需项目会话 |
| `POST /api/v1/projects/{id}/export-ticket` | 获取浏览器可用的一次性下载地址 |
| `POST /api/v1/project-imports` | 以 `application/zip` 上传原始 ZIP，预检；返回 importId、独立 token、摘要 |
| `GET /api/v1/project-imports/{importId}` | 用预检 token 查看状态；完成后可取回结果 |
| `POST /api/v1/project-imports/{importId}/commit` | 用预检 token 提交 name、nickname、accessMode 及所选模式需要的 password／readerPassword |
| `DELETE /api/v1/project-imports/{importId}` | 用预检 token 取消预检 |

导入 token 与项目 token 是不同凭证，均通过 Authorization Bearer 传递。预检票据有效期为 15 分钟。恢复会创建新项目，不覆盖已有项目；提交成功返回新项目和访问会话。重复提交同一已完成票据可取回相同结果，不应再次生成一个项目。

SDK 的 `prepareZIP`、`importStatus`、`commitZIP`、`cancelImport`、`downloadZIP` 封装了上述流程。`commitZIP` 返回新会话，调用 `client.acceptSession(result)` 后才切换该 SDK 实例的当前项目；原客户端不会无声切换。

备份含服务器已确认的首页、页面、回收站、作者、图表和已打包媒体。浏览器未提交的草稿、外部地址所指向的远程文件不因此进入备份。完整格式与兼容边界见 [BACKUP_FORMAT.md](BACKUP_FORMAT.md)。

### XMind 与常用脑图导入（v1.6）

`POST /api/v1/projects/{projectId}/mindmaps/parse?filename=plan.xmind` 使用项目 Bearer 会话，发送原始文件字节。不是 multipart，也不接受 Base64 JSON 包装。XMind ZIP 文件最多 16 MiB，纯文本最多 8 MiB；解包、层级、节点数和转换输出还会受 [格式说明](MINDMAP_FORMATS.md) 中的限制。阅读会话可以解析，但不能将结果写入项目。服务同时处理最多 2 个脑图解析请求，超出返回 `429 MINDMAP_BUSY`，调用方稍后重试。

响应包含 `projectId`、`revision`、`format`、`documents`、`warnings`、`stats`。这个接口只解析，不创建图表、不上传原始文件、也不改变项目修订。调用者应检查转换警告，再通过高层命令或原子操作提交。

| 高层命令 | 参数 | 结果 |
| --- | --- | --- |
| `import.mindmap` | `source`，可选 `format`、`filename` | 解析 XML/JSON/Markdown/缩进文本/HTML 列表，并添加新图表 |
| `import.graphs` | `documents`：解析接口返回的图形文档数组 | 重映射 ID 后添加图表 |
| 两者共有选项 | `targetDocumentId`，可选 `position:{x,y}` | 合并单张脑图到现有图形画布，坐标为加入节点整体的中心；保留原节点与固定 pin |
| 两者共有选项 | `pageTitle` | 创建一页并插入对所有新图表的引用；不能同时指定 `targetDocumentId` |

`format` 可选 `auto`、`xmind-json`、`xmind-xml`、`freemind`、`opml`、`markdown`、`text`、`html`。文件解析负责 XMind ZIP；文本命令不解码压缩包。所有写入仍要求 `expectedRevision`、`requestId`，支持 `dryRun` 和幂等重试。文档、节点、连线、分组重新分配 ID；容量或引用校验失败时整批拒绝。

使用包内 Node 客户端：

```js
import { readFile } from 'node:fs/promises';
import { WenShuClient } from './examples/wenshu-client.mjs';

const client = new WenShuClient(process.env.WENSHU_URL);
await client.joinProject({
  projectId: process.env.WENSHU_PROJECT_ID,
  password: process.env.WENSHU_PASSWORD,
  nickname: '自动化编辑员'
});
const parsed = await client.parseMindmap('plan.xmind', await readFile('./plan.xmind'));
console.log(parsed.stats, parsed.warnings);
const args = { documents: parsed.documents, pageTitle: '项目方案' };
const preview = await client.action('import.graphs', args, { dryRun: true });
console.log(preview.project.pages.length);
// 调用方核对警告与试运行结果后再执行这一行。
const saved = await client.action('import.graphs', args);
console.log(saved.result.pageIds, saved.result.documentIds);
```

工作空间列表来自当前服务器实际数据目录。`client.workspace()` 无需项目令牌，返回 `{workspaceId,projects:[{id,name,updatedAt}]}`；项目正文仍需认证。不要把 `workspaceId` 当作可迁移的项目 ID：换一个数据目录会产生不同工作空间作用域，即使项目文件编号相同。

## 9. 当前浏览器标签页接口

在 Wiki 或图表工作台加载后可调用：

```js
window.WenShu.list();       // 当前界面的操作名、用途、参数
window.WenShu.state();      // 当前项目/视图/同步/草稿状态，不含密码令牌
await window.WenShu.call(action, args, options);
```

63 个项目内容命令及 `operations.apply` 同样可用。内容写入传 `options.expectedRevision`，支持 `options.dryRun:true`。浏览器接口不替代 HTTP 远程服务；它只作用于已经打开、已认证的这个标签页。

```js
const state = window.WenShu.state();
await window.WenShu.call('page.create', {
  title: '讨论记录',
  blocks: [{type:'markdown',content:'## 待办\n\n- [ ] 核对方案',span:12}]
}, {expectedRevision: state.revision});
```

图表页额外提供 `graph.get/analyze/search`、`ui.document.open`、`ui.selection.set`、`ui.node.focus`、`ui.view.set/fit/zoom/pan`、`ui.tool.set`、`ui.inspector.set`、`ui.history.undo/redo`、`ui.source.get/set/discard/apply`、`export.mermaid/json/svg`。例如定位节点：

```js
await window.WenShu.call('ui.selection.set', {nodeIds:['n_input']});
await window.WenShu.call('ui.node.focus', {nodeId:'n_input'});
```

Wiki 提供下列本机操作。`surface` 区分 wiki 与 graph；调用方不要假定两个界面的本机命令完全相同。读取参数目录后再执行，而不是直接访问内部函数或拼接 DOM 选择器。

| Wiki 操作 | 主要参数 |
| --- | --- |
| `ui.navigate` | route：home/page/search/bookmarks/recent/trash；页面路由提供 pageId |
| `ui.mode.set` | mode：read/edit；编辑继续检查权限 |
| `ui.search.set` | query、可选 tag |
| `ui.bookmarks.get/set` | set：pageId、bookmarked 布尔值 |
| `ui.recent.get/clear` | clear：confirm:true |
| `ui.tree.set` / `ui.sidebar.set` | pageId、collapsed / open |
| `ui.block.select` | blockId，可为 null |
| `ui.editor.panel.get/set` | 读取/设置窄屏编辑面板；set 传 expanded 布尔值，state 同步返回 editorPanelExpanded。桌面侧栏始终可见，未进入页面编辑时 get 返回 `{expanded:null}` |
| `ui.history.undo` | 撤销当前标签页最近一次手工删除的内容块；提供 expectedRevision，空记录返回 unchanged |
| `ui.drafts.get/set/apply/discard` | 读取或设置字段草稿；apply/discard 可指定 keys，discard 需 confirm:true |
| `ui.home.edit/get/update/save/cancel` | 修改首页本机草稿；update 传 edit，cancel 需 confirm:true |
| `ui.preview.open/close` | 展开当前页面图表，open 提供 blockId |
| `ui.dialog.open/close` | name 从 list() 的枚举选择，打开现有表单，不自动提交 |
| `ui.project.local` / `ui.project.demo` | confirm:true，安全切换到自己的本机项目或独立示例工程 |
| `ui.workspace.get/refresh` | 当前数据目录的 workspaceId 与项目摘要；refresh 发现目录变化时保留旧作用域草稿并要求重新加载 |

会改变内容或待保存草稿的命令在目录中标记 `requiresRevision:true`，调用时传 `options.expectedRevision`。例如编辑首页可以先 `ui.home.edit`，再 `ui.home.update`，检查 `ui.home.get`，最后 `ui.home.save`。直接修改已保存首页也可使用共享的 `home.*` 内容命令；存在本机首页草稿时会拒绝，以免覆盖。

本机收藏、最近阅读、导航和视图仍属于当前浏览器；HTTP 不会遥控其他人的收藏或撤销栈。源码草稿、文字冲突、首页草稿、未完成上传、未确认提交、节点内输入或拖动等状态会阻止可能覆盖它们的内容命令，并给出明确错误。先处理当前状态，再重试。

图表工作台的撤销/重做只覆盖当前浏览器记录的图表与项目名称操作。通过图表页接口修改页面、内容块或首页时，会按已有整项目导入规则清空图表撤销历史；这类内容不生成无法执行的图表撤销项。`ui.history.undo/redo` 同样等待实际保存结果，空历史返回 `unchanged`。

Wiki 的 `ui.history.undo` 沿用界面已有的“撤销最近一次内容块删除”，不提供整页版本回退或完整操作历史。通过内容命令移除的块需要由调用方保存原内容，必要时使用 `block.add` 恢复。

浏览器写入等待实际保存确认，返回 `status:"saved"`，并以 `savedTo:"server"` / `"browser"` 区分位置。超过确认等待时间会返回 `pending`，操作仍可能排队；不要把它当失败后换 ID 重复提交。只有本机数据持久化失败时，也不会声称保存成功。v1.7 本地写入也递增 revision，并用 IndexedDB 事务版本保护不同标签页；远程多人协作仍使用服务器工程。

## 10. 错误与兼容性

HTTP 错误包含 `error`、`message`、`code`；部分冲突附当前 `revision`。调用方按 code 决定下一步，不应只匹配中文 message。

| 情况 | 处理 |
| --- | --- |
| 400 参数、引用、类型或布局不合法 | 查 catalog/schema，修正请求 |
| 401 会话缺失、失效 | 重新加入，重新读取后核对之前结果 |
| 403 只读或跨项目会话 | 使用目标项目的正确访问身份 |
| 404 实体不存在 / 渲染目标已归档 | 重新读取目录和回收站状态 |
| 409 `STALE_REVISION` | 读取新快照、比较远端修改，再规划 |
| 409 `IDEMPOTENCY_CONFLICT` | 请求 ID 已用于其他内容；核对调用方逻辑 |
| 413 容量或请求过大 | 减小内容、拆分安全批次或按既有限制处理 |
| 429 限流 / `RENDER_BUSY` | 限制并发，稍后重试读取或原样重试写入 |
| 503 存储 / 浏览器不可用 | 根据 message 修复部署问题；不假定已保存 |
| 504 `RENDER_TIMEOUT` | 减小页面或视口，检查媒体，再重试渲染 |

原 `/api/projects`、`/api/project-imports`、`/ws` 继续兼容。HTTP 新写入要求精确修订；原 WebSocket 对可安全合并的细粒度更新保留旧规则。两者共用内容验证、保存顺序和作者计算。项目 JSON、`%% linkweave` 布局注释、浏览器存储键保持原格式，以继续读取 v1.4 及更早数据。

本机示例中已知旧默认项目名“理线 · 项目知识库”等精确默认值会迁移到“我的工作空间”；用户自定义项目名、正文与页面标题不做关键词替换。更名不是修改全部包含“理线”字样的用户内容。

### v1.6 浏览器作用域与示例接口

Wiki 与图表工作台均提供 `ui.workspace.get` / `ui.workspace.refresh`、`ui.project.demo({confirm:true})` 和 `ui.project.local({confirm:true})`。前两项读取或刷新当前服务元数据；后两项切换独立示例和自己的本机空间，未完成输入、同步或草稿会阻止切换。`state()` 包含 `workspaceId` 与 `localKind`，不含真实服务器路径或凭证。

所有内容命令（包括 `import.mindmap` / `import.graphs`）在两个界面的 `window.WenShu.call()` 中均可调用。文件解析使用 HTTP 接口；浏览器剪贴板入口只处理用户触发的复制、粘贴事件，不绕过浏览器读取系统剪贴板的权限。服务器布局/截图继续反映已保存的阅读快照；编辑栏尚未提交的实时预览不属于服务器内容。


## 12. v1.7 工程、表格和公式接口

新增操作沿用现有认证、版本检查、真实 ACK、只读权限和作者署名。`/api/v1/catalog` 的 `browserProjectActions` 列出新增同页操作；该字段中的动作通过 `window.WenShu.call()` 使用，不能提交给 HTTP `/actions`。

### 浏览器工程管理

| 操作 | 参数与结果 |
| --- | --- |
| `ui.projects.list` | 列出当前工作空间的 `local` 与 `server` 元数据，不含密码或令牌 |
| `ui.projects.create` | `storage:local/server, name, nickname`；服务器可传 `accessMode`，按模式填写 `password`／`readerPassword` |
| `ui.projects.open` | `projectId`，打开指定命名本地工程 |
| `ui.projects.join` | `projectId, nickname, role` 及该身份需要的 `password`，加入服务器工程 |
| `ui.projects.demo` | 可选 `restore:true` 显式重建已删除示例 |
| `ui.projects.delete` | `confirmName` 必须匹配当前工程，options 需 `expectedRevision` |
| `ui.projects.migrate` | `target:local/server, confirmName`，可选 `name`；转服务器需昵称、访问模式及对应密码；options 需 `expectedRevision` |
| `ui.projects.export` | 返回 `{blob,name,mime,bytes}`，Blob 为完整 ZIP，不输出凭证 |
| `ui.projects.import` | `storage, file:Blob/File`；服务器还需昵称、访问模式及对应密码，本地可选新名称 |
| `ui.navigation.section.set` | `section:pages/graphs, collapsed:boolean` |
| `plot.evaluate` | `pageId, blockId, parameters?`，返回曲线和 `persisted:false` |

`ui.project.local({confirm:true})` 兼容入口现在打开第一个非示例本地工程；没有时创建命名本地工程，不再依赖固定的 local ID。`ui.project.demo` 仅打开既有示例，不会隐式撤销删除标记。状态包含 `localProjectId`、`folderStatus` 和 `projectOperationBusy`。文件夹授权需要用户手势，脚本不能静默指定任意电脑目录。

### 服务器删除与迁移

`DELETE /api/v1/projects/{projectId}` 使用编辑令牌与 JSON：

```json
{"requestId":"delete_001","expectedRevision":7,"confirmName":"工程名称"}
```

可选 `expectedAssetIds` 数组将删除限定到已备份的媒体集合，防止备份后有人上传媒体被漏移。删除会撤销该项目会话并通知在线成员；原文件进入当前数据目录 `trash/`。请求重试使用完全相同的 requestId 和内容。服务器目录始终由部署的 `DATA_DIR` 控制，API 不接受任意文件系统路径。

完整迁移组合现有受权导出、完整 ZIP 导入与条件删除。浏览器本地工程属于访问者环境，需要浏览器桥或显式上传 ZIP，服务器 API 不会读取使用者电脑的浏览器数据库。

### 表格内容与文件接口

持久化内容块为 `type:"spreadsheet"`，完整模型在 `block.workbook`。可通过 `block.add` / `block.update`、原子操作或新增 `spreadsheet.edit` 写入。后者支持填写、清除、格式、合并/取消合并、插入/删除行列、新增/重命名/删除工作表和行高列宽；参数以运行时操作目录为准。更新保留旧 workbook 预期值，避免并发编辑静默覆盖。

| HTTP POST 接口 | 请求 | 结果 |
| --- | --- | --- |
| `/spreadsheets/parse?filename=plan.xlsx` | Bearer 认证 + 原始文件字节，最多 10 MiB | `{workbook,warnings}`；不写工程 |
| `/spreadsheets/export` | `{pageId,blockId,format:"xlsx"}`，也可传 workbook；CSV 可选 sheetId | XLSX/CSV 二进制；响应头给出兼容警告数量 |
| `/spreadsheets/evaluate` | `{pageId,blockId,cells:["A1","B2"]}`，可选 sheetId 或直接 workbook | 单元格值、错误、显示文本，`persisted:false`；最多 500 格 |

以上相对路径均位于 `/api/v1/projects/{projectId}` 下，读者允许解析/导出/临时计算，但不能保存块内容。格式支持及限制见 [V1.7_GUIDE.md](V1.7_GUIDE.md)。

### 公式绘图

持久化内容块为 `type:"plot"`，结构在 `block.plot`。表达式、参数、坐标范围、采样数等完整 schema 已加入 OpenAPI/JSON Schema，可通过原有块更新接口保存。

`POST /api/v1/projects/{projectId}/plots/evaluate` 接受 `{pageId,blockId,parameters:{a:2}}`，或直接传入 `plot`。返回有界曲线点、断点、错误和 `persisted:false`。阅读者可调用；调参不会改变工程修订。公式不支持任意代码执行或文件/网络访问。

后台真实布局和 PNG 截图使用同一阅读组件，包含表格计算结果与 SVG 曲线。改变默认配置后使用新的 expectedRevision 重拍；临时读者调试只存在于自己的浏览器，后台不会捕获另一位读者的临时参数。


## 13. v1.14 图片图标与原生表格数据

`page.create`／`page.update` 和低层页面操作的 `icon` 仍为字符串：可用最多 16 个 UTF-16 code units 的短文字或 emoji，也可用规范化的静态 PNG data URL。图片最长边 128px，PNG 字节最多 32 KiB；服务端验证 PNG 结构、尺寸、CRC 和容量。接口不会替调用方压缩原图，浏览器“图标”控件的粘贴流程负责自动缩小。`/api/v1/schema.json` 中的 `Page`／`PagePatch` 已公布两种字符串形式；SVG、远程 URL 和原始大图不能作为图片图标直接提交。

高级表格保留 `workbook.native`，包含引擎标识、格式版本和 Univer 原始快照，继续随 `resource.update`、项目 JSON／ZIP 和导入恢复保存。不要删除 native 数据后提交简化单元格，否则会丢失高级格式；低层同步校验会拒绝原生快照与阅读投影不一致的数据。支持的简单单元格编辑会同步更新原生快照；需要修改原生结构和完整格式时，使用高级编辑器及独立的 `window.WenShuSpreadsheets` 接口。当前编辑器接口、真实保存确认和工作簿数据边界见 [SPREADSHEETS.md](SPREADSHEETS.md)。


### 当前高级表格编辑器接口

打开电子表格后，浏览器中的 `window.WenShuSpreadsheets` 提供独立的工作簿接口，不会覆盖现有 `window.WenShu` 自动化入口。下例读取当前表、写入一个矩形区域并经过原页面的保存事务提交：

```js
const sheets = window.WenShuSpreadsheets;
const workbook = await sheets.getWorkbook();
const sheetId = workbook.activeSheet;
await sheets.writeRange(sheetId, 'A1:B2', [['项目', '数量'], ['样例', 12]]);
await sheets.save();
```

`getWorkbook()` 会先结束当前单元格输入并等待计算，返回完整的规范数据和原生快照；`writeRange()` 只修改当前草稿，必须另行 `save()`。保存继续检查当前工程、权限、修订与服务器确认。接口的实例选择、只读限制及返回值见 [SPREADSHEETS.md](SPREADSHEETS.md)。

完整工作簿备份为 `{format: "wenshu-workbook", version: 1, workbook: {...}}`，文件后缀 `.wenshu-sheet.json`。浏览器的工作簿导出接口支持 `format: "json"`，原 HTTP `/spreadsheets/export` 仍仅接受 XLSX／CSV；如需通过 HTTP 保留全部表格数据，可读取资源数据或下载完整项目 ZIP。`/spreadsheets/parse` 可通过 `filename=backup.wenshu-sheet.json` 解析这类完整备份，仍不会自动写入工程。

## 14. v1.15 表格视图、智能表格与永久删除

表格继续使用 `type: "spreadsheet"` 的内容块与资料。`block.viewId` 可选择工作簿的一个命名视图；省略或设为 `""` 时显示完整工作簿。通过既有 `block.update` / `home.block.update` 设置 `viewId`，通过 `resource.update` 保存共享资料工作簿；这些操作继续使用项目修订及字段预期值来避免覆盖并发修改。

工作簿新增 `extensions: {version:1, views:[], smartTables:[], floating:[]}`。视图只保存来源区域与数据选项，悬浮实例保存所属工作表、视图 ID、可选外部资料 ID 和位置尺寸。完整结构、容量限制、客户端 Facade 与示例见 [SPREADSHEET_VIEWS.md](SPREADSHEET_VIEWS.md) 和 [SMART_TABLES.md](SMART_TABLES.md)。`examples/views-demo.wenshu-sheet.json` 是可直接导入的完整数据示例。不要只更改规范单元格而留下不一致的 `native.snapshot`；写值应使用现有表格编辑接口或 Facade。

公开动作增加：

| 动作 | args | 结果 |
| --- | --- | --- |
| `page.purge` | `{ "pageId": "archived_page" }` | `{ "pageIds": [...], "pageCount": N }` |
| `trash.empty` | `{}` | `{ "pageIds": [...], "pageCount": N }` |

它们要求编辑身份，并使用动作请求的 `expectedRevision`。仅已归档页面可永久删除；删除父页面包含它的已归档后代，发现仍在使用的后代时整次操作拒绝。共享资料、图表文档和媒体原件保留，避免破坏其他页面引用。调用前可使用既有 dry-run 核对受影响范围，实际删除后不能通过页面回收站恢复，应依靠此前工程备份。

对应原生操作为 `page:purge`（`pageId`、`expectedRevision`）和 `trash:empty`（`expectedRevision`），要求所带修订与正在处理的项目修订相同。自动生成的 OpenAPI、动作目录及原生操作 Schema 已同步到 `docs/api/`。
