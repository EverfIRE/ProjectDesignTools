/** Deterministic CPU microbenchmark; deliberately excludes DOM, network and Mermaid layout. */
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createBlock, createPage, searchPages, backlinks } from '../public/core/wiki.js';
import { renderMarkdown } from '../public/wiki-render.js';
import * as baseline from './fixtures/wiki-v1.3-baseline.mjs';

const workload = process.argv.find(arg => arg.startsWith('--workload='))?.split('=')[1];
const samples = Number(process.env.WIKI_BENCH_SAMPLES || 5);
const sampleIndex = Number(process.argv.find(arg => arg.startsWith('--sample='))?.split('=')[1] || 0);
const warmRepeats = 3;
const pages = Array.from({ length: 500 }, (_, index) => createPage(`资料 ${index} ${index % 20 === 0 ? '部署手册' : '项目记录'}`, {
  id: `page_${index}`, order: index % 17, tags: ['项目', index % 3 === 0 ? '运维' : '产品'],
  summary: `第 ${index} 份说明`, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: `2025-01-${String(index % 28 + 1).padStart(2, '0')}T00:00:00.000Z`,
  blocks: Array.from({ length: 4 }, (_, blockIndex) => createBlock(blockIndex === 3 ? 'callout' : 'markdown', {
    id: `block_${index}_${blockIndex}`,
    content: `## 章节 ${index}-${blockIndex}\n\n${'项目工作记录：保持资料完整，说明、流程、协作与发布检查。ＡＰＩ ㍿。 '.repeat(9)}\n\n参见 [[page_${(index + blockIndex + 1) % 500}]] 和 [[资料 ${index} ${index % 20 === 0 ? '部署手册' : '项目记录'}]]。\n\n- [x] 核对来源\n- 记录 **结果** 与 [说明](https://example.com)\n\n\`[[page_1]]\`\n\n${index % 11 === 0 ? '目标命中：部署完成。' : '等待下一阶段。'}`,
    caption: blockIndex === 2 ? `媒体说明 ${index}` : '',
  })),
}));
const project = { id: 'benchmark_wiki', pages, documents: [] };
const current = { searchPages, backlinks, renderMarkdown };
const tasks = {
  firstSearch: (api, data) => api.searchPages(data, '目标命中').map(hit => [hit.page.id, hit.score, hit.excerpt]),
  search: (api, data) => ['部', '部署', '目标命中', 'api', '不存在'].map(query => api.searchPages(data, query).map(hit => [hit.page.id, hit.score, hit.excerpt])),
  backlinks: (api, data) => ['page_1', 'page_87', 'page_249', 'page_499'].map(id => api.backlinks(data, id).map(page => page.id)),
  markdown: (api, data) => data.pages.slice(0, 25).flatMap(page => page.blocks.map(block => api.renderMarkdown(block.content, { pages: data.pages, prefix: `${page.id}-${block.id}` }))),
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

if (workload) {
  const run = tasks[workload];
  if (!run) throw new Error(`Unknown workload: ${workload}`);
  // Warm the functions/JIT on identical data before measuring an uncached copy.
  const engines = { baseline, current }, names = sampleIndex % 2 ? ['current', 'baseline'] : ['baseline', 'current'];
  for (const name of names) run(engines[name], project);
  const data = structuredClone(project), records = { baseline: { warmMs: [] }, current: { warmMs: [] } };
  let checksum;
  const measure = (name, phase) => {
    const begin = performance.now(), value = run(engines[name], data), elapsed = performance.now() - begin;
    const output = digest(value);
    if (checksum && output !== checksum) throw new Error(`${name} ${phase} output differs from the reference`);
    checksum = output;
    if (phase === 'cold') records[name].coldMs = elapsed;
    else records[name].warmMs.push(elapsed);
  };
  for (const name of names) measure(name, 'cold');
  for (let repeat = 0; repeat < warmRepeats; repeat++) {
    // Alternate order within each process as well as between fresh processes.
    for (const name of repeat % 2 ? [...names].reverse() : names) measure(name, 'warm');
  }
  console.log(JSON.stringify({ ...records, checksum }));
} else {
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const report = {
    runtime: process.version, platform: `${process.platform}/${process.arch}`, samples, warmRepeats,
    fixture: { pages: pages.length, blocks: pages.reduce((sum, page) => sum + page.blocks.length, 0), jsonBytes: Buffer.byteLength(JSON.stringify(project)), sha256: digest(project) },
    batches: { firstSearch: '1 query, including every matching result and excerpt', search: '5 consecutive queries, including all results and excerpts', backlinks: '4 target pages across the full project', markdown: '100 complete Markdown blocks and heading arrays' },
    units: 'Milliseconds of Node.js CPU-path wall time, baseline/current alternated in the same process. Full-data JIT warm-up precedes a fresh uncached copy (cold), then repeats of that copy (warm). Not browser interaction latency.',
    workloads: {},
  };
  for (const name of Object.keys(tasks)) {
    const records = [];
    for (let sample = 0; sample < samples; sample++) {
      const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), `--workload=${name}`, `--sample=${sample}`], { encoding: 'utf8' });
      if (child.status !== 0) throw new Error(child.stderr || `Benchmark child exited ${child.status}`);
      records.push(JSON.parse(child.stdout));
    }
    if (new Set(records.map(record => record.checksum)).size !== 1) throw new Error('Benchmark outputs differ across fresh processes');
    const times = engine => ({ coldMedianMs: median(records.map(record => record[engine].coldMs)), warmMedianMs: median(records.flatMap(record => record[engine].warmMs)) });
    const before = times('baseline'), after = times('current');
    report.workloads[name] = { baseline: before, current: after, warmSpeedup: before.warmMedianMs / after.warmMedianMs, checksum: records[0].checksum };
  }
  console.log(JSON.stringify(report, null, 2));
}
