import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { GraphCanvas } from '../public/canvas.js';
import { Element, installCanvasDOM } from '../tests/helpers/canvas-dom.js';

// Run from the repository: node scripts/benchmark-canvas.mjs --compare 6aa3be9
// Both revisions run the same fixtures, DOM simulation and operations, with
// alternating order after warmup. These are CPU/DOM counts, not browser FPS.
const root = fileURLToPath(new URL('..', import.meta.url));
const compareAt = process.argv.indexOf('--compare');
const reference = compareAt >= 0 ? process.argv[compareAt + 1] : null;
const variants = [{ name: 'current', Canvas: GraphCanvas }];
if (reference) {
  const source = execFileSync('git', ['show', `${reference}:public/canvas.js`], { cwd: root, encoding: 'utf8' });
  const moduleSource = source.replace("'./core/graph.js'", JSON.stringify(pathToFileURL(path.join(root, 'public/core/graph.js')).href));
  const prior = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`);
  variants.unshift({ name: reference, Canvas: prior.GraphCanvas });
}

function fixture(count, connections) {
  const colors = ['mint', 'blue', 'amber', 'rose', 'slate', 'violet'];
  return {
    direction: 'LR',
    nodes: Array.from({ length: count }, (_, i) => ({ id: `n${i}`, label: `节点 ${i}`, x: (i % 40) * 220, y: Math.floor(i / 40) * 120, width: 160, height: 64, shape: 'rect', color: colors[i % colors.length] })),
    edges: Array.from({ length: connections }, (_, i) => ({ id: `e${i}`, source: `n${i % count}`, target: `n${(i * 37 + 17) % count}`, sourcePort: i % 3 ? 'right' : 'top', targetPort: i % 3 ? 'left' : 'bottom', label: i % 10 ? '' : `关系 ${i}`, style: i % 5 ? 'solid' : 'dashed', direction: 'forward' })),
    groups: Array.from({ length: Math.floor(count / 25) }, (_, i) => ({ id: `g${i}`, label: `分组 ${i}`, nodeIds: Array.from({ length: 25 }, (_, j) => `n${i * 25 + j}`), color: 'slate' })),
  };
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = value => Number(value.toFixed(3));
const samples = 9, warmup = 3, results = [];
for (const [nodes, edges] of [[1000, 3000], [2000, 6000]]) {
  const model = fixture(nodes, edges), env = installCanvasDOM();
  try {
    const canvases = variants.map(variant => {
      const canvas = new variant.Canvas(new Element('div', env.doc), { minimap: new Element('svg', env.doc), interactive: false });
      canvas.setGraph(model, 'benchmark');
      return { ...variant, canvas };
    });
    const operations = {
      setGraph: canvas => canvas.setGraph(model, 'benchmark'),
      selectEdge: (canvas, i) => canvas.select([], `e${i % edges}`),
      dragPaint: (canvas, i) => { canvas.graph.nodes[0].x = i % 2; canvas.redrawPositions(); },
      wheelPan: canvas => { canvas.view = { x: 70, y: 100, zoom: .85 }; canvas.wheel({ preventDefault() {}, deltaX: 3, deltaY: 4 }); },
    };
    for (const [operation, run] of Object.entries(operations)) {
      for (const variant of canvases) variant.canvas.select([]);
      const times = new Map(canvases.map(variant => [variant.name, []]));
      for (let iteration = -warmup; iteration < samples; iteration++) {
        const ordered = iteration % 2 ? canvases : [...canvases].reverse();
        for (const variant of ordered) {
          const start = performance.now(); run(variant.canvas, iteration + warmup);
          const duration = performance.now() - start;
          if (iteration >= 0) times.get(variant.name).push(duration);
        }
      }
      for (const variant of canvases) {
        // Diagnostic pass is separate: predicate counting deliberately adds
        // overhead and must never contaminate the timing samples above.
        const nativeFind = Array.prototype.find;
        let findCalls = 0, findComparisons = 0;
        env.resetMetrics();
        try {
          Array.prototype.find = function(predicate, thisArg) {
            findCalls++;
            return nativeFind.call(this, (value, index, array) => { findComparisons++; return predicate.call(thisArg, value, index, array); });
          };
          run(variant.canvas, samples + warmup);
        } finally { Array.prototype.find = nativeFind; }
        const measured = times.get(variant.name);
        results.push({ nodes, edges, groups: model.groups.length, operation, variant: variant.name,
          medianMs: round(median(measured)), minMs: round(Math.min(...measured)), maxMs: round(Math.max(...measured)),
          dom: { ...env.metrics }, findCalls, findComparisons });
      }
    }
  } finally { env.restore(); }
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
  warmup, samples, note: 'Same-process alternating CPU timing with simulated DOM. Not browser layout, painting, frame rate or FPS.', results }, null, 2));
