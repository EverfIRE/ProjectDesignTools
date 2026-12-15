# LinkWeave 1.1 Wiki contract

Base: exact published LinkWeave_v1.0_LAN.zip (SHA-256 2fb2928228a6ee9f9bf80d9da9ba03e6212d9673739654c448bbc14c4e8fc24b). Existing graph documents, operations, source preservation and collaboration remain supported. Default route becomes the knowledge library; `/graph.html` keeps the complete graph editor.

## Product decisions

The requested iteration is implemented as a block-based wiki with a separate reading mode. Pages have hierarchy, tags, search, breadcrumbs, heading TOC, page links, backlinks and local bookmarks. Editors add, reorder and size content blocks. Readers see article content without editing controls. Collaboration is granular at block level. Media uploads are stored on the LAN server outside project JSON. An optional reader password grants enforced read-only access; existing editor passwords continue working. This is an implementation choice, not a previously expressed user requirement.

Markdown remains the exchange text format. Plain raw HTML is not executed. User-entered external media accepts direct HTTP(S) URLs; video embeds use native video, not arbitrary iframes. Local demo can edit text/diagrams; file uploads require a shared project so every member can access the same bytes. Server data-directory backup includes pages and media. JSON exports contain media references, not binary media.

## Shared project model (owner: wiki_model)

Existing project fields remain unchanged; add `pages: Page[]`, default `[]` when reading v1.0. No existing graph data may be lost during migration. Pages are optional; documents still contain at least one graph document for compatibility.

Page: `{id,title,summary,icon,cover,parentId,order,tags,archived,createdAt,updatedAt,blocks}`.

- `id`: existing safe ID grammar. `title`: 1..160 chars. `summary`: <=1000. `icon`: <=16 chars (emoji allowed). `cover`: sage|blue|amber|rose|violet|slate. `parentId`: null or existing page ID, acyclic. `order`: finite bounded number. `tags`: <=12 strings, each <=32. `archived`: boolean. Dates: valid ISO strings. At most 500 pages; at most 250 blocks/page.
- Block: `{id,type,span,content,caption,url,assetId,alt,docId,pageId,tone,language,level}` with default empty strings, `span:12`, `tone:'info'`, `level:2`.
- `type`: markdown|heading|callout|image|video|diagram|pageLink|divider|code. `span`: 12|6|4 (full/half/third). `content`: <=100000; caption/alt <=2000; URL <=4096 (empty, HTTP(S), `/assets/...`, or `/api/projects/ID/assets/ID` only); reference IDs empty or safe IDs. tone info|success|warning|neutral; language <=40; level 2|3.
- Missing graph/page references remain visible placeholders, not silent content deletion.

Operations added to `applyOperations`:

- `page:add {page}`; `page:update {pageId,patch,expected?}` (whitelisted metadata fields, never whole blocks or ID). Expected fields must match or reject, preserving the caller's draft.
- `page:move {pageId,parentId,beforeId?}`: move within hierarchy; missing beforeId appends; reject cycles. Reorder sibling order deterministically.
- `page:archive {pageId,archived}`: archive/restore subtree, retain all content.
- `block:add {pageId,block,afterId?}`: append when no anchor; stable insertion after existing anchor.
- `block:update {pageId,id,patch,expected?}`: independent-field patch, optional expected old values protect text edits.
- `block:remove {pageId,id}`: remove only that block; stale updates never resurrect it.
- `block:move {pageId,id,beforeId?}`: stable move before existing block, or end.

Keep 8 MiB project and existing op-batch limits; media bytes never enter project JSON.

`public/core/wiki.js` exports:

- `createPage(title='新页面', options={}) -> Page`
- `createBlock(type='markdown', options={}) -> Block`
- `listChildren(project,parentId=null,{archived=false}={}) -> Page[]`
- `getBreadcrumbs(project,pageId) -> Page[]` (root through current)
- `searchPages(project,query,{tag}={}) -> {page,score,excerpt}[]` (exclude archived)
- `backlinks(project,pageId) -> Page[]`
- `extractPageText(page) -> string`

## Server and media (owner: wiki_backend)

Create accepts optional `pages` and `readerPassword`. Join accepts optional `role: 'editor'|'reader'` default editor. Editor role requires editor password. Reader role accepts reader password (when set) or editor password. Return session `role`. Persist password hashes only. Old persisted records default to no reader password.

All websocket operations and media uploads are denied for readers. Snapshots and peers contain role; presence supports optional `pageId` + `blockId` in addition to the existing graph doc/cursor data. Validate presence targets. Reader role is authoritative server state.

POST `/api/projects/:id/assets?name=<filename>` uploads raw file bytes, Bearer auth, Content-Type. Return `{asset:{id,name,mime,size,url}}`. The default file limit is 100 MiB. PPT, PPTX, and modern Keynote have a 200 MB limit. MP4, MOV, MP3 and FLAC have a 6 GB limit. The project limit is 8 GiB. Allow PNG/JPEG/GIF/WebP and MP4/WebM/Ogg with signature checks. Reject SVG and HTML. Store under data/assets/projectId safely. Stream upload and GET, with HEAD and a single Range (206/416) for videos. Publish through an atomic rename and clean up failed writes. Keep video bytes out of WebSocket messages.

GET `/api/projects/:id/assets` lists `{assets:[...]}` with Bearer auth. GET/HEAD `/api/projects/:id/assets/:assetId` supports Bearer or project-path-scoped HttpOnly SameSite=Strict media session cookie set on create/join (no token URLs). Cookie Path `/api/projects/:id/assets`, 24h max, Secure for HTTPS. Reader media access allowed. Media retrieval confirms authorization/project isolation; symlinks/traversal rejected. Add MIME for bundled GIF/MP4/WebM and CSP media-src self blob http https; img-src self data blob http https. Keep existing API origin checks.

Separate asset manifest may live beside bytes; no media delete endpoint is required this iteration. Document data-folder backup; JSON alone does not migrate binary assets. Existing media URLs must remain valid after service restart and rejoin.

## Markdown renderer (owner: wiki_render)

`public/wiki-render.js` exports:

- `renderMarkdown(source,{pages=[],prefix='md'}={}) -> {html,headings:[{id,text,level}]}`. GFM headings, paragraphs, emphasis, lists/checklists, tables, links, images, quotes, code fences. Raw HTML escaped, unsafe URLs rejected. `[[pageId|label]]` and `[[title]]` produce data-wiki-page links to `#/page/ID`; missing/ambiguous references visibly marked. Archived pages not linked.
- Mermaid fences render as `<pre class="wiki-mermaid"><code>escaped source</code></pre>` for root to render asynchronously with local Mermaid.
- `pageToMarkdown(page,project) -> string` exports headings, text, media references, native Mermaid fences, page links and layout comments. Import helpers are root-owned.
- `safeUrl(value,{image=false}={}) -> string` safe URL or empty string.

If using Marked, pin and vendor an official current stable version; own package.json/lock and scripts/vendor.mjs changes, preserve Mermaid vendor pipeline. Root updates version after task completion. Renderer must be runnable in Node tests without DOM and never execute HTML.

## Root ownership

Root owns `public/wiki.js`, `wiki.css`, `wiki-demo.js`, `index.html`, `graph.html`, v1 `app.js` bridge, `session.js`, local page-draft persistence, templates/import/export UI, media picker, packaged demo media, release/docs/package version. Use ProjectSession; preserve local draft content until server ack; capture exact base field values for conflict detection. No implementation agent edits root-owned files.

Browser QA only through managed Sites preview and cua_repl. Actual API and WebSocket integration tests may start isolated localhost services directly. All agents share this checkout and commit only their own files. Do not modify or remove another agent's changes.
