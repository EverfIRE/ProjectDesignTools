import test from 'node:test';
import assert from 'node:assert/strict';

test('the grant panel presents current permissions and expiry without interpreting client names as HTML', async () => {
  const {renderProjectAiDelegations} = await import('../public/project-ai-access-ui.js');
  const html = renderProjectAiDelegations([{
    id: 'ai_' + 'c'.repeat(32), client: '<img src=x onerror=alert(1)>',
    scope: 'project:read project:edit', expiresAt: '2026-12-10T01:08:00.000Z',
  }]);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /可编辑/);
  assert.match(html, /2026-12-10T01:08:00.000Z/);
  assert.match(html, /data-revoke-ai-grant="ai_c{32}"/);
  assert.match(renderProjectAiDelegations([]), /暂无有效授权/);
});
