# WenShu v1.13 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 修复图形往返和分享复制，并提供开放主题编辑器。

**Architecture:** 在现有原生 ES modules 与 Node 服务上增量实现。导航上下文、系统剪贴板、主题数据各自独立；保留既有草稿、权限和离线运行。

**Tech Stack:** Node.js >=22, browser ES modules, CSS variables, existing Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-05-v113-editing-theme-design.md`

## Global Constraints

- 遵守 AGENTS.md、docs/UI_CONVENTIONS.md；保留现有项目数据与兼容标识。
- 不强制保存首页草稿，不把草稿当作服务器已保存内容。
- 不增加运行时网络依赖；新主题只修改当前浏览器外观。
- 所有发布与验证说明只写实际执行结果。

## Review Focus

- 首页无修改但处于编辑状态，以及有未保存新增组件的往返。
- 普通页文字刚输入、连按打开、浏览器返回及权限改变。
- 只读访问、切换工程、过期返回记录与来源页面删除。
- LAN HTTP 弹窗内复制、Clipboard API 拒绝及当前图形选区干扰。
- 非法主题 JSON、无效颜色、存储失败、深色可读性与原有图形自定义颜色。

## Task 1: 图形往返

**Files:** `public/wiki.js`, `public/app.js`, new context helper, graph component handlers and navigation tests.
**Interfaces:** 来源上下文按 session.storageKey 隔离；图形打开和返回使用 projectURL。

- [x] 复现原拦截并写草稿/模式/工程隔离回归测试。
- [x] 实现统一图形打开、来源状态持久化与返回恢复。
- [x] 双击组件画布空白使用统一入口，保留节点与工具操作。
- [x] 运行相关 Node 实际生产函数与 DOM 边界回归，121 项通过；浏览器端到端受当前环境阻挡，未宣称完成，详见 `docs/VALIDATION.md`。

## Task 2: 系统剪贴板

**Files:** `public/clipboard.js`, `public/wiki-ui.js`, `public/app.js` copy helper, `tests/clipboard*.test.js`.
**Interfaces:** 共享异步纯文本复制 helper；wiki/graph 各自显示真实成功/失败反馈。

- [x] 复现并测试弹窗焦点、旧选区、失败分支。
- [x] 实现现代 API 和 LAN HTTP fallback，统一两入口。
- [x] 剪贴板相关 Node 回归 15 项通过；真实系统剪贴板外部粘贴受当前环境阻挡，未宣称完成，详见 `docs/VALIDATION.md`。

## Task 3: 开放主题

**Files:** `public/theme*`, `public/core/theme*`, `public/themes/*`, HTML bootstrap, `public/wiki-frame.js`, theme tests and docs.
**Interfaces:** 语义 token + versioned JSON/schema；浏览器本机持久化与跨标签同步。

- [x] 确认现有颜色变量并写校验/持久化测试。
- [x] 实现可视编辑、即时预览、JSON 校验、导入导出及恢复默认。
- [x] 将主题应用到普通页/图形页 UI，保留数据中的颜色。
- [x] 主题相关 Node 回归 24 项通过，涵盖预设、错误输入、持久化及跨标签同步；真实浏览器视觉检查受当前环境阻挡，未宣称完成，详见 `docs/VALIDATION.md`。

## Task 4: 集成与交付

**Files:** version metadata, `README.md`, `docs/V1.13_GUIDE.md`, `docs/VALIDATION.md`, `scripts/package.mjs`.

- [x] 集成修改并独立审阅关键失败路径，审查发现的问题已修正。
- [x] 跑全套 `npm test`：1078 项，1033 通过、45 跳过、0 失败。
- [x] 校验 API 文档、30 个新增或修改 JS 文件的语法和发行必需文件。
- [x] 生成并检验 ZIP；636 个文件、634 个清单校验条目，239 条静态路由和 4 个 API 端点通过。最终交付文件单独保存。
