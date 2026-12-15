import { readDxf } from './core/project-asset-dxf.js';

const svgNamespace = 'http://www.w3.org/2000/svg';

export function renderDxfAttachment(bytes, document, { signal, format = 'DXF' } = {}) {
  const { shapes, bounds: [left, bottom, right, top], skipped } = readDxf(bytes, { signal });
  const drawing = document.createElement('div');
  drawing.dataset.attachmentDxf = '';
  function svgElement(tag, attributes = {}) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }
  const margin = Math.max(right - left, top - bottom, 1e-7) * 0.05;
  const width = right - left + 2 * margin, height = top - bottom + 2 * margin;
  const svg = svgElement('svg', {
    viewBox: `${left - margin} ${-top - margin} ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': `${format} 二维图纸`,
  });
  for (const shape of shapes) {
    let node;
    if (shape.kind === 'path') node = svgElement('path', { d: shape.path });
    else if (shape.kind === 'line') node = svgElement('line', {
      x1: shape.from[0], y1: -shape.from[1], x2: shape.to[0], y2: -shape.to[1],
    });
    else if (shape.kind === 'circle') node = svgElement('circle', {
      cx: shape.at[0], cy: -shape.at[1], r: shape.radius,
    });
    else {
      const [x, y] = shape.at;
      node = svgElement('text', {
        x, y: -y, 'font-size': shape.size, transform: `rotate(${-shape.rotation} ${x} ${-y})`,
        fill: 'currentColor', stroke: 'none',
      });
      node.textContent = shape.label;
    }
    if (shape.matrix) {
      const [a, b, c, d, x, y] = shape.matrix;
      // DXF is Y-up; the SVG coordinate space is Y-down.
      const matrix = `matrix(${a} ${-b} ${-c} ${d} ${x} ${-y})`;
      const local = node.getAttribute('transform');
      node.setAttribute('transform', local ? `${matrix} ${local}` : matrix);
    }
    if (shape.kind !== 'text') {
      node.setAttribute('fill', 'none');
      node.setAttribute('stroke', 'currentColor');
      node.setAttribute('vector-effect', 'non-scaling-stroke');
    }
    svg.append(node);
  }
  drawing.append(svg);
  if (skipped) {
    const notice = document.createElement('p');
    notice.setAttribute('role', 'status');
    notice.textContent = `未显示 ${skipped} 项图元，请下载原件查看完整图纸。`;
    drawing.append(notice);
  }
  return { element: drawing, dispose: () => drawing.remove() };
}
