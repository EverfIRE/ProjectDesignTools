# WenShu v1.11 Resource Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a v1.11 LAN ZIP with unified standalone/embedded resources and stable page editing.

**Architecture:** Retain graph documents. Add canonical structured resources and compatible hydrated block references at the model boundary. Reuse component placement for library drags; callers own permissions, navigation, drafts and saving.

**Tech Stack:** Vanilla ES modules, Node >=22, existing offline browser dependencies, node:test.

**Spec:** `docs/superpowers/specs/2026-11-05-v111-resource-workflow-design.md`

## Global Constraints

- Node >=22；运行不依赖 CDN。
- 保持 `linkweave` 格式和存储键、现有项目编号、媒体和用户正文。
- 用户可见日期使用 Asia/Shanghai。
- WebGL 仍显式运行，隔离环境及键鼠输入边界不降低。
- 发布 ZIP 包含完整程序与离线依赖，不带真实用户项目、上传附件或验证临时文件。

## Review Focus

- Source resource edits/deletion during drag: live resolution and atomic guard, no stale overwrite.
- Switching project/page/permission during asynchronous saving: reject the old request.
- B typed in spreadsheet, code editor, IME, search or text input: preserve text editing.
- Resource dialog closes during native drag: keep drag alive and valid canvas drop targets accessible.
- Old inline blocks, Markdown and project JSON imports: preserve data and correctly remap identities.

### Task 1: Shared data and independent resource identity

**Owner:** import_repair. **Files:** core/operations.js, new core resource model helper if needed, core/wiki.js, core/resource-index.js, resource-actions.js, wiki-import.js, wiki-render.js, corresponding model/import tests.

**Interfaces:** canonical structured resources; resource lookup and block construction used by root UI; promotion returns preparatory operations plus a target block for `buildPlacementOperations`.

- [ ] Add behavior tests for new resources, canonical updates via references, old projects, promotion, import/remap and conflicts; verify failures.
- [ ] Implement strict model validation, atomic operations, resource indexing and source resolution.
- [ ] Implement imports/exports retaining shared identities and data.
- [ ] Run focused tests and report exact public signatures to callers; commit owned files.

### Task 2: Spreadsheet access and stable editing canvas

**Owner:** text_sheets. **Files:** spreadsheet-view.js/css, wiki-editor.js, wiki.css, component-palette.css, focused UI tests. Root owns wiki.js integration.

- [ ] Pin header blank click/keyboard behavior and control exclusion.
- [ ] Implement header-wide open for readers and editors.
- [ ] Keep article content geometry stable in reading/editing and show palette only when unselected.
- [ ] Provide blank deselection predicate/integration to root; run tests and commit owned files.

### Task 3: Resource dialog and drag bridge

**Owner:** function_graphs. **Files:** resource-library.js/css, resource-access.js/css, component-palette.js, new pure resource drag module if needed, corresponding tests. Coordinate shared resource-actions.js with Task 1.

**Interfaces:** `mountResourceAccess` provides create/import and outgoing resource drag callbacks; component placement accepts a trusted in-memory external drag while retaining session/view guards.

- [ ] Pin B shortcut exclusions and resource actions/drag lifecycle with meaningful regression tests.
- [ ] Implement modest dialog size reduction, creation/import controls and draggable items.
- [ ] Hide on drag exit, hand off to shared placement, clean cancellation and listeners.
- [ ] Verify stale context, protected drag data, cancellation and duplication prevention; commit owned files.

### Task 4: App integration and navigation

**Owner:** root. **Files:** wiki.js, app.js, wiki-frame.js, graph-resource-access.js, new resource-page/controller module, static allowlists, integration tests.

- [ ] Pin standalone resource routing and creation/import plan behavior.
- [ ] Add resource views and current-page insertion with permitted automatic edit entry.
- [ ] Move sidebar creation/import access into resource dialog; retain old deep links.
- [ ] Integrate read-only header opening and blank deselection, preserving drafts.
- [ ] Review model/drag/UI contracts and resolve integration defects.

### Task 5: Acceptance and release

**Owner:** root + cross-reviews. **Files:** version metadata, README, docs/VALIDATION.md, release guide and package manifest.

- [ ] Review each independent change and final integrated workflows; resolve material findings.
- [ ] Run complete node:test suite and actual XMind layout acceptance.
- [ ] Verify actual browser interactions and refresh persistence.
- [ ] Bump v1.11.0, package full LAN distribution, check extracted runtime/routes/hash manifest.
- [ ] Save and deliver WenShu_v1.11_LAN.zip with usage instructions and real validation limits.
