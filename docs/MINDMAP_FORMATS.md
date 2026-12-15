# 脑图导入格式与接口（v1.10）

脑图导入保留主题标题、父子层级和能够确认端点的关系，转换为可编辑的文枢图表。v1.10 的 XMind 转换优先读取可识别的结构方向、主题位置和主题显示属性；没有可用位置时按树结构重建布局。附注、链接、附件及未支持的专有格式仍不转换；返回的 `warnings` 会报告未转换内容、位置调整和布局重建。解析器不访问链接，不读取或写入项目存储，也不向磁盘解压 ZIP。

## 接入契约

`public/core/mindmap.js` 导出：

```js
parseMindmapText(source, options = {}) // 同步，source 为字符串
MindmapImportError                    // Error，含 name、code、message
MINDMAP_LIMITS                        // 冻结的上限常量
```

`public/mindmap-import.js` 重导出以上接口，并导出：

```js
parseMindmapFile(bytesOrFile, options = {}) // 异步
parseMindmapClipboard({ text, html, types, custom }, options = {}) // 同步
```

文件接口支持 `File`、`Blob`、`ArrayBuffer` 和 `Uint8Array`；Node 的 `Buffer` 也是 `Uint8Array`。传入 view 时只读取该 view 的 `byteOffset/byteLength` 范围。支持 UTF-8 和带 BOM 的 UTF-16 文本；XML 还可根据起始标签识别 UTF-16 LE/BE。不支持 UTF-32、GBK 或其他声明编码，请先转为 UTF-8。

### 选项与成功结果

- `format`：默认 `auto`；支持 `xmind-json`、`xmind-xml`、`freemind`、`opml`、`markdown`、`text`、`html`。`xml` 表示按 XML 根元素识别。别名为 `json`、`mm`、`freeplane`、`md`、`txt`；`json` 仅指支持的 XMind JSON 结构。文件接口另支持 `xmind`，强制按 ZIP 解析。
- `filename`：用于 ZIP 判断、Markdown 后缀识别与默认图表名；`File.name` 可作为默认值。文本 `auto` 优先检查 JSON/XML/HTML 内容特征，随后检查 Markdown，最后按缩进文本处理，因此 `.txt` 名称不会阻止识别 XML/JSON。
- `name`：当原格式没有工作表标题时使用的默认图表名。原格式内的工作表标题优先；名称超过 120 个 JavaScript 字符单位会截短并返回警告。
- `inflateRaw`：文件接口的可选解压适配器，契约见下文。其余上限不能通过选项放宽。

```js
{
  format: 'xmind-json',
  documents: [{
    id, name, mode: 'graph', source: '',
    graph: { direction: 'LR', nodes, edges, groups: [] }
  }],
  warnings: [{ code, message, count }],
  stats: {
    documents, nodes, edges, hierarchyEdges,
    relationships, roots, droppedRelationships
  }
}
```

`nodes` 和 `edges` 沿用 `public/core/graph.js` 的模型。每次解析都生成新的合法 ID；源 ID 仅用于同一工作表内的关系解析。多张工作表返回多份 `documents`，浮动主题保留为同一图表中的独立根节点。XMind 层级使用无箭头的实线：主分支为 `routing:'mindmap-curve'`，深层分支为 `routing:'mindmap-branch'`；节点的可选 `appearance` 和边的可选 `stroke` 保存受支持的显示信息。其他格式的层级仍使用向前的实线边，可识别关系使用虚线边。未转换的 XMind 箭头样式会报告元数据损失；FreeMind/Freeplane `arrowlink` 的起止箭头可映射为正向、反向、双向或无箭头。

`stats` 是所有图表合计值，`relationships` 只计成功转换的关系，`droppedRelationships` 计缺失端点的关系。`roots` 包含浮动主题与大纲的多个顶层节点。`warnings` 按类别汇总，`count` 是遇到该类情况的次数，不表示字节数或准确丢失字段数量。

解析结果可以由 `applyOperations` 校验。实际加入或合并项目仍须由调用方执行原子操作并检查项目已有内容与最终容量；`public/mindmap-operations.js` 的 `prepareMindmapImport` 负责该阶段的 ID 重映射和合并准备。解析本身不修改项目，失败时抛出错误，不返回可误提交的半份图表。

### 剪贴板契约

`custom` 是 MIME 名到浏览器已经读取的字符串的普通对象或 `Map`。解析器没有 `getData` 回调，也不自行读取操作系统剪贴板。`types` 可传递供调用方保留来源信息，解析器不凭 MIME 名假定字节格式。

```js
const parsed = parseMindmapClipboard({
  text: clipboardData.getData('text/plain'),
  html: clipboardData.getData('text/html'),
  types: [...clipboardData.types],
  custom: new Map([
    ['application/example-mindmap', alreadyReadString]
  ])
});
```

读取顺序为可识别的 `custom` 内容、HTML 列表、具有结构特征的文本。可识别特征包括 XMind JSON 字段、已知 XML 根元素、Markdown 标题或列表、后续行的缩进。普通一句话、无缩进的多段文字以及内部 `nodes/edges` 图表 JSON 返回 `null`，让应用继续原来的编辑或内部复制流程。包含 `wenshu` 或 `application/x-graph` 的 custom MIME 跳过，custom 条目总数上限为 64。

被识别为脑图但内容损坏时抛出 `MindmapImportError`，不能在损坏 JSON/XML 后静默降级到普通文本。只有浏览器实际提供了文本、HTML 列表或支持的 JSON/XML，才能恢复相应结构。未安装或运行 XMind 桌面进行 OS 私有剪贴板验证；没有保证所有 XMind 版本与操作系统的复制行为一致。

### 解压适配器

无注入时，Node 使用条件动态导入的 `node:zlib`，浏览器使用 `DecompressionStream('deflate-raw')`。浏览器模块不导入 `fs`；没有 CDN 或在线运行依赖。缺少原始 DEFLATE 支持的浏览器返回 `INFLATE_UNAVAILABLE`，stored ZIP 仍可处理。

```js
await inflateRaw(compressedUint8Array, {
  expectedSize,                  // ZIP 声明的精确解压字节数
  maxOutputBytes,                // Math.max(1, expectedSize)
  maxOutputLength: maxOutputBytes // 同值，便于 Node zlib 适配
});
```

适配器须遵守 `maxOutputBytes`，返回 `Uint8Array`，或 `{ bytes: Uint8Array, consumed? }`。若返回 `consumed`，必须等于压缩输入长度。内置 Node 路径设置 zlib 的 `maxOutputLength`，浏览器路径逐块读取并对实际输出计数。任一解压路径调用前都先执行独立 DEFLATE 流结构与输出长度预检，随后核对实际长度和 CRC。

Node 注入示例：

```js
import { inflateRawSync } from 'node:zlib';
import { parseMindmapFile } from './public/mindmap-import.js';

const parsed = await parseMindmapFile(bytes, {
  filename: '项目.xmind',
  inflateRaw: async (compressed, { maxOutputBytes }) =>
    inflateRawSync(compressed, { maxOutputLength: maxOutputBytes })
});
```

## 格式支持与边界

| 格式 | 本版转换的内容 | 边界与损失 |
| --- | --- | --- |
| 现代 `.xmind` ZIP / `content.json` | sheet 数组，`rootTopic`，`children.attached`，`children.detached`，`relationships.end1Id/end2Id/title`；下述方向、位置和内联主题样式 | 多 sheet 分开；浮动主题保留。概要或特殊主题分支可展平为普通主题。未支持的样式、折叠、附注、链接、图片等报告警告。 |
| 旧版 `.xmind` ZIP / `content.xml` | `xmap-content/sheet/topic`，`children/topics type="attached/detached"`，`relationship end1/end2`；主题方向、`position`、内联 `style/topic-properties` 和支持的标记 | 支持带命名空间前缀的元素与属性。独立 `styles.xml`、外部主题/字体和未支持的元数据不转换。 |
| 可读 XMind JSON/XML 片段 | 完整工作簿、sheet 或受支持的 topic 片段 | JSON 顶层支持 sheet 数组、`{sheets}`、含 `rootTopic` 的 sheet，以及有 `class:"topic"` 或结构化 `children` 的 topic。任意其他应用 JSON 不属于通用支持格式。 |
| FreeMind / Freeplane `.mm` | `map/node` 层级、`TEXT`、`richcontent TYPE="NODE"` 的纯文本、`arrowlink DESTINATION` | 不把 style hook 内的 node 误作主题。NOTE、LINK、图标、图片与扩展属性返回警告。富文本丢失样式。 |
| OPML | `body/outline` 层级、必需的 `text` 属性、`head/title` | 多个根 outline 保留。标题中的编码 HTML 转纯文本，RSS/网址及其他属性不访问并报告损失。 |
| Markdown | ATX `#` 标题、有序/无序列表、任务标记、缩进层级 | 是大纲导入，不是完整 CommonMark 渲染器。行内格式、链接与图片展平或跳过并警告；未闭合代码围栏拒绝。 |
| 缩进文本 | 非空行标题、相对缩进、多个顶层节点 | tab 按四列计算；同一缩进为兄弟，增加缩进为子项。没有列表或缩进证据的普通粘贴返回 `null`，显式 `format:'text'` 文件/文本接口仍可导入。 |
| 剪贴板 HTML | `ul/ol/li` 嵌套列表的纯文本标题 | 非完整 HTML 规范解析器。活动标签被忽略，列表外可见文本、链接、图片和未识别命名实体均报告警告。不会执行 HTML。 |

XMind 使用下述树布局；其他格式继续按深度从左到右布局，很宽的层会分栏，避免导入坐标超出图模型范围。原有组、概要范围、专有边曲线和全部第三方样式不承诺还原。

### v1.10 XMind 布局与显示信息

布局先测量完整标题、换行、标记和内边距，再给每个子树分配空间。没有明确方向时，根分支按源顺序连续分成右侧和左侧，按子树高度平衡两侧；左侧根分支反向排列，分支内部的子主题保持源顺序。显式分支方向、结构方向和可用位置优先于自动分配；深层分支沿用所在分支方向，局部脑图结构可以重新分侧。

| 源信息 | 支持范围与处理 |
| --- | --- |
| 结构方向 | `structureClass` / `structure-class` 中的 `org.xmind.ui.logic.left/right`、`tree.left/right`、`orgchart.up/down`、`map.unbalanced/balanced/clockwise`，以及直接的 `left/right/up/down`。map 类结构使用双侧树布局，不逐项复刻原软件的不同主题布局算法。 |
| 分支方向 | 主题 `side` / `direction` 的 `left/right/up/down`；`rightNumber` / `right-number` 及受支持的 `org.xmind.ui.map.*` 扩展中的 `right-number` 控制连续分支的左右分组。 |
| 显式位置 | 有限数值的 `position.x/y` 作为主题中心锚点；缺少位置的后代继承父子树的平移，显式定位的后代仍使用自己的锚点。位置无效、造成节点重叠或超出画布范围时，会放弃冲突锚点或平移排布，并返回 `SOURCE_POSITIONS_ADJUSTED`。 |
| 颜色与线条 | 内联 `style.properties`（XML 为 `style/topic-properties`）中的 `svg:fill`、`fo:color`、`border-line-color`、`line-color` 支持三位或六位十六进制颜色；填充和边框还支持 `none`。`border-line-width` 支持 0–8 个 SVG 单位。 |
| 字号、字重与宽度 | `fo:font-size` 为 8–48 个 SVG 单位；数值或 `px` 按原值使用，`pt` 按 4/3 换算。`fo:font-weight` 支持 `normal`、`bold` 或 100–900，映射为 400、600、700 三档。主题 `width` 支持 16–4096；完整标题自动换行，必要时加宽以满足节点高度上限。 |
| 外形与标记 | `org.xmind.topicShape.rect` / `roundedRect` 映射为框形，`underline` 映射为下划线主题；`tag-green` 映射为绿色标记。其他外形或标记会报告未转换。 |

缺少显示属性时，默认根和主分支使用圆角框，深层主题使用紧凑文字与下划线。源文件的文字保持完整；字体度量使用文枢的显示规则，不承诺原软件字体、主题或布局像素百分之百复原。独立样式文件、字体文件和未支持的主题属性不会被静默当作已恢复。

部分或全部主题缺少可用位置时，会对相应主题按结构重新布局；这类导入返回 `LAYOUT_REPLACED`，表示重建缺失布局，不表示已经丢弃所有受支持的样式。极端宽高超过画布坐标范围时，退回有间距的分区网格并返回 `LAYOUT_BOUNDED`，保留所有主题、完整标题和有效关系。节点的显式换行过多、即使加宽后仍超过 4096 个 SVG 单位高度时，整次导入以 `NODE_TEXT_TOO_TALL` 拒绝，不截断正文。

转换后的显示字段随文枢图表保存、复制和项目导出。以上布局只用于新的 XMind 转换；升级、读取或打开项目不会强制重排已有手动图和旧导入图。旧导入过程已经丢失的方向、位置或样式无法靠升级恢复，需要重新导入原文件并核对新生成的图表。

### 警告类别

| `code` | 含义 |
| --- | --- |
| `NOTES_NOT_IMPORTED` | 附注未转换 |
| `LINKS_NOT_IMPORTED` | 链接地址未转换，未访问链接 |
| `ATTACHMENTS_NOT_IMPORTED` | 图片或附件未转换 |
| `LABELS_NOT_IMPORTED` | 不支持的标签、图标或标记未转换 |
| `METADATA_NOT_IMPORTED` | 属性、扩展数据或部分格式未转换 |
| `SUMMARY_FLATTENED` | 概要或特殊分支转为普通主题，范围未保留 |
| `RICH_TEXT_FLATTENED` / `MARKDOWN_FORMAT_FLATTENED` | 标题保留纯文本，格式展平 |
| `LAYOUT_REPLACED` | XMind 中缺少可用位置的主题已按树结构重建；其他格式使用文枢层级布局 |
| `LAYOUT_BOUNDED` | 布局超过画布范围，已分区排布并保留全部主题和有效关系 |
| `SOURCE_POSITIONS_ADJUSTED` | 部分源位置无效、超出画布范围或造成重叠，已调整位置 |
| `RELATIONSHIP_DROPPED` | 关系端点缺失；计入 `droppedRelationships` |
| `NAME_TRUNCATED` | 仅图表名截短到 120 个 JavaScript 字符单位 |
| `HTML_ACTIVE_CONTENT_IGNORED` | HTML 活动内容被忽略 |
| `HTML_ENTITY_UNRESOLVED` | 未识别 HTML 命名实体保留原始文本 |
| `HTML_OUTSIDE_LIST_IGNORED` | HTML 列表外文本未导入 |
| `ARCHIVE_RESOURCES_NOT_IMPORTED` | ZIP 中附件、缩略图及其他资源未导入 |
| `ARCHIVE_METADATA_NOT_IMPORTED` | ZIP 中独立样式文件、元数据和清单未导入；不影响正文内受支持的主题属性 |

## 安全检查与容量

所有上限由 `MINDMAP_LIMITS` 统一定义。字节上限使用二进制 MiB；主题与边数是本次导入所有图表的合计，不能通过分成多个 sheet 绕过。

| 常量 | 上限 | 行为 |
| --- | ---: | --- |
| `inputBytes` | 8 MiB | 文本输入及 ZIP 主内容；解码后的字符串还按 UTF-8 字节计数 |
| `archiveBytes` | 16 MiB | XMind ZIP 或读取 Blob 前的文件大小 |
| `entries` | 1,024 | ZIP 中央目录条目数 |
| `expandedBytes` | 64 MiB | ZIP 声明解压总字节数 |
| `ratio` | 200 | 每条目及整个 ZIP 的解压大小 / 压缩大小 |
| `documents` | 50 | 工作表/输出图表数 |
| `nodes` | 2,000 | 全部主题数；2,001 起拒绝 |
| `edges` | 10,000 | 层级边与输入关系合计，连失效关系尝试也计入上限 |
| `topicDepth` | 128 | 含根节点在内的最大主题层数；还须满足对应格式的容器嵌套上限 |
| `xmlDepth` | 256 | XML/HTML 元素嵌套层数 |
| `xmlElements` | 50,000 | XML/HTML 元素数 |
| `jsonDepth` | 512 | JSON 容器嵌套层数 |
| `label` | 2,048 | 节点/关系标题的 JavaScript 字符单位数；超长拒绝，不截断 |
| `outputBytes` | 2,088,960 字节 | 解析结果 JSON 的 UTF-8 大小；为 2 MiB 操作上限预留 8 KiB |

ZIP 处理检查中央目录与所有本地记录的一致性、偏移与范围、方法与标志、条目重复、解压大小和 CRC32。校验涵盖未转换的资源条目，不仅是正文。条目路径必须是有效 UTF-8；拒绝绝对路径、反斜杠、冒号、控制字符、空路径段、`.`、`..`，并拒绝 NFC/大小写归一化后的重复与文件/目录冲突、符号链接。文件始终留在内存中，路径不会用于写磁盘。

仅接受 stored（方法 0）与 DEFLATE（方法 8），支持带/不带签名的数据描述符。拒绝加密、ZIP64、多卷、未知标志、尾随数据、自解压前缀和未声明本地数据。严格 UTF-8 路径策略不覆盖旧 CP437 非 ASCII 文件名。包含两种内容时优先读取根目录 `content.json`，其损坏时直接报错；不会退回可能仅包含兼容提示的 `content.xml`。

DEFLATE 在调用系统解压前检查 stored/fixed/dynamic 块、Huffman 编码、重复码、长度与距离、回溯范围、流结束与精确输入消耗。预检计数不得超过声明大小。系统解压仍设置输出上限并再次验证长度、CRC，避免仅信任目录中的尺寸。

XML 使用有界栈解析，禁止 DTD 与实体声明，不展开外部实体，不访问 URL；仅允许预定义与数字实体。无效实体、重复属性、标签不匹配、多根及超深输入拒绝。HTML 解析只收集列表纯文本，脚本、样式、iframe、object、embed 等活动内容不执行。

同一工作表内源主题 ID 重复属于关系歧义，整次解析拒绝；关系端点未出现时明确警告并跳过该关系。跨 sheet 关系没有可可靠映射的端点时也按失效关系报告。内容过多、过深、编码损坏或载荷超限均抛出异常，调用方不应提交任何部分结果。

主要错误码包含 `INVALID_INPUT`、`EMPTY_INPUT`、`UNSUPPORTED_FORMAT`、`INVALID_ENCODING`、`INVALID_JSON`、`INVALID_XML`、`INVALID_XMIND`、`INVALID_FREEMIND`、`INVALID_OPML`、`INVALID_TOPIC`、`DUPLICATE_TOPIC_ID`、`XML_DTD_FORBIDDEN`、`INVALID_XML_ENTITY`、`JSON_TOO_DEEP`、`XML_TOO_DEEP`、`TOPICS_TOO_DEEP`、`TOO_MANY_TOPICS`、`TOO_MANY_EDGES`、`TOO_MANY_DOCUMENTS`、`LABEL_TOO_LONG`、`NODE_TEXT_TOO_TALL`、`INPUT_TOO_LARGE`、`OUTPUT_TOO_LARGE`。ZIP 错误保留具体 `ZIP_*` 码，例如 `ZIP_UNSAFE_PATH`、`ZIP_DUPLICATE_ENTRY`、`ZIP_ENCRYPTED`、`ZIP64_UNSUPPORTED`、`ZIP_HEADER_MISMATCH`、`ZIP_SIZE_MISMATCH`、`ZIP_CRC_MISMATCH`、`ZIP_INVALID_DEFLATE`；结构截断等返回 `INVALID_ZIP`。

## 原始资料与可验证样本

- XMind 官方 JavaScript SDK [模型](https://github.com/xmindltd/xmind-sdk-js/blob/d35e820a2d09995c69bbb452d4edc42b09a13946/src/common/model.ts)、[工作簿](https://github.com/xmindltd/xmind-sdk-js/blob/d35e820a2d09995c69bbb452d4edc42b09a13946/src/core/workbook.ts)、[ZIP 写入](https://github.com/xmindltd/xmind-sdk-js/blob/d35e820a2d09995c69bbb452d4edc42b09a13946/src/utils/zipper.ts)。现代 `content.json` 是 sheet 数组，`rootTopic/children` 保存主题，关系使用 `end1Id/end2Id`。SDK 同时写入的 [content.xml 模板](https://github.com/xmindltd/xmind-sdk-js/blob/d35e820a2d09995c69bbb452d4edc42b09a13946/src/common/templates/content.xml) 是旧客户端兼容提示，不能优先当作正文。
- XMind 官方 Python SDK [常量](https://github.com/xmindltd/xmind-sdk-python/blob/master/xmind/core/const.py)、[topic](https://github.com/xmindltd/xmind-sdk-python/blob/master/xmind/core/topic.py)、[relationship](https://github.com/xmindltd/xmind-sdk-python/blob/master/xmind/core/relationship.py)、[示例](https://github.com/xmindltd/xmind-sdk-python/blob/master/example.py)。旧版主题为 `children/topics type="attached"/topic`，关系使用 `end1/end2`。
- Freeplane 原作者 [文件格式说明](https://docs.freeplane.org/attic/old-mediawiki-content/Document_Format.html)、[富文本测试文件](https://github.com/freeplane/freeplane/blob/64d510ec0b661a5033b0e59b236e88c041d1bd86/freeplane_framework/test_data/RichtextTests.mm)、[LinkBuilder](https://github.com/freeplane/freeplane/blob/64d510ec0b661a5033b0e59b236e88c041d1bd86/freeplane/src/main/java/org/freeplane/features/link/LinkBuilder.java)。
- Dave Winer 原始 [OPML 2.0 规范](https://2005.opml.org/spec2.html)：`body/outline` 递归层级，节点标题为必需的 `text` 属性，可包含编码 HTML。
- XMind 官方 [Markdown 导入指南](https://xmind.com/user-guide/markdown-to-mind-map) 与 [ChatGPT/Markdown 示例](https://xmind.com/blog/chatgpt-and-xmind-how-to-create-a-mind-map-with-chatgpt)：说明 Markdown 标题和缩进列表的映射及粘贴到 XMind 的工作流，不是各 OS 输出剪贴板格式规范。

2026-11-04 从 Freeplane 固定版本读取并校验了 [真实最小模板 templateFile.mm](https://github.com/freeplane/freeplane/blob/64d510ec0b661a5033b0e59b236e88c041d1bd86/freeplane_framework/src/test/resources/templateFile.mm)：

- Git blob：`f3ca05fc495ddca78ce327115851f8282edb287e`
- SHA-256：`4236ca657f8215541979f064a99e8f96bb565f3411fdd7899b32049c9ec09a6b`
- 实际解析得到 1 张图、1 个标题为 `hello template` 的节点、0 条边；向已有有效项目执行 `applyOperations` 的 `doc:add` 校验通过。
- 原项目 [license.txt](https://github.com/freeplane/freeplane/blob/1.12.x/license.txt) 为 GPL v2。原始样本仅用于项目目录外的验证，没有随本项目分发；仓库的 `tests/fixtures/mindmap/freeplane-template.mm` 为另行编写的三节点中文样本。所有随包夹具均为自编测试数据，来源说明见该目录 README。

这一区分保证实际原作者样本参与验证，同时不把手写样例冒充 XMind 桌面导出。此处没有进行桌面应用实测，也没有声称专有字段能无损往返。

## 测试范围

解析器独立测试：

```sh
node --test tests/mindmap-core.test.js tests/mindmap-file.test.js
```

覆盖多工作表、浮动主题、层级/关系、富文本与损失警告、UTF-16、剪贴板普通文本放行、HTML 活动内容忽略、回调解压和输入 view 边界。结果通过 `applyOperations` 验证，原项目保持不变。拒绝用例包括 XML DTD/实体/超深、重复源 ID、2,001 节点、10,001 关系、过长标题/输入/输出、ZIP 路径/重复/符号链接、CRC/尺寸/描述符冲突、加密/ZIP64/未知方法、条目数/压缩比/解压总大小、截断与尾随数据。

XMind 布局与显示的专项测试：

```sh
node --test tests/mindmap-layout.test.js tests/mindmap-presentation.test.js
```

覆盖不规则子树、左右分支顺序、显式方向与部分位置、长文本测量、受支持样式和标记，以及图表规范化、保存与导出的显示字段保留。最终发布验证结果以 [VALIDATION.md](VALIDATION.md) 为准。

另使用 zlib 生成 80 组内容、压缩等级与策略组合，覆盖 DEFLATE stored/fixed/dynamic；全部预检成功，其截断变体全部拒绝。UI、API、原子合并与撤销属于接入层测试，由独立的 mindmap integration/API/browser 测试覆盖；此命令不代替全项目回归。
