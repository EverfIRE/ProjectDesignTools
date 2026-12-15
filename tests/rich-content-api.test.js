import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { createBlock, createPage } from '../public/core/wiki.js';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { importSpreadsheet } from '../public/spreadsheet-io.js';

const password = 'spreadsheet-editor-password';
const readerPassword = 'spreadsheet-reader-password';
const blockRef = { pageId: 'p_sheet', blockId: 'b_sheet' };
async function harness(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'wenshu-rich-api-'));
  const publicDir = path.join(root, 'public');
  await mkdir(publicDir);
  await writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Table API</title>');
  const app = await createApp({ dataDir: path.join(root, 'data'), publicDir });
  const sockets = new Set();
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${app.port}`;
  const request = async (route, { body, token, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const response = await fetch(`${url}${route}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  };
  const workbook = createWorkbook();
  workbook.sheets[0].cells = {
    A1: { value: 10 }, B1: { value: 20 }, C1: { value: null, formula: '=SUM(A1:B1)', numberFormat: '0.00' },
    D1: { value: null, formula: '=UNSUPPORTED_CUSTOM(7)', cachedValue: 77 },
    A2: { value: '采购清单', style: { bold: true, fillColor: '#F1D26D' } },
  };
  const page = createPage('表格页面', { id: 'p_sheet', blocks: [createBlock('spreadsheet', { id: 'b_sheet', workbook }), createBlock('plot', { id: 'b_plot' })] });
  const created = await request('/api/projects', { body: { name: '表格接口测试', password, readerPassword, nickname: '表格编辑者', pages: [page] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const session = created.data;
  const base = `/api/v1/projects/${session.project.id}`;
  const reader = await request(`${base}/join`, { body: { password: readerPassword, nickname: '表格读者', role: 'reader' } });
  assert.equal(reader.status, 200, JSON.stringify(reader.data));
  const api = (route = '', options = {}) => request(`${base}${route}`, { token: session.token, ...options });
  const raw = (route, { bytes, body, token = session.token, method = 'POST' } = {}) => fetch(`${url}${base}${route}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' },
    body: bytes ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const connect = async () => {
    const socket = new WebSocket(`${url.replace('http:', 'ws:')}/ws`, { origin: url });
    sockets.add(socket);
    const messages = [], waiters = [];
    socket.on('message', raw => {
      const message = JSON.parse(raw), index = waiters.findIndex(item => item.type === message.type);
      if (index < 0) messages.push(message); else waiters.splice(index, 1)[0].resolve(message);
    });
    socket.on('error', () => {});
    const next = type => {
      const index = messages.findIndex(item => item.type === type);
      if (index >= 0) return Promise.resolve(messages.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error(`Missing ${type} broadcast`)), 3000);
        waiters.push({ type, resolve: value => { clearTimeout(timer); resolve(value); } });
      });
    };
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'hello', projectId: session.project.id, token: reader.data.token, clientId: reader.data.clientId }));
    await next('snapshot');
    return { next };
  };
  return { api, raw, session, reader: reader.data, workbook, connect };
}

test('spreadsheet HTTP parses an independent XLSX and exports real XLSX/CSV for a reader without saving', { timeout: 30000 }, async t => {
  const h = await harness(t), before = (await h.api()).data.project;
  const bytes = await readFile(new URL('./fixtures/spreadsheet/independent.xlsx', import.meta.url));
  const parsedResponse = await h.raw('/spreadsheets/parse?filename=independent.xlsx', { bytes, token: h.reader.token });
  assert.equal(parsedResponse.status, 200);
  const parsed = await parsedResponse.json();
  assert.equal(parsed.revision, 0);
  assert.deepEqual(parsed.workbook.sheets.map(sheet => sheet.name), ['采购清单', '说明 表']);
  assert.equal(parsed.workbook.sheets[0].cells.D2.formula, '=B2*C2');
  assert.equal(parsed.workbook.sheets[0].cells.A1.style.bold, true);
  assert.ok(parsed.warnings.length > 0, 'unsupported Excel features must be reported');

  const output = await h.raw('/spreadsheets/export', { body: { workbook: parsed.workbook, format: 'xlsx' }, token: h.reader.token });
  assert.equal(output.status, 200);
  assert.match(output.headers.get('content-type'), /spreadsheetml.sheet/);
  assert.equal(output.headers.get('x-wenshu-revision'), '0');
  const exported = new Uint8Array(await output.arrayBuffer());
  assert.deepEqual([...exported.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const roundtrip = await importSpreadsheet(exported, { name: 'export.xlsx' });
  assert.deepEqual(roundtrip.workbook.sheets.map(sheet => sheet.name), ['采购清单', '说明 表']);
  assert.equal(roundtrip.workbook.sheets[0].cells.D2.formula, '=B2*C2');
  assert.equal(roundtrip.workbook.sheets[0].cells.A1.style.fillColor, '#F1D26D');
  assert.deepEqual(roundtrip.workbook.sheets[0].merges, parsed.workbook.sheets[0].merges);

  const csv = await h.raw('/spreadsheets/export', { body: { ...blockRef, format: 'csv' }, token: h.reader.token });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(await csv.text(), /10,20,30\.00/);
  assert.deepEqual((await h.api()).data.project, before);
});

test('reader evaluation preserves stored data and explicitly reports unsupported cached formulas', { timeout: 30000 }, async t => {
  const h = await harness(t), before = (await h.api()).data.project;
  const result = await h.api('/spreadsheets/evaluate', { body: { ...blockRef, cells: ['C1', 'D1'] }, token: h.reader.token });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.persisted, false);
  assert.equal(result.data.cells[0].value, 30);
  assert.equal(result.data.cells[0].text, '30.00');
  assert.equal(result.data.cells[1].cached, 77);
  assert.equal(result.data.cells[1].error, '#NAME?');
  assert.equal(result.data.cells[1].text, '77');
  assert.match(result.data.cells[1].warning, /未重算|缓存/);

  const workbook = structuredClone(h.workbook);
  workbook.sheets[0].cells.A1.value = 99;
  const preview = await h.api('/spreadsheets/evaluate', { body: { workbook, cells: ['C1'] }, token: h.reader.token });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.cells[0].value, 119);
  assert.equal(preview.data.persisted, false);
  const plot = await h.api('/plots/evaluate', { body: { pageId: 'p_sheet', blockId: 'b_plot', parameters: { a: 2 } }, token: h.reader.token });
  assert.equal(plot.status, 200, JSON.stringify(plot.data));
  assert.equal(plot.data.persisted, false);
  assert.deepEqual((await h.api()).data.project, before);
  assert.equal((await h.api('/spreadsheets/evaluate', { body: blockRef, token: undefined })).status, 401);
});

test('malformed spreadsheet files, models, ranges and plot parameters return client errors', { timeout: 30000 }, async t => {
  const h = await harness(t);
  for (const [name, bytes] of [['broken.xlsx', Buffer.from('not an Excel file')], ['empty.xlsx', Buffer.alloc(0)], ['bad.csv', Buffer.from([0, 1, 2])], ['unsupported.zip', Buffer.from('text')]]) {
    const response = await h.raw(`/spreadsheets/parse?filename=${name}`, { bytes });
    assert.equal(response.status, 400, `${name}: ${await response.text()}`);
  }
  assert.equal((await h.raw('/spreadsheets/parse', { bytes: Buffer.from('a,b') })).status, 400);
  for (const body of [
    { workbook: {} }, { workbook: null }, { workbook: { ...h.workbook, version: 99 } },
    { ...blockRef, cells: null }, { ...blockRef, cells: ['A9999'] }, { ...blockRef, cells: ['a1'] },
    { ...blockRef, cells: ['$A$1'] }, { ...blockRef, cells: Array(501).fill('A1') },
    { ...blockRef, sheetId: null }, { ...blockRef, extra: true },
  ]) {
    const result = await h.api('/spreadsheets/evaluate', { body });
    assert.equal(result.status, 400, JSON.stringify({ body, result }));
  }
  assert.equal((await h.api('/spreadsheets/evaluate', { body: { ...blockRef, sheetId: 'missing' } })).status, 404);
  assert.equal((await h.api('/spreadsheets/evaluate', { body: { ...blockRef, blockId: 'missing' } })).status, 404);
  for (const format of ['et', 'pdf']) assert.equal((await h.api('/spreadsheets/export', { body: { ...blockRef, format } })).status, 400);
  assert.equal((await h.api('/spreadsheets/export', { body: { ...blockRef, format: 'csv', sheetId: 'missing' } })).status, 404);
  for (const body of [{ plot: null }, { plot: { version: 99 } }, { pageId: 'p_sheet', blockId: 'b_plot', parameters: { a: 'invalid' } }]) {
    assert.equal((await h.api('/plots/evaluate', { body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await h.api('/spreadsheets/evaluate', { method: 'GET' })).status, 405);
  assert.equal((await h.api()).data.revision, 0);
});

test('spreadsheet.edit previews, saves once, broadcasts over LAN and rejects reader or stale writes', { timeout: 30000 }, async t => {
  const h = await harness(t), peer = await h.connect();
  const payload = { requestId: 'sheet_edit_1', expectedRevision: 0, action: 'spreadsheet.edit', args: { ...blockRef, edit: { kind: 'cells', cells: [{ address: 'A1', input: '42' }, { address: 'B2', input: '=C1*2' }] } } };
  const preview = await h.api('/actions', { body: { ...payload, dryRun: true } });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.dryRun, true);
  assert.equal((await h.api()).data.revision, 0);
  const saved = await h.api('/actions', { body: payload });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.revision, 1);
  assert.equal(saved.data.applied, true);
  const sheet = saved.data.project.pages[0].blocks[0].workbook.sheets[0];
  assert.equal(sheet.cells.A1.value, 42);
  assert.equal(sheet.cells.B2.formula, '=C1*2');
  assert.equal(saved.data.project.pages[0].updatedBy, '表格编辑者');
  const update = await peer.next('update');
  assert.equal(update.project.revision, 1);
  assert.equal(update.project.pages[0].blocks[0].workbook.sheets[0].cells.A1.value, 42);
  const retry = await h.api('/actions', { body: payload });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.deduplicated, true);
  assert.equal(retry.data.revision, 1);
  const stale = await h.api('/actions', { body: { ...payload, requestId: 'stale_sheet_edit' } });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, 'STALE_REVISION');
  const reader = await h.api('/actions', { body: { ...payload, requestId: 'reader_sheet_edit', expectedRevision: 1 }, token: h.reader.token });
  assert.equal(reader.status, 403);
  assert.equal(reader.data.code, 'READ_ONLY');
  const invalid = await h.api('/actions', { body: { ...payload, requestId: 'invalid_sheet_edit', expectedRevision: 1, args: { ...blockRef, edit: { kind: 'sheet.remove' } } } });
  assert.equal(invalid.status, 400, JSON.stringify(invalid.data));
  const evaluation = await h.api('/spreadsheets/evaluate', { body: { ...blockRef, cells: ['C1', 'B2'] }, token: h.reader.token });
  assert.deepEqual(evaluation.data.cells.map(cell => cell.value), [62, 124]);
  assert.equal((await h.api()).data.revision, 1);
});
