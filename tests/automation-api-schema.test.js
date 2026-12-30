import test from 'node:test';
import assert from 'node:assert/strict';
import { getAutomationSchema, getOpenAPI } from '../server/automation-api.js';

const base = '/api/v1/projects/{projectId}';
const schemaRef = name => `#/components/schemas/${name}`;
const jsonBody = operation => operation.requestBody.content['application/json'].schema;
const jsonResult = (operation, status = 200) => operation.responses[status].content['application/json'].schema;

test('board pages and visual media share one contract across resource creation and guarded updates', () => {
  const schemas = getAutomationSchema().$defs;
  assert.ok(schemas.Page.properties.kind.enum.includes('board'));
  assert.ok(schemas.ResourceExpected.properties.type.enum.includes('visualBoard'));
  const board = schemas.Resource.oneOf.find(entry => entry.properties.type.const === 'visualBoard').properties.board;
  assert.deepEqual(schemas.ResourcePatch.properties.board, board);
  assert.deepEqual(schemas.ResourceExpected.properties.board, board);
  assert.ok(board.properties.elements.items.oneOf.some(type => type.properties.kind.const === 'media'));
  assert.ok(board.properties.elements.items.oneOf.every(type=>type.properties.tags.maxItems===12));
  const query=getOpenAPI().paths[`${base}/boards/query`].post;
  assert.equal(jsonBody(query).$ref,schemaRef('BoardQuery'));
  assert.deepEqual(jsonResult(query).properties.elements.items.oneOf.map(item=>item.$ref || item.properties.kind.const),
    [schemaRef('ResourcePatch/properties/board/properties/elements/items'),'stroke']);
});

test('OpenAPI publishes executable creation, join and import request/response contracts and import-token security', () => {
  const spec = getOpenAPI('1.5.0'), p = spec.paths, d = spec.components.schemas;
  assert.deepEqual(jsonBody(p['/api/v1/projects'].post), { $ref: schemaRef('CreateProjectRequest') });
  assert.deepEqual(jsonResult(p['/api/v1/projects'].post, 201), { $ref: schemaRef('SessionResponse') });
  assert.deepEqual(p['/api/v1/projects'].post.security, []);
  assert.deepEqual(d.CreateProjectRequest.required, ['name']);
  assert.equal(d.CreateProjectRequest.properties.password.minLength, 6);
  assert.deepEqual(jsonBody(p[`${base}/join`].post), { $ref: schemaRef('JoinProjectRequest') });
  assert.deepEqual(jsonResult(p[`${base}/join`].post), { $ref: schemaRef('SessionResponse') });
  assert.equal(spec.components.securitySchemes.importSession.scheme, 'bearer');
  for (const [route, method] of [['/api/v1/project-imports/{importId}', 'get'], ['/api/v1/project-imports/{importId}', 'delete'], ['/api/v1/project-imports/{importId}/commit', 'post']]) {
    assert.deepEqual(p[route][method].security, [{ importSession: [] }]);
    assert.equal(p[route][method].parameters.find(item => item.name === 'importId').schema.pattern, '^i_[a-f0-9]{32}$');
  }
  assert.deepEqual(jsonBody(p['/api/v1/project-imports/{importId}/commit'].post), { $ref: schemaRef('ImportCommitRequest') });
  assert.deepEqual(jsonResult(p['/api/v1/project-imports/{importId}/commit'].post, 201), { $ref: schemaRef('SessionResponse') });
});

test('access contracts describe explicit open creation, safe policy discovery and revision-guarded updates', () => {
  const spec = getOpenAPI(), p = spec.paths, d = spec.components.schemas;
  assert.deepEqual(d.ProjectAccess.properties.mode.enum, ['protected', 'public-read', 'open','wps']);
  assert.deepEqual(Object.keys(d.ProjectAccess.properties), ['discoverable', 'mode', 'hasEditorPassword', 'hasReaderPassword','canManageAccess','canDeleteProject','isOwner','canDownload','permission','pagePermissions']);
  for(const request of [d.CreateProjectRequest,d.UpdateProjectAccessRequest]){
    assert.equal(request.properties.wpsMembers,undefined);
    assert.equal(request.properties.wpsGroups,undefined);
  }
  assert.equal(p['/api/projects/{projectId}/wps-access-directory'],undefined);
  assert.equal(d.CreateProjectRequest.properties.accessMode.default, 'protected');
  assert.deepEqual(d.CreateProjectRequest.allOf, [{ if: { properties: { accessMode: { enum: ['open','wps'] } }, required: ['accessMode'] }, else: { required: ['password'] } }]);
  assert.deepEqual(d.JoinProjectRequest.required, []);
  assert.equal(d.JoinProjectRequest.properties.role.default, undefined);
  assert.match(d.JoinProjectRequest.properties.role.description, /public-read/);
  assert.deepEqual(d.SessionResponse.properties.access, { $ref: schemaRef('ProjectAccess') });
  assert.deepEqual(d.ImportCommitRequest.oneOf[0].required, ['name']);
  assert.deepEqual(d.ImportCommitRequest.oneOf[0].allOf, d.CreateProjectRequest.allOf);
  assert.deepEqual(p[`${base}/access`].get.security, []);
  assert.deepEqual(jsonResult(p[`${base}/access`].get).properties.access, { $ref: schemaRef('ProjectAccess') });
  assert.deepEqual(p[`${base}/access`].put.security, [{ projectSession: [] }]);
  assert.deepEqual(jsonBody(p[`${base}/access`].put), { $ref: schemaRef('UpdateProjectAccessRequest') });
  assert.deepEqual(d.UpdateProjectAccessRequest.required, ['expectedRevision', 'accessMode']);
  assert.deepEqual(jsonResult(p[`${base}/access`].put), { $ref: schemaRef('SessionResponse') });
  assert.deepEqual(jsonResult(p['/api/v1/workspace'].get).properties.projects.items.properties.access, { $ref: schemaRef('ProjectAccess') });
  assert.match(spec.components.securitySchemes.projectSession.description, /access policy/i);
});

test('OpenAPI describes binary uploads/downloads, optional render viewport dimensions and typed read envelopes', () => {
  const spec = getOpenAPI(), p = spec.paths, d = spec.components.schemas;
  const upload = p[`${base}/assets`].post;
  assert.equal(upload.requestBody.content['application/octet-stream'].schema.format, 'binary');
  assert.ok(upload.requestBody.content['image/png']);
  assert.ok(upload.parameters.some(item => item.in === 'header' && item.name === 'X-File-Name'));
  assert.deepEqual(jsonResult(upload, 201).properties.asset, { $ref: schemaRef('MediaAsset') });
  assert.equal(p['/api/v1/project-imports'].post.requestBody.content['application/zip'].schema.format, 'binary');
  assert.ok(p['/api/v1/project-imports'].post.responses[201]);
  assert.equal(p[`${base}/export`].get.responses[200].content['application/zip'].schema.format, 'binary');
  assert.deepEqual(p[`${base}/export`].get.security, [{ projectSession: [] }, { downloadTicket: [] }]);
  assert.equal(p[`${base}/render/screenshot.png`].post.responses[200].content['image/png'].schema.format, 'binary');
  assert.ok(p[`${base}/assets/{assetId}`].get.responses[206]);
  assert.equal(p[`${base}/assets/{assetId}`].head.responses[200].content, undefined);
  assert.deepEqual(d.RenderRequest.properties.viewport.required, []);
  assert.equal(d.RenderRequest.properties.viewport.properties.width.default, 1280);
  assert.deepEqual(jsonResult(p[base].get).properties.project, { $ref: schemaRef('Project') });
  assert.deepEqual(jsonResult(p[`${base}/pages`].get).properties.pages.items, { $ref: schemaRef('Page') });
  assert.deepEqual(jsonResult(p[`${base}/render/screenshot`].post), { $ref: schemaRef('ScreenshotResponse') });
  assert.equal(d.MutationResponse.properties.project.$ref, schemaRef('Project'));
  assert.ok(d.MutationResponse.required.includes('dryRun'));
});

test('every schema reference resolves in both JSON Schema and OpenAPI and every route has operationId', () => {
  const schema = getAutomationSchema(), spec = getOpenAPI();
  function check(root, value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.$ref === 'string') {
      assert.ok(value.$ref.startsWith('#/'));
      const resolved = value.$ref.slice(2).split('/').reduce((node, key) => node?.[key], root);
      assert.ok(resolved, `Unresolved reference ${value.$ref}`);
    }
    for (const child of Object.values(value)) check(root, child);
  }
  check(schema, schema); check(spec, spec);
  const ids = Object.values(spec.paths).flatMap(route => Object.values(route).map(operation => operation.operationId));
  assert.ok(ids.every(Boolean)); assert.equal(new Set(ids).size, ids.length);
});


test('permanent deletion requires an operation revision and discoverable typed actions',()=>{
  const defs=getAutomationSchema().$defs;
  for(const [kind,fields] of [['page:purge',['kind','pageId','expectedRevision']],['trash:empty',['kind','expectedRevision']]]){
    const operation=defs.Operation.oneOf.find(item=>item.properties.kind.const===kind);
    assert.ok(operation,kind);assert.deepEqual(operation.required,fields);assert.equal(operation.properties.expectedRevision.type,'integer');assert.equal(operation.properties.expectedRevision.minimum,0);
  }
  const purge=defs.ActionRequest.oneOf.find(item=>item.properties.action.const==='page.purge');
  const empty=defs.ActionRequest.oneOf.find(item=>item.properties.action.const==='trash.empty');
  assert.ok(purge);assert.ok(empty);assert.ok(purge.required.includes('expectedRevision'));assert.ok(empty.required.includes('expectedRevision'));
  assert.deepEqual(purge.properties.args.required,['pageId']);assert.equal(empty.properties.args.additionalProperties,false);
  for(const name of ['Block','BlockPatch']){
    const viewId=defs[name].properties.viewId;assert.ok(viewId);assert.ok(viewId.anyOf.some(option=>option.const===''));assert.ok(viewId.anyOf.some(option=>option.type==='string'&&option.pattern));
    assert.equal(defs[name].required?.includes('viewId')??false,false);
  }
});

test('paragraph authors are optional read-only metadata in JSON Schema, OpenAPI and block projections',()=>{
  const spec=getOpenAPI('1.28.12');
  for(const defs of [getAutomationSchema().$defs,spec.components.schemas]){
    for(const owner of [defs.Page,defs.Home,defs.Document,...defs.Resource.oneOf]){
      const property=owner.properties.paragraphAuthors;
      assert.equal(property.readOnly,true);
      assert.ok(property.$ref.endsWith('/ParagraphAuthors'));
      assert.ok(!owner.required?.includes('paragraphAuthors'));
    }
    for(const patch of [defs.PagePatch,defs.ResourcePatch,defs.BlockPatch])
      assert.equal(patch.properties.paragraphAuthors,undefined);
  }
  for(const suffix of ['/blocks','/blocks/{blockId}']){
    const schema=jsonResult(spec.paths[base+'/pages/{pageId}'+suffix].get);
    assert.equal(schema.properties.paragraphAuthors.$ref,schemaRef('ParagraphAuthors'));
    assert.ok(!schema.required.includes('paragraphAuthors'));
  }
});
