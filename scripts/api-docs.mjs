#!/usr/bin/env node
/** Snapshot the exact runtime contracts; no extra build dependency. */
import {getProjectAutomationCatalog} from '../public/project-automation.js';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { getOpenAPI, getAutomationSchema, getOperationCatalog } from '../server/automation-api.js';
import { getActionCatalog } from '../server/automation-actions.js';
import { LIMITS } from '../public/core/operations.js';

const root = new URL('../', import.meta.url);
const { version } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const check = process.argv.includes('--check');
if (process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('Usage: node scripts/api-docs.mjs [--check]');
const files = {
  'openapi.json': getOpenAPI(version),
  'automation-schema.json': getAutomationSchema(),
  'action-catalog.json': { apiVersion: 'v1', version, actions: getActionCatalog(), browserProjectActions:getProjectAutomationCatalog(), operations: getOperationCatalog(), limits: LIMITS },
};
await mkdir(new URL('docs/api/', root), { recursive: true });
for (const [name, value] of Object.entries(files)) {
  const url = new URL(`docs/api/${name}`, root), content = JSON.stringify(value, null, 2) + '\n';
  if (check) {
    if (await readFile(url, 'utf8') !== content) throw new Error(`Contract snapshot is stale: docs/api/${name}; run npm run api:docs`);
  } else await writeFile(url, content);
  console.log(`${check ? 'Verified' : 'Generated'} docs/api/${name}`);
}
