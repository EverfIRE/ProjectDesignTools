import test from 'node:test';
import assert from 'node:assert/strict';
import { displayValue } from '../public/smart-document-render.js';

test('creator and modifier render a circular avatar fallback with an escaped readable name', () => {
  for (const type of ['createdBy', 'updatedBy']) {
    const field = { id: type, type, title: '人员' };
    const markup = displayValue(field, { id: 'member-id', name: '创建 <同事>', avatarUrl: 'https://example.test/portrait?a=1&b=2' });
    assert.match(markup, /data-contact-initial="创"/);
    assert.match(markup, /data-contact-avatar-url="https:\/\/example\.test\/portrait\?a=1&amp;b=2"/);
    assert.match(markup, /创建 &lt;同事&gt;/);
    assert.doesNotMatch(markup, /member-id|\[object Object\]|<img/);
    assert.match(displayValue(field, '旧姓名'), /旧姓名/);
    assert.match(displayValue(field, { id: 'unnamed' }), /unnamed/);
    assert.equal(displayValue(field, null), '');
  }
});

test('unusable actor avatars leave only the readable name and initial', () => {
  const field = { type: 'createdBy' };
  for (const avatarUrl of ['javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', '//example.test/x', 'https://user:pass@example.test/']) {
    const markup = displayValue(field, { id: 'member', name: '姓名', avatarUrl });
    assert.match(markup, /data-contact-initial="姓"/);
    assert.match(markup, /姓名/);
    assert.doesNotMatch(markup, /data-contact-avatar-url/);
  }
});
