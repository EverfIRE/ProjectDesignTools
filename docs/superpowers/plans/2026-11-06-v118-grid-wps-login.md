# v1.18 智能表格几何实施计划

> **For agentic workers:** Use superpowers:subagent-driven-development or executing-plans. Independent UI geometry and WPS provider research may use dispatching-parallel-agents with separate file ownership.

**Goal:** 修复列宽铺满与超宽滚动；根据用户答复完成可选 WPS 账号认证。

**Architecture:** 智能视图共用几何，认证配置与项目数据分离，未授权请求默认拒绝。

**Tech Stack:** 现有原生 JS、Node.js、Chrome/CDP 测试，无 Git 仓库。

**Spec:** docs/superpowers/specs/2026-11-06-v118-grid-wps-login.md

## Global Constraints

- 保留旧项目、资源、密码模式、草稿及第三方引擎。
- 不使用真实 WPS 内容作为示例，不改当前 WPS 文档。
- 所有状态真实，未配置外部应用不能假报登录可用。

## Task 1：几何与滚动

- [x] Chrome 回归先验证少字段表格宽度小于画布，并实际检查每列宽度。
- [x] 修改 public/smart-document-editor.css/render/editor 和必要 view 布局；实时列宽变化时更新表格总宽度。
- [x] 验证多字段、固定视口底部滚动、实际拖动滑杆/列宽、取消、隐藏字段、只读嵌入和 390/760 布局。

## Task 2：WPS 身份与权限

- [x] 核对官方 OAuth2、KSO-1、用户 ID 范围和回调条件；记录一手来源。
- [x] 已向用户说明采用推荐假设：WPS身份验证+各文枢项目成员角色；独立认证合同见specs/2026-11-06-v118-wps-auth-contract.md，后续答复可调整。
- [x] 测试匿名/未授权拒绝、登录回调、重放/CSRF、token/session 生命周期、撤权、备份隔离以及旧密码项目不变。

## Task 3：验证与发行

- [x] 独立复核、完整 npm test、定向真实 Chrome（全部24文件86项通过）。
- [x] v1.18 指南、验证记录、版本和离线接口定义。
- [x] 新 ZIP 逐文件/CRC 回读，解压独立启动和应用验收（候选包41项通过；最终包复核同一程序载荷）。
