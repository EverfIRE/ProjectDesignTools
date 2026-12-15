# WenShu v1.14 Implementation Plan

> **For agentic workers:** Execute assigned independent domains in this session with meaningful tests, then perform a whole-change review. No additional permission pause is required for the user's authorized implementation.

**Goal:** 扩大图表双击入口、支持粘贴图片图标、提供工程访问模式并接入成熟开源表格编辑器。

**Architecture:** 在现有 Node 服务和原生浏览器模块上增量实现；导航保持原接口，图标带入既有工程数据，访问策略由服务器权威执行，表格引擎通过适配层接入原保存事务。

**Tech Stack:** Node.js >=22、browser ES modules、Univer OSS 1.3.1（固定依赖、离线 bundle）、现有 SheetJS 与 Node test runner。

**Spec:** `docs/superpowers/specs/2026-11-05-v114-editing-access-design.md`

## Global Constraints

- 遵守 AGENTS.md 与 UI_CONVENTIONS.md，保护原工程及用户内容，保留 linkweave 兼容标识。
- 旧密码工程不能默认为免密；权限收紧在服务器生效。
- 图片图标必须有界且可移植；异步粘贴不得写错页面。
- 表格编辑不静默丢数据；失败／冲突保留草稿；只读不能保存。
- 发行包运行不依赖公网 CDN；仅包含实际使用且许可明确的开源依赖。
- 所有验证记录只描述实际执行的检查。

## Review Focus

- 首页首次点击重绘后，在标题与说明区完成第二次点击。
- 粘贴处理中切换页面、取消编辑或权限改变。
- 旧备份／重启／导入恢复的访问策略，以及免密会话在策略收紧后的失效。
- 表格原生快照与既有规范单元格数据不一致造成丢失、读写绕过或格式丢弃。
- 第三方编辑器加载、销毁、弹窗焦点、快捷键和异步保存不干扰后来打开的页面。

## Task 1: 图表标题与说明双击（root）

**Files:** `public/diagram-navigation.js`, `public/wiki-content.js`, `tests/diagram-navigation.test.js`。

- [x] 添加标题、说明、重绘及控件保留的失败回归（先复现 6 项失败）。
- [x] 扩大统一命中规则，保留既有来源恢复与双击去重。
- [x] 运行图形导航与往返回归，77 项通过。

## Task 2: 可粘贴图片图标（icons agent）

**Files:** 图标规范／压缩／绑定模块；page icon 数据校验、页面渲染与控件；图标相关测试。

- [x] 确认图标表示与压缩边界，建立无效输入、过期粘贴和渲染回归。
- [x] 实现压缩与真实控件绑定，覆盖页面树、标题、列表、首页及只读快照。
- [x] 验证工程 JSON／ZIP 往返和原 emoji 兼容；记录具体大小限制。

## Task 3: 工程访问策略（access agent）

**Files:** `server/app.js`, `server/storage.js`, credential helper, `public/session.js`, `public/project-manager.js`, import/restore/migration and API schema; auth tests。

- [x] 建立三种访问模式、旧记录兼容及策略收紧的失败测试。
- [x] 实现服务端策略与身份校验、元数据和既有工程设置。
- [x] 集成创建／加入／导入／迁移及分享入口，补齐接口文档。
- [x] 验证重启、备份、读者写入拒绝和旧会话失效。

## Task 4: 开源表格编辑器（spreadsheets agent）

**Files:** pinned dependencies, vendor build/license/manifest, spreadsheet adapter/runtime/editor, canonical workbook schema, typed editor lifecycle, tests and `docs/SPREADSHEETS.md`。

- [x] 检查官方 API 和许可，固定 Univer OSS 1.3.1 与所需开源插件，确定原生快照适配规则。
- [x] 建立旧工作簿／原生编辑快照往返、样式公式和数据边界测试。
- [x] 离线打包并接入真实编辑入口，保留权限、保存、冲突和草稿恢复。
- [x] 开放并记录接口；验证文件导入导出与延迟加载失败处理。

## Task 5: 集成与发行（root）

- [x] 补齐跨域集成和只读渲染依赖白名单，更新到 v1.14。
- [x] 独立审阅新增权限、图标和表格数据边界，修正实证问题。
- [x] 运行完整测试、语法、API 定义与发行依赖检查。
- [x] 新包解压启动／资源与清单校验，保存完整交付 ZIP 和使用说明。
