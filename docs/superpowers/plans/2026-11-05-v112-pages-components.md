# WenShu v1.12 Pages and Components Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. User authorized implementation; no further approval round.

**Goal:** Unify home editing, resizable page components, resource-backed typed project pages and contextual actions.
**Architecture:** Keep ES-module UI, canonical resource/document identity and atomic project operations. Home uses retained drafts; ordinary pages use guarded operations. Resize remains responsive12-column flow with optional pixel height.
**Tech Stack:** Vanilla browser JS/CSS, Node.js>=22, existing offline vendor libraries, node:test.
**Spec:** docs/superpowers/specs/2026-11-05-v112-pages-components-design.md

## Global Constraints
- Preserve v1.11 data, author semantics, XMind and offline dependencies.
- Block/home span integer1..12; height optional integer32..2400 or null reset.
- Read/write actions use actual session permission; no incidental saves on drag cancel.
- Keep original CRLF in existing source files.
- Do not package uploads, preview data, logs or external credentials.

## Review Focus
- Remote resize or reference retarget during drag/save must reject stale intent.
- Home cancel must remove pending promotions without changing project.
- Typed-page navigation must not drop unsaved spreadsheet draft.
- Import/migration must map typed targets and preserve source URLs.
- Menus must not execute against a page selected after opening; graph/text/iframe inputs retained.

### Task1: Data and typed pages (v112_model)
Files: core/operations.js, core/wiki.js, core/home.js, core/resources.js, core/resource-index.js, new core/typed-pages.js; import/transfer/export/API and model tests.
Interfaces: createTypedPageOperations(kind,title,options,project)->{page,operations}; resolveTypedPage(project,page). Optional page.kind/resourceId/docId and block/module height.
- [x] Write red tests for typed creation/validation/refs, archive protection, identity updates, dimensions and imports.
- [x] Run focused tests showing failure.
- [x] Implement factories/schema/index/atomic ops and all serialization boundaries.
- [x] Verify focused old+new tests then scoped commit.

### Task2: Resize and general column placement (v112_resize)
Files: core/block-placement.js; new core/component-size.js and component-resize.js/css; wiki-editor.js/wiki.css wrappers; sizing/placement tests.
Interfaces: render handles + size styles; mountComponentResize with context/permission/commit callbacks (exact contract sent to root before integration).
- [x] Test edge/corner deltas, bounds, cancel/stale, height rendering and custom-width row packing.
- [x] Implement eight accessible handles and DOM preview lifecycle; do not persist per pointer move.
- [x] Preserve 4/6/12 palette placement plus valid1..12 custom rows.
- [x] Run targeted old/new tests and scoped commit.

### Task3: Context menu (v112_context)
Files: new context-menu.js/css and tests. Root integrates wiki/app.
Interfaces: mountContextMenu scoped menu factory; captured identity checked before invoking action.
- [x] Red tests viewport/keyboard/dismiss/revalidate/exempt input behavior.
- [x] Implement no-dependency menu roles, focus and cleanup.
- [x] Verify targeted tests, supply integration contract, scoped commit.

### Task4: Home palette, resource draft placement (root)
Files: wiki-home.js/css, wiki-home-drafts.js, new home-placement.js, component-palette.js adapters, resource-access/drag hooks, wiki.js and tests.
Interfaces: homePlacementPage(home) synthetic page; placeHomeComponent accepts same placement plan. Pending resourceOperations saved atomically with final home.
- [x] Tests ordinary palette plan→home modules, core module retention, deferred promotion and cancel, stale source/layout/session.
- [x] Add right palette and selected module details; keep saved/read geometry.
- [x] Adapt native library drag to home destination token; preserve existing ordinary-page behavior.
- [x] Integrate eight-handle resize with draft updates and confirmed save; verify unit + native drag.

### Task5: Typed page shells, navigation, menus (root)
Files: wiki.js, app.js, graph-resource-access.js, new typed-page-editor.js/typed-page.css; spreadsheet-editor.js optional lifecycle labels; wiki-frame.
- [x] Tests atomic typed create and UI route/draft guards, menu target identity.
- [x] New-page kind selection; typed spreadsheet mounts in page body and graph navigates retained graph editor with page context.
- [x] Sidebar/page breadcrumbs and resource open honor typed source.
- [x] Wire menu actions for pages/blocks/home/graph shell and resize reset, permission gated.
- [x] Verify actual browser creation, edits, reference sync, right-click and return.

### Task6: Review and release (root + cross-review)
- [x] Independent integrated review, fix reproduced defects only.
- [x] Complete test suite; actual Chrome home/ordinary/type/resize/menu acceptance.
- [x] Version1.12.0, guide/validation/API generated docs and required package modules.
- [x] Build WenShu_v1.12_LAN.zip; independent manifest/hash/static route/startup/data exclusion checks.
- [ ] Persist final ZIP and deliver with exact evidence and scope (final handoff after archive verification).
