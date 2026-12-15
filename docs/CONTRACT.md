# LinkWeave v1 — shared implementation contract

User goal: a Chinese web graph editor that hides graph type choices, produces portable Mermaid Markdown, and supports password protected LAN projects with genuine multi-user collaboration. Local-only deployment; no cloud account or CDN at runtime. Product name: 理线 / LinkWeave.

Runtime: Node.js >=22; browser ES modules, vanilla HTML/CSS/SVG; ws for realtime; locally bundled Mermaid 11.x. Root owns package.json, public/index.html, public/app.js, public/styles.css, public/canvas.js, public/session.js, scripts and final docs. Graph agent owns public/core/graph.js and tests/graph.test.js. Backend agent owns server/, public/core/operations.js and tests/server.test.js, tests/operations.test.js. No edits outside your ownership without coordination.

## Data

Graph: {direction:'LR'|'RL'|'TB'|'BT', nodes:Node[], edges:Edge[], groups:Group[]}
Node: {id:string,label:string,x:number,y:number,width:number,height:number,shape:'rect'|'rounded'|'diamond'|'circle'|'stadium'|'cylinder',color:'mint'|'blue'|'amber'|'rose'|'slate'|'violet'}.
Edge: {id:string,source:string,target:string,label:string,direction:'forward'|'both'|'none',style:'solid'|'dashed'|'thick'}.
Group: {id:string,label:string,nodeIds:string[],color:string} (same palette).
Document: {id:string,name:string,graph:Graph,mode:'graph'|'text',source:string}. Graph mode source is derived; text mode source is authoritative Mermaid for read-only rendered preview, editable text.
Project: {id:string,name:string,documents:Document[],revision:number,createdAt:string,updatedAt:string}.
IDs restricted to ASCII identifiers matching /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/; project join ids may be uppercase alphanumeric.

## Pure graph exports

makeId(prefix='n'): string
emptyGraph(): Graph
createNode(label='新节点',x=0,y=0,patch={}): Node
serializeMermaid(graph,{metadata=true,fenced=false}={}): string
parseMermaid(text): {graph:Graph|null,warnings:string[],unsupported:boolean,error?:string}. Safely recognize supported flowchart syntax; unsupported content returns unsupported=true and must never be silently dropped. Parses own exports exactly, including coordinates via %% linkweave metadata. Pure .md may contain one fenced graph; multiple handled by extractMermaidBlocks.
extractMermaidBlocks(text): {source:string,start:number,end:number}[]
autoLayout(graph,mode='layered'): Graph (modes layered/circle/grid; nonmutating; safe with cycles)
analyzeGraph(graph): {nodeCount:number,edgeCount:number,hasCycle:boolean,isDAG:boolean,isComplete:boolean,components:number}
createTemplate(kind): Graph (kind welcome/dag/complete/blank)
PALETTE export keyed by color: {fill,stroke,text,label}.

## Operations (shared browser/server)

applyOperations(project,ops): Project; immutable, validates structure/bounds, throws readable Error; increments NOT revision (server does). Batch atomic. Entity patches only, no full project replace. Operations:
- {kind:'node:add',docId,node}; {kind:'node:update',docId,id,patch}; {kind:'node:remove',docId,id} (cascade edges/group memberships)
- {kind:'nodes:move',docId,positions:[{id,x,y}]}
- {kind:'edge:add',docId,edge}; {kind:'edge:update',docId,id,patch}; {kind:'edge:remove',docId,id}
- {kind:'group:add',docId,group}; {kind:'group:update',docId,id,patch}; {kind:'group:remove',docId,id}
- {kind:'doc:add',document}; {kind:'doc:update',docId,patch} (name,mode,source only); {kind:'doc:remove',docId} (keep at least one)
- {kind:'graph:replace',docId,graph}; {kind:'graph:direction',docId,direction}
- {kind:'project:rename',name}
validateProject(project): Project (sanitize whitelisted content and validate full imported state).

## HTTP / realtime

POST /api/projects {name,password,nickname,documents?} -> {project,token,clientId,nickname}. Password min 6; nickname and project name bounded. Password scrypt hash only on disk. token random opaque, held server memory, project-scoped and expiry 24h.
POST /api/projects/:id/join {password,nickname} -> same.
GET /api/projects/:id with Authorization Bearer -> {project}.
GET /api/health -> {ok:true,version:'1.0.0'}.
WebSocket /ws: first {type:'hello',projectId,token,clientId}. Validate same-origin when Origin provided, no tokens in URL. Reply {type:'snapshot',project,clientId,peers:[{clientId,nickname,color,docId?,cursor?}]}.
Client {type:'op',opId,ops,baseRevision}. Server broadcast {type:'update',opId,clientId,project} only after atomic durable persistence. Dedup retransmitted opId. Operations serialized per project. graph:replace and text source replacements reject stale baseRevision; node/edge field patches can merge across independent concurrent edits. Error {type:'error',opId?,message,code?,project?}.

A WPS shared-project editor can include `contactReminders` in an `op` that saves a smart table. Each entry contains `sourceId`, `tableId`, `recordId`, `fieldId` and `recipientIds`. The server verifies the enabled field, persisted additions and eligible project members before scheduling a reminder. The initiating socket can receive `contactReminder` with `batchId`, `count` and `cancelUntil` in epoch milliseconds as part of the corresponding update. The sender can use `POST /api/projects/{projectId}/smart-notifications/cancel-contact` with `{batchId}` before that deadline.

On reconnect, the same authenticated client can recover an undoable batch through `contactReminderReceipts` in its hello snapshot. Each receipt adds the original `opId` and expires at the server deadline. The editor applies a receipt to the matching queued operation.
Client {type:'presence',docId,cursor:{x,y}|null,selection:string[]} -> peers event {type:'peers',peers:[...]}. Limit rate; heartbeat ping/pong and auth timeout. On reconnect full snapshot + pending op replay. Persist ops dedupe metadata with project if feasible.

Server export createApp({dataDir,port=0,host='127.0.0.1',publicDir?}) -> Promise<{server,port,close()}> for tests; server/index.js executable supports PORT (default 3210), HOST (default 0.0.0.0), DATA_DIR (default ./data). JSON atomic writes, project isolation, payload limits, rate limits, path traversal prevention, backups on save. Server refuses startup if an existing project cannot be parsed rather than overwriting it. Revisions monotonically increment.

## UI behavior

Three-column workspace: left projects/document navigation; center infinite graph canvas with bottom floating toolbar; right source/properties inspector. Polished warm ivory/teal tool UI. Demo workspace works locally before project creation. Browser local autosave for demo; server autosave for shared rooms. Do not pretend demo peers are real.
Pointer node dragging with live edges, connect via ports or click tool, double click blank adds node, double click node renames, selection/shift multi-select, pan/zoom/fit, copy/paste/duplicate, delete, own-operation undo/redo, layered/circle layout, complete selected subgraph, group selection. Properties labels/shapes/colors/edge arrows/styles. Editable code with explicit Apply (avoid partial destructive typing), generated code updates immediately. Mermaid standard preview lazy loads bundled renderer. Import .md/.mmd/.json; export .md/.mmd/.json/.svg; full project JSON backup. Text-only diagrams retain source exactly and offer preview without claiming draggable semantic editing.

## Tests / quality gates

Graph tests: own roundtrip unicode and punctuation, shapes/styles/arrow kinds, cycles/DAG/complete detection, deterministic safe layout cycles, unsupported syntax preserved, Markdown fenced extraction. Backend tests: create/join wrong/right passwords, auth and room isolation, two WS clients concurrent independent edits, stale whole graph replacement rejection, reconnect/dedupe, server restart persistence, invalid operation atomicity. UI browser QA through managed sites-preview and cua_repl only. Test actual add/drag/connect/import/export/source/preview/create/join. Local runtime must work with no CDN.
