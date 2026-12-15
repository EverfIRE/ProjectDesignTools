# LinkWeave Implementation Plan

> **For agentic workers:** Execute independent graph and server tasks concurrently; root integrates UI and reviews whole result.

**Goal:** Deliver a usable LAN collaborative graph editor and complete portable source package.

**Architecture:** Browser SVG editor plus shared pure graph/operations modules; Node HTTP + WebSocket project rooms; local vendored Mermaid rendering.

**Tech Stack:** Node.js >=22, JavaScript ES modules, HTML/CSS/SVG, ws, Mermaid 11.x.

**Spec:** ../specs/2026-11-03-linkweave-design.md and ../../CONTRACT.md.

## Global Constraints

- No graph type selection required for editing; relation direction is an edge property.
- No CDN or external account at runtime; listen on 0.0.0.0:3210 by default.
- Authenticated project rooms, durable writes before success, real collaborator presence only.
- No silent lossy import of unsupported Mermaid; manual positions need metadata.

## Review Focus

- Malformed source and unsupported syntax must preserve original text.
- Concurrent node operations must not overwrite unrelated changes; stale graph replacements rejected.
- Reload/reconnect and process restart must preserve acknowledged shared data.
- Project password and project-scoped bearer token must block cross-room reading/writing.
- Dragging/keyboard shortcuts must not disrupt typing or lose source drafts.

## Task 1: Graph conversion and layout

Owner graph agent. Files public/core/graph.js, tests/graph.test.js. Interfaces from CONTRACT. Write and run failing behavior tests; implement roundtrip parsing/serialization, layout, templates and analysis; run node --test tests/graph.test.js. Expected all pass.

## Task 2: Collaboration server and operation reducer

Owner backend agent. Files server/, public/core/operations.js, tests/server.test.js, tests/operations.test.js. Interfaces from CONTRACT. Write failing auth/concurrency/persistence/atomicity tests, implement and run node --test tests/server.test.js tests/operations.test.js. Expected all pass.

## Task 3: Browser editor and integration

Owner root. Files public/index.html, styles.css, app.js, canvas.js, session.js. Build selected graph interactions and UI, connect rooms, source and export. Use contracts from Tasks 1 and 2. Verify actual interactions in managed browser, plus client state tests for pending operation/reconnect reconciliation.

## Task 4: Package and whole project review

Owner root and independent reviewer. Add offline vendor build, launcher scripts, Dockerfile/compose, README Chinese usage and limitations, examples and package zip. Run full node test suite, source syntax checks, browser scenarios and server startup from a clean extracted package. Include actual results and known limitations. Save final deliverable.

## Completion Record — 2026-11-03

All four implementation tasks are complete. Independent review findings were addressed, including source-replacement conflict guards, draft acknowledgement/recovery, reconnect undo safety, SVG export extents and the click-to-connect event delegation issue. The final automated suite passed 66/66 tests. Browser interactions and mixed Markdown import/preview were verified. A clean extracted offline package passed direct startup, static-resource, authentication and persistence smoke checks without dependency installation. See `../../VALIDATION.md` for evidence and platform/download limitations.
