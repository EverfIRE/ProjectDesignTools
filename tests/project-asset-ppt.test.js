import test from 'node:test';
import assert from 'node:assert/strict';
import { CFB } from '../public/vendor/spreadsheet/xlsx.mjs';
import { isLegacyPresentationBytes, readLegacyPresentation } from '../public/core/project-asset-ppt.js';
import { makeLegacyPptFixture } from './helpers/legacy-ppt-fixture.js';

function rewritePpt(update) {
  const container = CFB.read(makeLegacyPptFixture(), { type: 'buffer' });
  update(CFB.find(container, 'Current User').content, CFB.find(container, 'PowerPoint Document').content);
  return CFB.write(container, { type: 'buffer' });
}

test('legacy PPT preview follows live slide order, compressed and Unicode text, and shape anchors', () => {
  const fixture = makeLegacyPptFixture();
  assert.equal(isLegacyPresentationBytes(fixture), true);
  assert.deepEqual(readLegacyPresentation(fixture), {
    width: 5760,
    height: 4320,
    slides: [
      { paragraphs: [
        { role: 'title', text: '旧版采购计划', left: 480, top: 360, width: 4800, height: 840 },
        { role: 'body', text: '<b>正文</b>' },
      ] },
      { paragraphs: [
        { role: 'title', text: '随后交付' },
        { role: 'body', text: 'Résumé reçu' },
      ] },
    ],
  });
  assert.throws(() => readLegacyPresentation(fixture, { maxSlides: 1 }), /页数/);
  const signal = AbortSignal.abort();
  assert.throws(() => readLegacyPresentation(fixture, { signal }), { name: 'AbortError' });
});

test('legacy PPT validation rejects encryption, VBA macros, broken edit chains, and out-of-bounds records', () => {
  const encrypted = rewritePpt(user => user.writeUInt32LE(0xf3d1c4df, 12));
  assert.equal(isLegacyPresentationBytes(encrypted), false);
  assert.throws(() => readLegacyPresentation(encrypted), /加密/);

  const macroDeck = makeLegacyPptFixture({ hasMacros: true });
  assert.equal(isLegacyPresentationBytes(macroDeck), false);
  assert.throws(() => readLegacyPresentation(macroDeck), /VBA/);

  const brokenChain = rewritePpt((user, document) => {
    const latestEdit = user.readUInt32LE(16);
    document.writeUInt32LE(latestEdit, latestEdit + 16);
  });
  assert.equal(isLegacyPresentationBytes(brokenChain), false);

  const overlongRecord = rewritePpt((_, document) => document.writeUInt32LE(document.length, 4));
  assert.equal(isLegacyPresentationBytes(overlongRecord), false);
});
