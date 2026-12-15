# 独立智能表格实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. 独立文件域可通过 dispatching-parallel-agents 同时实施；公共接口以设计文档为准。

**Goal:** 交付与普通工作簿分开的智能表格资料、页面和编辑器，支持从普通表格复制转换及接近 WPS 的核心交互。

**Architecture:** 新 `smartTable` 资料持有独立记录模型。模型、编辑器和应用集成使用明确的文件所有权与固定接口；主代理完成转换及普通表格入口分离，并执行集成验收。

**Tech Stack:** 现有原生 JavaScript ES modules、Node.js、HTML/CSS、项目事务与浏览器测试；不增加远端服务依赖。

**Spec:** `docs/superpowers/specs/2026-11-06-v117-independent-smart-tables.md`

## Global Constraints

- 保持旧项目、页面正文、自定义摘要、普通工作簿及 v1.16 智能配置可读。
- 转换生成独立副本；取消不能创建资料或修改原工作簿。
- 所有可见按钮必须有真实行为；不显示无法运行的 WPS 云服务入口。
- 项目权限、expected、保存 ACK 和未提交输入保护适用于新类型。
- WPS 用户截图留在 `qa-v117/wps-reference`，不进入发行包。
- 当前来源是发行 ZIP，无 Git 仓库；在从 v1.16 解出的独立 `WenShu_v1.17` 目录工作，不创建或修改用户 Git 历史。

## Task 1：独立数据模型、操作与投影

文件：创建 `public/core/smart-document.js`、`public/core/smart-document-query.js` 及针对性模型测试。接口与操作形状完全遵循 Spec。

- [x] 写失败测试：创建文档、从工作簿转换后修改副本不改变原始数据、按记录 ID 修改过滤后的记录、同批错误不部分写入。
- [x] 执行 `node --test tests/smart-document*.test.js`，确认缺少实现导致失败。
- [x] 实现规范化、字段类型、记录/表/视图操作及无脚本公式、筛选/排序/分组/汇总。
- [x] 验证重复 ID、坏字段引用、父记录环、类型转换、选项/日期、公式错误和真实作者边界。

## Task 2：独立智能表格编辑器与预览

文件：新建 `public/smart-document-editor.js`、`public/smart-document-editor.css`、`public/smart-document-view.js`，可拆出同前缀的 focused 模块；新建 UI/浏览器夹具测试。仅消费 Task 1 的接口，不修改公共模型或 wiki 集成文件。

- [x] 写失败测试覆盖记录编辑、未提交输入、视图配置与保存错误。
- [x] 实现独立左栏、多表多视图、工具栏弹层、网格、详情及六类视图；实现所有显示的菜单动作。
- [x] 实现只读本次筛选/排序、保存/导出/撤销/离开保护，不将重绘作为输入状态的权威。
- [x] 浏览器验证字段、筛选、排序、分组、条件格式、记录及视图菜单，检查 1440/760/390 像素布局。

## Task 3：应用模型、页面、资料库与转移接入

文件：修改资源/内容块/专用页模型、操作/schema、索引/资料库、wiki/首页/预览、导入导出/备份/API；创建新类型宿主控制器与集成测试。Task 3 独占 `public/wiki.js` 等原有应用集成文件，其他代理不编辑这些文件。

- [x] 写失败测试：resource:add smartTable、专用页、引用嵌入、模型验证、JSON/ZIP 重映射、只读拒绝及 expected 冲突。
- [x] 新建智能表格入口独立呈现；页面与资料编辑使用 Task 2 编辑器 API，资源负载为 smartTable。
- [x] 宿主连接转换窗口；普通表格的 `onConvertToSmartTable(workbook)` 创建独立智能资料与页面，保护原始数据。
- [x] 覆盖创建、保存、并发草稿与权限撤销，验证备份导入重开。

## Task 4：转换窗口与普通表格分离

文件：主代理创建 `public/smart-document-convert.js`；修改 `spreadsheet-editor.js`、`spreadsheet-workspace.js`、`spreadsheet-views-editor.js`、`spreadsheet-frame.js` 与相关样式/测试。

- [x] 写失败测试证明普通工作簿不再出现新建智能表格/智能视图页，转换仅复制来源且取消不写入。
- [x] 加入单独的转换按钮，选择资料/工作表/区域，先预览后确认生成独立对象。
- [x] 保留旧智能数据读取与显式转换，普通图表/公式/导出继续可用。
- [x] 综合 Task 1–3 后跑模型、宿主、接口及真实浏览器验收。

## Task 5：复核、文档与发行

- [x] 独立代码复核功能、权限、并发、输入保护和类型贯通；修复可复现问题。
- [x] 执行完整 `npm test`、定向真实 Chrome 测试、离线接口文档/语法/vendor 检查。
- [x] 更新 v1.17 指南、验证记录、版本及离线 API 文档；保留 v1.16 验证历史。
- [x] 打包 `WenShu_v1.17_LAN.zip`，逐文件 SHA-256/CRC 验证，解压至独立目录启动并核对新类型与运行资源。

## 完成记录

2026-11-06：最终源码回归 1300 通过、70 条件跳过，26 条定向真实 Chrome 回归全部通过。独立解压目录的两条应用回归与发行校验通过。完整证据见 docs/VALIDATION.md；本机测试日志与截图保存在发行目录外的 qa-v117。
