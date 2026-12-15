import test from 'node:test';
import assert from 'node:assert/strict';
import { displayValue, renderSmartBody } from '../public/smart-document-render.js';
import { smartEmailSuggestions } from '../public/smart-document-email.js';

const field = { id: 'mail', title: '邮箱', type: 'email' };
const document = { version: 1, activeTableId: 'people', tables: [{ id: 'people', title: '人员', fields: [field],
  records: [{ id: 'alice', values: { mail: 'alice+tag@example.com' } }],
  views: [{ id: 'grid', title: '表格', type: 'grid' }, { id: 'form', title: '表单', type: 'form' }],
}] };

test('email displays a direct compose link and preserves the existing saved string', () => {
  for (const context of [{ preview: true }, { editable: true }]) {
    const { html, projection } = renderSmartBody(document, context);
    assert.match(html, /<a[^>]+href="mailto:alice%2Btag@example\.com"[^>]*>alice\+tag@example\.com<\/a>/);
    assert.equal(projection.records[0].values.mail, document.tables[0].records[0].values.mail);
  }
  const form = renderSmartBody(document, { editable: true, viewId: 'form' }).html;
  assert.match(form, /<input[^>]+type="email"[^>]+data-form-field="mail"/);
});

test('compose links percent-encode address metadata delimiters and do not link malformed stored emails', () => {
  assert.match(displayValue(field, 'user?cc=other@example.com'), /href="mailto:user%3Fcc%3Dother@example\.com"/);
  assert.doesNotMatch(displayValue(field, 'old@example.com?bcc=bad.example'), /href=/);
  assert.doesNotMatch(displayValue(field, 'a,b@example.com'), /href=/);
  assert.match(displayValue(field, '<bogus>'), /&lt;bogus&gt;/);
});

test('email suggestions preserve the mailbox and offer the three documented domains', () => {
  assert.deepEqual(smartEmailSuggestions('a+lab'), ['a+lab@qq.com', 'a+lab@163.com', 'a+lab@139.com']);
  assert.deepEqual(smartEmailSuggestions('a@1'), ['a@163.com', 'a@139.com']);
  for (const input of ['', 'a,b', 'a b', 'a@qq.com', 'a@example.com', 'a@@q']) assert.deepEqual(smartEmailSuggestions(input), []);
});
