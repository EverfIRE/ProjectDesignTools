# 远程 AI 项目连接

复制已发布的共享项目链接，在支持预登记 OAuth 客户端的 AI 工具中使用本站的 MCP 地址，或使用独立 JSON HTTP 接口。授权页显示客户端、回调域、项目及许可范围。私有项目使用对应项目密码，WPS 项目使用当前已登录的成员身份。分享链接只用于选定工程，浏览器会话、WPS 凭据和项目密码留在络简。

## 版本和项目内容接口

1.28.4 起，先进入目标工程再读取状态。只读授权可以查询。内容写入仍要经过工程规则和当前用户的页面权限校验。安装、强制更新、回退、切换管理工具、成员授权和永久删除均保留在人工管理界面，AI 无这些维护工具或凭据。

| 用途 | 远程 MCP 和 `/api/ai/v1` | 已授权的工程 HTTP 会话 | 浏览器 `window.WenShu.call` |
| --- | --- | --- | --- |
| 读取版本和维护状态 | `version_status`，参数 `{}` | `GET /api/v1/projects/{id}/version-status` | `version.status` |
| 查询归档目录 | `list_archives` | `GET /api/v1/projects/{id}/archives?query=设计&offset=0&limit=30` | `archive.list` |
| 查询可见页面标签 | `list_tags` | `GET /api/v1/projects/{id}/tags?query=设计&offset=0&limit=30` | `tag.list` |
| 查找未标记页面 | `search_pages`，传入 `{"query":"","untagged":true}` | `GET /api/v1/projects/{id}/search?untagged=true` | `page.search` 或 `ui.search.set` |
| 按对象、分组、标签或关系读取白板 | `query_board` | `POST /api/v1/projects/{id}/boards/query` | `board.query` |
| 首页、页面、归档与表格编辑 | `preview_changes` 后用 `apply_changes` 提交 | `POST /api/v1/projects/{id}/actions`，先用 `dryRun:true` | 按 `window.WenShu.list()` 返回的动作和修订号要求调用 |

远程 OAuth 令牌按授权目标用于 MCP 或 `/api/ai/v1`。工程 HTTP 路由使用相应工程的 Bearer 会话。完整参数可查[OpenAPI](api/openapi.json)与在线 `GET /api/v1/openapi.json`。远程 AI 用 `action_catalog` 查询允许的写操作。

### 写入流程图

新流程图建议使用 `document.create`，传入 Mermaid `source` 或原生 `graph`。也可以在 `project.batch` 中一次创建画布、节点和连线。1.28.21 起，服务端在 AI 写入和预演时按流程方向及依赖分层，为分组留出间距，检查过远或折返的转折点。连线仍保留文字、样式、方向和颜色。简单连接由画布随节点位置计算路线，图表较大或没有短路径时可能仍有交叉。

需要保留精确排版，可在 `document.create` 或 `graph.replace` 设置 `preserveLayout:true`。带布局信息的 Mermaid 和原样导入的快照保留布局。修改已有图表时，位置和路线的检查限于当前操作涉及的内容。读取图表时可通过 `avoidObstacles` 确认某条线是否启用自动避让。只读权限与项目规则沿用原有校验。

### 视觉白板查询

使用 `project_context` 查找白板页及其资料 ID。远程 MCP 工具名为 `query_board`，只读授权即可使用。远程 JSON 示例会从一张便签沿箭头向外读取两层关系。

```json
{
  "method": "query_board",
  "arguments": {
    "pageId": "review",
    "connectedTo": "scene",
    "direction": "out",
    "depth": 2,
    "format": "summary",
    "limit": 20
  }
}
```

工程 HTTP 和浏览器接口直接传 `arguments` 中的对象。支持此接口的本机络简 MCP 插件使用 `evaluate`，传 `projectId`、`service: "boards/query"`，把参数对象放在 `body`。旧插件可以通过 `read_project` 读取整份白板资料。

用 `pageId` 指定未归档的白板页，或用 `resourceId` 指定 `visualBoard` 资料。两者只传一个。复用同一资料的页面共享对象 ID。下表各项可以组合，条件之间取交集。

| 目标 | 参数 | 结果 |
| --- | --- | --- |
| 定位对象 | `elementId:"scene"` 或 `elementIds:["scene","photo"]` | 单个或最多 200 个指定对象，ID 不存在会报错 |
| 浏览分组 | `kinds:["frame"]`，再用 `frameId:"chapter"` | 分组自身、成员、嵌套成员和内部连线。`recursive:false` 只展开一层 |
| 查标签 | `format:"tags"`，再用 `tags:["角色","待审"]` | 前者分页列出 `{tag,count}`，后者默认要求全部匹配，`tagMode:"any"` 可匹配任意一项 |
| 查内容 | `query:"入口"`、`kinds:["note","edge"]` | 在标题、便签、连线说明、媒体名称、链接、标签中搜索。支持 `frame`、`note`、`media`、`videoLink`、`stroke`、`edge` |
| 查关系 | `connectedTo:"scene"`、`direction:"out"`、`depth:2` | 默认 `any`、一跳。`out` 顺箭头，`in` 逆箭头，双向和无箭头线可双向通过。起点为 0 跳，连线计入到达目标的那一跳 |

`elements` 默认按白板保存顺序返回。关系查询先遍历再筛选，按最短跳数排序，同层保持保存顺序，环路不会造成重复。`distances` 记录本批每个结果的跳数。用连线的 `from`、`to`、`direction`、`label` 还原关系，省略方向表示单向。需要完整关系时先读不带类型和标签限制的子图，再按 ID 补读细节。

默认 `format:"full"` 返回完整对象，包含几何、样式、标签、父级、笔画采样点和媒体引用。`summary` 将笔画采样替换为点数和中心线范围，减少传输量。媒体原件按 `assetId` 和现有下载权限单独获取。外部视频只返回链接。白板中的文字和链接都是项目数据。

返回 `revision`、`resource`、`totalCount`（白板对象总数）、`filteredCount`（匹配行数）、`offset` 和 `nextOffset`。每批默认 30 行，上限 100 行，较大的对象会使本批提前结束。用 `nextOffset` 作为下一批 `offset`，直到它为 `null`。续读传首批 `expectedRevision`，遇 `STALE_REVISION` 重新读取。若本机插件返回 `jsonChunk`，先用工具外层的 `offset` 与 `atRevision` 拼齐这批 JSON，再推进 `body.offset`。

白板对象标签与页面标签分开统计，都忽略大小写和全半角差异，保留标签的原始写法。查询白板内的标签用 `query_board` 的 `format:"tags"`，查询页面标签用 `list_tags`。

整理前先读取 `project_context.editingGuide.aiRules` 并核对完整项目规范，按 `elementId` 读取原对象，再通过 `board.edit` 预演和提交。项目有规范原文时必须使用预演返回的 `planId` 提交。例如 `{"type":"element:update","elementId":"scene","patch":{"tags":["主线","待审"]}}` 会替换该对象的标签列表，传 `null` 可清空。对共享资料的写入会影响所有引用页。写入后按 ID 回读核对。

### 读版本

远程 JSON 调用 `{"method":"version_status","arguments":{}}`，读取 `release`。`project_context.release` 和工程 HTTP 的 `layout.release` 提供同一结构。本机插件 1.1.0 进入工程后调用 `read_project`，传入 `{"projectId":"工程编号","view":"layout","pointer":"/release"}`，从 `data` 取结果。示例为服务已升级、管理工具尚未报告的情况。

```json
{
  "serviceVersion": "1.28.4",
  "installedVersion": "1.28.4",
  "state": "unverified",
  "previousVersion": null,
  "interrupted": null,
  "controllers": [],
  "readOnly": true
}
```

- `serviceVersion` 来自运行中的服务，`installedVersion` 来自安装目录。`controllers` 只含 30 秒内通过本机监控认证的记录，每项含 `kind`（`local` 或 `remote`）、`version`、`at`（毫秒时间戳）和 `operation`（`update`、`rollback`、`reload` 或 `null`）。`previousVersion` 指更新记录中的原版本，实际能否回退还要检查兼容性和使用情况。`interrupted` 为 `null` 时没有核实更新记录。
- `aligned` 表示已观察到的版本一致，`controller_mismatch` 表示管理工具与服务不一致，`service_mismatch` 表示服务与安装文件不一致。`updating`、`rolling_back`、`reloading` 分别表示安装、回退和管理工具切换中，`interrupted` 表示上次操作未完成。
- `unverified` 表示近期没有管理报告，可请管理员在「版本更新」刷新状态。`unknown` 表示无法读取安装版本。服务停机期间查询可能暂时不可用，恢复后重新读取。接口只提供本机安装与运行信息，不查询外部发行源。
- 浏览器返回对象额外包含 `clientVersion`。文件夹工程只返回本地客户端版本和 `state:"local"`，没有服务和管理版本。

### 归档与编辑

`list_archives` 支持可选 `query`（标题包含的文字，最长 160 字符）、`offset`（从 0 开始）和 `limit`（1 到 100，默认 30）。返回 `items`、`total` 和 `nextOffset`，末页为 `null`。按归档时间倒序，每条仅有 `id`、`title`、`parentId`、`kind`、`at`、压缩后字节数 `bytes` 和原始字节数 `size`。权限范围以外的页面不会列出。

例如用 `preview_changes` 预演归档，参数为 `{"expectedRevision":12,"action":"page.store","args":{"pageId":"design"}}`。核对 `result.pageId`、`result.parentId`、`result.archived` 和将上移的 `result.promotedPageIds` 后，再向 `apply_changes` 提交返回的 `planId` 和新的 `requestId`。大批量回执如含 `omitted`，请重新读取项目树核对完整结果。取消归档使用 `page.unstore`，成功后再取正文。写入时以实际修订号替换示例数值。

首页用 `read_home` 读取，再用 `home.title`、`home.module.add`、`home.module.update`、`home.module.move`、`home.module.remove` 和 `home.block.update` 编辑。更新现有模块时保留用户自定义内容和布局。

### 任务流程图

在 `smartTable.edit` 中用 `field:add` 创建同表手动依赖字段 `{"type":"recordLink","id":"deps","title":"前置任务","recordLinkSettings":{"tableId":"tasks","multiple":true}}`，已有字段可直接使用。通过 `record:update` 修改前置记录 ID，表格和流程图共用这些值。以下示例假设表、记录、依赖列和流程图视图已存在，给 `finish` 设置前置任务并调整位置。先用 `read_resource` 读出现有视图，保留其他配置和节点。对只有部分页面权限的连接，按获准范围选择操作对象。

```json
{
  "resourceId": "plan",
  "operations": [
    {"type":"record:update","tableId":"tasks","recordId":"finish","values":{"deps":["draft"]}},
    {"type":"view:update","tableId":"tasks","viewId":"flow","patch":{"options":{
      "flowFieldId":"deps","flowDirection":"predecessors",
      "flowPositions":[{"recordId":"finish","x":600,"y":100}],
      "flowEmbeds":[{"recordId":"draft","resourceId":"preview_asset"}]
    }}}
  ]
}
```

`flowEmbeds` 只能引用当前工程可用的组件。渲染资料使用 `resourceId`，页面或首页上的图片、视频、模型标注和渲染预览使用 `pageId` 或 `homeModuleId` 加 `blockId`。远程 AI 的依赖字段限定在本表手动关联，跨表、外部数据源和自动任务保留原有管理边界。

## WPS 与归档权限

远程 MCP 和本机 MCP 均按 WPS 账号的实际授权操作，个人设置优先，同一账号有多组时按现有规则取最高权限。仅获单页授权时，读取和预演只显示可见内容。可编辑用户能修改授权页正文，归档、调整层级和编辑全工程首页需要相应的管理权限。明确选择只读授权时不会自动获得写权限。权限变更后需要重新授权。

远程 MCP 用 `project_context` 的 `archives` 查看归档目录。本机 MCP 用 `read_project` 的 `layout` 查看带 `vault` 标记的页面。`page.store` 和 `page.unstore` 各自单独预演、提交，参数均为 `{"pageId":"页面编号"}`。归档只作用于当前页面，直接子页面上移一级。取消归档提交成功后重新读取正文。归档不影响共享资料原件。本机旧命令 `page.archive` 和 `page.restore` 仍表示移入回收站和恢复整棵子树。

## 写入 Markdown 资料

在 1.28.19 的远程接口中，预演 `import.markdown` 并核对回执后提交。每次提供一份普通 Markdown，含项目快照的文件仍在界面导入。下例在指定页面末尾加入引用，省略 `targetPageId` 时只存入项目资料。指定 `afterId` 可以放在对应内容块之后。

```json
{"action":"import.markdown","args":{"asResource":true,"filename":"交付.md","source":"# 交付清单\n\n核对模型和贴图。","targetPageId":"entry"}}
```

普通文档和带图说明页的 ID 在 `pageIds` 中，图表的 ID 在 `documentIds` 中。单张图表文件直接生成图表，`pageIds` 可为空。`createdPageIds` 和 `createdDocumentIds` 标明新增项，`blockIds` 标明插入的引用块。同一份文件重复导入会保留现有编辑。遇到同名冲突，请与用户核对后再决定是否使用 `confirmSameName:true` 另建。用 `search_pages` 搜索原文件名，或从 `read_page` 查看 `page.markdownFile.name`，修改正文沿用普通页面接口。

## 写入时导入本地说明文件

络简 MCP 1.2.4 起在本地预演新建页面、添加 Markdown 块和修改正文时，识别 `Plugins/GameMaterials/说明.md`、`[材料数据](Plugins/GameMaterials/Data.json)` 等引用。文件来自 Keeper 会话钩子确认的开发目录或客户端启动时指定的 `LUOJIAN_CONTEXT_ROOT`。仅配置交换目录时只接受该目录顶层的文件。远程接口和服务器无法直接读取客户端磁盘。

1. 用 `preview_changes` 检查 `localReferences`。预演会向目标工程服务发送拟写入的文本内容，先确认可以共享。Markdown 作为说明页，JSON、CSV、XML 等以原文显示。已有相同来源页可复用，目录层级受限时尝试同级。正文使用原生页面链接。
2. 核对后用同一请求调用 `apply_changes`。支持的图片、PDF、Office 等附件在此时上传，正文和说明页同时写入。若正文最终被拒绝，先检查项目资料中是否已有上传的文件。预演后原文件变化需要重新预演。
3. Keeper 1.6.2 起处理开发历程和知识页时，只转换 `evidence` 中逐项列出的文本说明。表格保留原始依据，附件由络简 MCP 预演后上传。旧页面不会批量重写。

不会展开通配符、追踪链接文件或递归导入文档里的引用。源码、疑似凭据、格式不可用、超过上限、原件被修改或目录规则不允许时保留相对路径。单次上限 24 个候选文件、32 MiB，文本合计 512 KiB、每份 256 KiB 和 9 万字符。

## 项目 AI 写入规则

点击左上角的项目名称，进入「工作空间 → 当前工程操作 → AI 写入规则」。本地工程的编辑者、普通服务器工程的编辑者，以及有全工程管理权限的 WPS 项目管理者可维护规则。每个项目各自保存，已有工程默认不启用。

### 项目规范的优先级

「项目规范」用于约定整份内容怎么写。例如「按任务归入对应模块。摘要只写当前结论。正文先列验证依据，再给判断。未验证的内容标明待核实。」项目规范与已配置的具体条件共同生效，优先于通用写法、旧页面、插件模板和排版建议。要求冲突时先停下并指出冲突，不能自行删改规则。

1. 起草前完整读取当前修订的 `editingGuide.aiRules`。本机 MCP 1.2.5 可用 `read_project` 的 `view: "rules"` 单独读取。远程 MCP 和 OAuth 用 `project_context`。Keeper 1.6.3 的在线 `development_context` 也提供可见规范。受限页面授权不会返回隐藏的规则原文。
2. 填写并保存规范原文后，内容命令须先预演。AI 逐条对照原稿与 `editingGuide.review`，检查实际位置、命名、摘要、章节顺序、论据、引用和排版。摘要最多列出 10 个对象，每个页面最多 12 个章节，`omitted` 表示未列出的对象数。改稿后需重新预演。
3. 远程 MCP 和 OAuth 用 `preview_changes` 返回的 `planId` 提交。本机 MCP 使用同一请求调用 `apply_changes`。HTTP 的 `/actions`、`/operations` 与浏览器内容命令先传 `dryRun:true`，再在相同会话、相同修订使用同样的内容提交。预演有效期最多 5 分钟。遇到 `AI_PREVIEW_REQUIRED`、修订冲突或计划过期，重新读取并预演。已成功的写入仍可通过原请求核对回执。
4. 程序检查可执行条件和预演是否匹配。文风、语义和证据是否充分由写入的 AI 对照原文复核。预演成功并不证明所有自然语言要求都已满足。人工编辑保存流程和既有权限保持不变。

「项目规范」可以放大编辑。切换到「页面目录」「分类与命名」「检查设置」时，草稿保留在当前窗口。分类要求可按类型筛选，保存包含所有类型。「检查结果」按已保存的规则执行，修改后先保存再重新检查。

1. 可以从空白开始，也可以点击「导入规则」选择 [AI_RULES.json 示例](../examples/AI_RULES.json)。按项目需要修改后点击「保存规则」。导入只填入当前表单。可用「导出规则」在另一个项目中复用。
2. 在「检查结果」中点「立即检查」。页面问题可直接跳到原页面。结果含路径、对象 ID 与问题原因，支持导出 JSON。检查只读，不会替你更名、移动、补写摘要、删除文件，也不会修改项目修订号。修正后再次检查。
3. 设置为每 15 分钟、每小时、每天或每周。服务器工程在后台检查，没有成员在线也会运行。本地工程仅在打开页面时检查，浏览器暂停或关闭后在下次打开时补查到期任务。调度默认每 30 秒查看一次。最近报告保留总数和前 300 条，立即检查可得到完整清单。选择「仅手动」仍会执行写入校验。「停用规则」同时移除写入限制和检查计划。

### 如何填写

- 「允许的顶层页面」每行一个页面标题，留空时不限。「必备目录」每行一条路径，用斜杠分隔实际页面层级。例如 `开发/任务` 表示顶层「开发」下的「任务」，标题直接写成「开发/任务」的单页无法代替。缺少目录会进入报告，自动化不能移走或删除已经存在的必备路径。
- 「分类与命名」可以指定正文页、表格页、图表页、白板页、独立资料或附件的目录及名称前缀。路径包含子目录。页面按父级路径判断，资料和附件按引用它们的页面判断，多处引用满足其一即可。设置目录后，未归档的原件也会列出。附件使用原文件名，修改图注或说明无法代替原件改名。上传时先检查前缀，引用时再检查目录。
- 含关系图的页面会检查关系图规则。页面同时含正文等其他内容块时也检查正文页规则。改动专用表格、白板或关系图原件时，引用它的页面也会接受检查。
- 同类型多条规则满足任一条即可，通用要求和具体类型的要求须同时满足。示例中智能表格页放在「开发 → 任务」下，PDF 可以是「设计 → 方案」下的「方案-」文件，或「交付 → 验收」下的「验收-」文件。
- 顶层计作第一层。最多层级留空表示不限。目录入口免于内容页的前缀和归档要求。仅用于导航的目录页免填摘要，写入正文时须遵守项目的摘要与章节要求。检查排除已归档页面，已上传但没有有效引用的原件仍可参加文件检查。
- 「项目规范」是写作标准。程序只执行结构化规则，不执行说明中的指令或脚本，也不把它当作授权。规则对能读取相应项目的客户端可见，请勿填写凭据。

### 标签与正文限制

首次创建规则默认允许新增标签，不额外限制数量。已有规则按保存值生效。如需取消旧限制，清空标签上限并将来源改为「允许新增」，再保存规则。

| 位置 | 保存到 `writeLimits` 的字段 | 对自动写入的要求 |
| --- | --- | --- |
| 正文与标签 → 每页最多 | `maxTags` | 1 至 12。留空或 0 沿用系统上限 12。 |
| 正文与标签 → 标签来源 | `tagMode`、`allowedTags` | `open` 允许新增。`existing` 只复用本批开始前可见的活动页面标签。`list` 仅允许清单里的标签，可点常用标签加入清单。标签可留空。 |
| 正文与标签 → 必备章节 | `requiredHeadings` | 每行一个章节名称，最多 120 个字符。使用标题块或独立的 Markdown 标题。普通段落、引用和代码示例里的标题不算。只作导航的规则目录页、纯图表页、专用表格页和白板页免检此项。 |
| 正文与标签 → 禁用词 | `blockedTerms` | 每行一个词或短语，最多 80 个字符。按字面检查页面标题、摘要、标签、块文本、图注和替代文字。不会解析正则、判断语义或检查附件内部和表格单元格。 |
| 页面目录 → 缺少必备目录时拦截 | `requirePaths` | 打开时，整批提交完毕后必须具备全部配置的目录。可用 `project.batch` 同时补齐。关闭时仍保护已有必备路径。 |

每个清单最多 64 条，标签最长 32 个字符。匹配时统一全半角和大小写，新增或重写标签时会拒绝空白和同页重复项。历史标签超限时，仅改正文可以保留原标签，检查报告仍会提示。仅复用已有标签是一项写入时检查，无法根据事后快照推断某个标签首次出现的时间。

远程 MCP 和 OAuth 可用 `list_tags` 按名称查询。参数 `query` 最长 160 个字符，`offset` 从 0 开始，`limit` 为 1 至 100，默认 30。结果中 `items` 提供名称 `name` 和使用页数 `count`，`total` 为匹配标签数，`untagged` 为未标记页数，`nextOffset` 为下一页偏移。按精确标签筛选用 `search_pages` 的 `tag`，`untagged:true` 优先。既有本机 MCP 可从 `editingGuide.current.suggestedTags` 读取最多 12 个建议词，完整指定清单见 `editingGuide.aiRules.writeLimits.allowedTags`。

项目后台插件的内容动作也会在提交前检查。整批不符合要求时保留原项目，任务显示失败。自动检查报告只覆盖可执行条件。

### 相似内容检查

相似内容检查跨目录进行，只比较当前工程。同级页面的严格重名限制仍由「同级标题不重复」单独控制。如果同名的不同版本需要共存，可以关闭严格重名限制，保留相似内容检查。

| 界面选项 | 规则文件中的 `duplicateCheck` | 生效方式 |
| --- | --- | --- |
| 仅报告 | `report` | 在 MCP 预演和项目检查中提供候选，允许提交 |
| 拦截 AI 写入高度重复的内容 | `block` | 对新增的高度重复关系拒绝整批自动化写入，疑似项仅报告 |
| 关闭 | `off` | 跳过相似内容比较，其他规则保持生效 |

1.28.1 新建规则时默认选择拦截，点击「保存规则」才生效。旧规则缺少此字段时按「仅报告」处理，不会改写原规则文件。没有保存项目规则时，MCP 仍有预演建议，工程不拦截、不定期检查。人工保存不受相似度限制。系统不会删除、合并或覆盖原文。历史重复不阻止其他写入，更新同一原件也不会被视为新建副本。

在「比较依据与项目同义词」里每行填写一组，用逗号分隔。例如 `角色绑定，骨骼绑定，rigging` 对应规则字段 `"duplicateTerms": [["角色绑定", "骨骼绑定", "rigging"]]`。每组 2 至 8 个词，最多 64 组。同义词只影响本项目标题和内容比较，不会改动已保存的名称、正文和标签。

- **标题**　统一全半角和大小写，结合常用词、项目同义词、相邻字符与词序变化，识别“修复登陆报错”和“登录异常修复方案”等表达。相似度是本地文本比较值，不能证明两段话含义一致。
- **标签**　比较去重后的共同标签数与全部不同标签数的比例。一边缺少标签时显示“标签不足”。标题或标签单独相同不会触发拦截。
- **正文**　比较未归档页面的正文、标题块、提示和代码，忽略部分 Markdown 格式。正文缺失时用自定义摘要作为复核线索。超过 4,096 个归一化字符时分段取样，取样相似但全文有差异的结果只供复核。
- **资料**　按类型比较智能表格中的描述和记录、电子表格中的值和公式、图表文本、白板便签等。独立资料及其多处引用按同一原件计算，标签来自引用页。相同表头、记录数量或资料名不足以认定重复。智能表格按整份资料检查，不对单行执行合并。媒体只比较已有文字说明，不下载文件、不识别图片或视频、不抽取 PDF 正文，结果仅供复核。
- **分级**　高度重复要求有足够的正文或资料内容。一般需内容相似度至少 90%，并有标题或标签佐证。较长的逐字副本也会被识别。两边标签明显不符，或检测到版本号、数字和部分正反结论词不一致时，仅提示核对。每份内容只列出与此前同类内容最相似的一项，避免成组副本产生大量重复提醒。

点击「检查结果 → 立即检查」，对照两项的标题和比较依据，分别打开「页面1」「页面2」或「资料1」「资料2」。项目的定时检查使用相同规则，最近一次报告随工程状态单独缓存。导出的 JSON 保留双方标识和分项得分，缺失的证据以 `null` 表示。

### MCP 与工程的分工

[ProjectDesign 的络简 MCP](https://github.com/EverfIRE/ProjectDesign/tree/main/plugins/luojian-mcp) 可读取服务返回的 `editingGuide.duplicateCheck`。远程 MCP、自动化 API 和浏览器命令使用相同的工程逻辑。读取上下文时最多提供 8 条候选，预演时优先列出与本次修改有关的候选。调用 MCP 的 AI 应读取双方原文，复核对象、意图、结论与版本，再决定续写、引用或保留不同记录。比较过程不调用额外的外部模型服务。

拦截模式下，预演和提交都检查整批结果，同一批里新建的两份副本也会被识别。高度重复返回 `AI_RULE_VIOLATION`。先读取已有原件，再调整变更内容并重新预演。受页面权限限制的会话不会获得隐藏页面的标识或标题。

### 保存和执行

规则随工程保存。服务器副本位于项目目录的 `AI_RULES.json`，文件夹工程位于当前 `manifest/<代际>/AI_RULES.json`，完整工程 ZIP 根目录也包含这一文件。通过界面导入并保存后生效。磁盘副本仅用于查阅和交换，直接改动副本不会覆盖数据库中的规则。单文件上限 32 KiB。检查范围是当前工程里的页面、项目资料和工程附件，不扫描电脑的其他目录。

本机 MCP 的 `read_project`（`overview` 或 `layout`）、远程 MCP 的 `project_context` 和自动化 API 的 `editingGuide.aiRules` 提供规则。自动化写入按整批最终状态校验。违规操作会返回 `AI_RULE_VIOLATION`，预演与提交执行相同的组织检查，不会部分发布。未改动的历史问题不阻止其他合规任务。自动化不能替换或关闭规则。人工编辑仍可保存，问题在报告中列出。项目规则不扩展成员或 AI 原有的读写范围。

## 工程结构与排版建议

远程 AI 调用 `project_context`，本地 MCP 用 `read_project` 读取 `overview` 或 `layout`，均可取得 `editingGuide`。先按项目规范起草。下列通用写作建议只在没有设置规范原文时提供。建议不自动移动页面，也不更改权限。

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
| 项目首页 | `home.title`、`home.module.add`、`home.module.update`、`home.module.move`、`home.module.remove`、`home.block.update`。用模块的 `span` 和 `height` 调整布局，按 `moduleId` 修改内容或引用。基础模块始终保留。 |
| 页面与组件 | 可创建、修改、移动或复制页面和内容块。跨页移动用 `block.move` 的 `targetPageId`。新增页面链接时 `block.add` 的 `pageId` 为所在页、`targetPageId` 为跳转目标，修改链接时用 `block.update` 的 `patch.pageId`。更换图片、视频与模型（`type: model`，FBX 或 OBJ）使用当前工程的 `assetId` 和对应 `url`。 |
| 图表 | 可创建和复制文档、应用 Mermaid 源码、调整方向和布局、修改节点和连线、移动或复制多个节点、分组、设置跳转对和 Collection。可修改连线端点、线形、颜色、控制点及文字。 |
| 白板 | 用 `page.create` 配合 `kind: "board"` 新建白板。可用 `resourceId` 绑定已有 `visualBoard` 资料。对指定 `pageId` 或 `resourceId` 执行 `board.edit`，在 `operations` 传入 `element:add` 或 `element:update`，增改分组、便签、笔画、媒体及连线。 |
| 电子表格 | `spreadsheet.edit` 可写入单元格、调整格式与尺寸、合并或拆分、增加或选择工作表、保存图表视图、悬浮组件和工作簿内的数据区域。每个 `cells` 操作最多写入 200 个单元格。 |
| 智能表格 | `smartTable.create` 可传普通字段、记录和视图。`smartTable.edit` 支持新增、命名和切换数据表，编辑字段与视图、调整顺序、批量增改记录和设置样式。最多 25 个操作，每个批量记录操作最多 25 行。`query_smart_table` 每次最多返回 30 行。 |
| 其他资料与导入 | 可新建、改名和复制资料，更新绘图、渲染和已启用扩展的内容。可使用 `import.mindmap`、`import.graphs`，也可用 `import.markdown` 提供单个普通 Markdown 文本 `source`，指定 `targetPageId` 追加到活动普通页面，另传 `replaceTitle: true` 可用导入的标题替换页面名。默认保留旧标题和自定义摘要。 |

请在络简界面管理项目设置、成员授权、永久删除、整体替换首页或白板、配置智能表格表单及自动任务。启用自动任务或联系人通知的智能表格不接受委托记录编辑。含 `<!-- linkweave:` 结构化快照的 Markdown 及工程 JSON 请在工作空间预览后导入。批次中的每项均执行相同的权限和内容检查。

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

预演返回 `planId`、当时的 `revision`、有效期及已生成的内容 ID。在预演有效且工程修订未变化时，使用 `{"method":"apply_changes","arguments":{"requestId":"add_plan_notes","planId":"返回的 planId"}}` 提交预演内容。每个新写入使用新的 `requestId`。遇到网络中断时，使用 `operation_result` 和原请求 ID 查询，或在原授权仍有效时原样重试。回执保留 24 小时，查询受原授权约束。仅在工程未填写项目规范原文时，才可直接用 `apply_changes` 提供 `requestId`、`expectedRevision`、`action` 和 `args`。未提交的预演计划在五分钟后、重启后或从缓存移除后需要重新生成。

使用 `project.batch` 一次预演或保存 1–64 个内容操作。`args.steps` 中的每项包含 `action` 和 `args`。操作按顺序验证，后续步骤可使用前面的显式内容 ID。某一步失败时整批不写入。导入命令须独立执行。回执包含 `stepCount`，较长的批次用 `omittedSteps` 标记未逐项列出的结果。大量生成 ID 的单项操作可能通过 `omitted` 标注省略数量，可在应用后回读工程核对。

回执中的 `revision` 是操作保存时的修订，`currentRevision` 是返回回执时工程的修订。`link` 指向受影响的页面、图表或资料。确认回执后，可通过 `read_page`、`read_diagram`、`read_resource` 或 `query_smart_table` 回读改动内容。

若服务返回 `503 STORAGE_OUTCOME_UNKNOWN`，本次磁盘保存的持久状态待核对。服务重启后可在原授权仍有效时用原 `requestId` 调用 `operation_result`，核对磁盘上恢复的回执，再决定是否原样重试。

## 附件与撤销

JSON HTTP 的 `GET`、`HEAD /api/ai/v1/assets/{assetId}?projectId={projectId}` 使用读取授权下载同一工程内的附件。附件下载支持 Range 与 `If-Match`。已有附件换版使用同一路径的 `PUT`，凭编辑授权上传原二进制，保持附件 ID、名称和 MIME。传入 `X-Expected-Revision`、`Idempotency-Key`、新文件的十六进制 `X-Asset-Sha256` 与原 MIME 的 `Content-Type`。保存后可依据回执和下载 `ETag` 核对新版内容。

打开线上共享项目的访问设置管理授权。密码和开放项目的编辑者可以撤权，WPS 项目由所有者管理。相关 API 是正常项目会话保护的 `GET /api/projects/{projectId}/ai-delegations` 与 `DELETE /api/projects/{projectId}/ai-delegations/{grantId}`。
