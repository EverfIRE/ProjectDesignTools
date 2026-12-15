# LinkWeave Wiki Implementation Plan

**Goal:** Extend the verified v1.0 package into a LAN wiki for editing and reading project knowledge.

**Architecture:** Add page/block operations to the existing shared reducer and durable project rooms. Keep the graph editor intact and embed its documents in a new wiki interface. Store authenticated media separately with streaming range responses. Reuse ProjectSession and add read-only roles and recoverable text drafts.

**Tech Stack:** Native ES modules, HTML/CSS, Node >=22, ws, local Mermaid, a vetted local Markdown renderer.

**Spec:** ../specs/2026-11-03-linkweave-wiki-design.md; exact interfaces in ../../WIKI_CONTRACT.md.

## Global Constraints

- Preserve graph functionality and v1 project compatibility.
- Remain deployable on LAN without runtime CDN dependency.
- Persist confirmed page edits and media; never silently overwrite conflicting text drafts.
- Reader authorization enforced at server, not only hidden buttons.
- Imported/user-authored HTML and unsafe URLs must not execute.

## Review Focus

- Old project normalization does not strip documents or pages on restart/import.
- Remote updates during typing, deleted blocks and reconnects preserve unsaved local text.
- Page hierarchy rejects cycles; archiving keeps recovery possible.
- Media is project-isolated, bounded, streamed and seekable; media references survive restart.
- Reader views and graph navigation retain authorization and never permit reader mutations.

## Task 1 — Page model (wiki_model)

- [x] Write failing migration, hierarchy, granular operation, conflict, search and backlink tests.
- [x] Implement operations and pure wiki helpers against WIKI_CONTRACT.md.
- [x] Run tests and commit owned files.

## Task 2 — Reader roles and media (wiki_backend)

- [x] Write failing HTTP/WebSocket tests for roles, page creation, media authorization/ranges and persistence.
- [x] Implement server/storage changes without touching root UI/session files.
- [x] Run regression suite and commit owned files.

## Task 3 — Safe content rendering (wiki_render)

- [x] Write failing rich Markdown, hostile content, wiki-link, heading and export tests.
- [x] Implement/vend local Markdown renderer and page export; preserve Mermaid bundles.
- [x] Run tests and commit owned files.

## Task 4 — Editing and reading interface (root)

- [x] Extend session permissions and recoverable conditional field drafts with behavior tests.
- [x] Implement wiki home, hierarchy, search, reader article and block editor; add media upload/library and graph bridge.
- [x] Add templates, Markdown import, JSON/Markdown export and portable sample media.
- [x] Run browser scenarios including reorder, search, mixed content and graph edit return.

## Task 5 — Integration and release (root + independent reviewer)

- [x] Resolve review findings with regression evidence.
- [x] Run complete automated suite and clean-package startup/upgrade checks.
- [x] Update Chinese deployment guide, migration and validation record; package and save v1.1.

## Progress

Baseline 66-test v1.0 source was imported from the exact delivered archive into a separate feature checkout; no existing v1.0 data is edited. Parallel task boundaries are defined in WIKI_CONTRACT.md.

Completed implementation and independent review. The final default npm test run passed 177/177. Desktop browser checks cover page creation/editing, columns, actual drag reorder, reading/search/bookmarks, archive/restore, local media playback, Markdown export content, Mermaid SVG and graph-coordinate round trips. Conditional field drafts, metadata batch acknowledgements, cache restoration and project switching have regression coverage. Independent release extraction verifies bundled dependencies, real reader/editor HTTP/WebSocket behavior, media ranges, restart persistence and legacy v1 migration. Exact tested and untested scope is recorded in docs/VALIDATION.md.
