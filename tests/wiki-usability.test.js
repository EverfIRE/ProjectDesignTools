import test from 'node:test';
import assert from 'node:assert/strict';
import { renderArticle } from '../public/wiki-editor.js';
import { createPage } from '../public/core/wiki.js';
import { createDefaultHome } from '../public/core/home.js';
import { beginHomeDraft, changeHomeDraft, prepareHomeSave } from '../public/wiki-home-drafts.js';

const preview = await import('../public/wiki-preview.js').catch(() => ({}));
const access = await import('../public/wiki-access.js').catch(() => ({}));

test('a wide diagram fits entirely in the preview even below the old 15 percent zoom limit', () => {
  assert.equal(typeof preview.fitDiagram, 'function');
  const view = preview.fitDiagram({ width: 18000, height: 6000 }, { width: 1200, height: 720 });
  assert.ok(view.scale > 0 && view.scale < 0.15);
  assert.ok(view.x >= 24 && view.y >= 24);
  assert.ok(view.x + 18000 * view.scale <= 1176);
  assert.ok(view.y + 6000 * view.scale <= 696);
});

test('preview zoom preserves the diagram point underneath the cursor', () => {
  assert.equal(typeof preview.zoomDiagram, 'function');
  const before = { x: -120, y: 35, scale: 0.3 }, pointer = { x: 450, y: 280 };
  const after = preview.zoomDiagram(before, 1.5, pointer);
  assert.ok(Math.abs((pointer.x - before.x) / before.scale - (pointer.x - after.x) / after.scale) < 1e-8);
  assert.ok(Math.abs((pointer.y - before.y) / before.scale - (pointer.y - after.y) / after.scale) < 1e-8);
});

test('reading a saved page keeps an explicit edit entry available', () => {
  const page = createPage('已创建的资料');
  const html = renderArticle(page, { pages: [page], documents: [] }, { editing: false, editAction: 'edit' }).html;
  assert.match(html, /data-action="edit-page"/);
  assert.match(html, /编辑此页/);
});

test('reader and expired sessions must authenticate before entering edit mode', () => {
  assert.equal(typeof access.pageEditAction, 'function');
  assert.equal(access.pageEditAction({ role: 'reader', writable: false }), 'authenticate');
  assert.equal(access.pageEditAction({ role: 'editor', writable: false, blocked: true }), 'authenticate');
  assert.equal(access.pageEditAction({ role: 'editor', writable: false, ready: false }), 'wait');
  assert.equal(access.pageEditAction({ role: 'editor', writable: true }), 'edit');
});

test('whole-project downloads require server acknowledgements and reject conflicting local drafts', () => {
  assert.equal(typeof access.backupReadiness, 'function');
  const session = { isShared: true, ready: true, status: 'synced', pending: [], inflight: null };
  assert.equal(access.backupReadiness(session, {}), 'ready');
  assert.equal(access.backupReadiness({ ...session, pending: [{ opId: 'x' }] }, {}), 'waiting');
  assert.equal(access.backupReadiness(session, { text: { value: 'unsent' } }), 'waiting');
  assert.equal(access.backupReadiness(session, { text: { conflict: true } }), 'conflict');
  assert.equal(access.backupReadiness({ ...session, status: 'reconnecting' }, {}), 'offline');
  assert.equal(access.backupReadiness({ ...session, blocked: true }, {}), 'expired');
  assert.equal(access.backupReadiness({ ...session, isShared: false }, {}), 'local');
});

test('backup readiness checks home conflicts and unsaved changes before accepting a synced session', () => {
  const session = { isShared: true, ready: true, status: 'synced', pending: [], inflight: null };
  const draft = beginHomeDraft('project', createDefaultHome());
  assert.equal(access.backupReadiness(session, {}, draft), 'ready');
  const changed = changeHomeDraft(draft, { ...draft.value, title: '尚未保存的首页' });
  assert.equal(access.backupReadiness(session, {}, changed), 'home-unsaved');
  assert.equal(access.backupReadiness(session, {}, { ...draft, conflict: true }), 'home-conflict');
  assert.equal(access.backupReadiness(session, { article: { conflict: true } }, { ...changed, conflict: true }), 'home-conflict');
  assert.equal(access.backupReadiness(session, {}, prepareHomeSave(changed).draft), 'waiting');
  assert.equal(access.backupReadiness({ ...session, status: 'reconnecting' }, {}, prepareHomeSave(changed).draft), 'offline');
});

test('restoring a shared session must not present a local cached project as server content', () => {
  assert.equal(typeof access.hasProjectSnapshot, 'function');
  assert.equal(access.hasProjectSnapshot({ isShared: true, room: { projectId: 'P_remote' }, project: { id: 'local' } }), false);
  assert.equal(access.hasProjectSnapshot({ isShared: true, room: { projectId: 'P_remote' }, project: { id: 'P_remote' } }), true);
  assert.equal(access.hasProjectSnapshot({ isShared: false, project: { id: 'local' } }), true);
});
