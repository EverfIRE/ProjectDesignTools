import {penOptions} from '../pen-tools.js';
import {icon} from '../icons.js';
import {INKS, NOTE_COLORS} from './board-render.js';
import {boardTextControls} from './board-text.js';

export const TOOLS = [
  ['select', '选择', 'V', 'cursor'], ['pan', '平移', 'H', 'hand'],
  ['text', '文字', 'T', 'text'], ['note', '便签', 'N', 'note'], ['frame', '分组框', 'F', 'frame'],
  ['edge', '连线', 'L', 'connector'], ['stroke', '画笔', 'D', 'pen'], ['eraser', '橡皮', 'E', 'eraser'],
];

const paths = {
  tag: 'M3 4h9l9 9-8 8-10-10ZM8 8h.1',
  text: 'M5 7V4h14v3M12 4v16m-4 0h8',
  media: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 13 5-5 4 4 4-6 5 7M8 8h.1',
  play: 'M7 4 20 12 7 20Z',
  stop: 'M5 5h14v14H5z',
  note: 'M14 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9l-7 7ZM14 21v-5a2 2 0 0 1 2-2h5',
  frame: 'M8 4H4v4m12-4h4v4m0 8v4h-4M4 16v4h4M11 4h2m-2 16h2M4 11v2m16-2v2',
  pen: 'M4 14 15 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 19l-6 2 1-7Zm9-9 5 5M4 14l5 5m5 1h7',
  eraser: 'm3 13 10-10a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3L11 21H8l-5-5a2 2 0 0 1 0-3ZM8 8l8 8M11 21h10',
  swap: 'M3 7h17l-4-4m5 14H4l4 4',
  resetLine: 'M4 18C4 6 20 18 20 6M3 14v5h5M16 5h5v5',
  connector: 'M3 19h3a6 6 0 0 0 6-6v-2a6 6 0 0 1 6-6h3m-4-4 4 4-4 4',
  expand: 'M9 4H4v5m11-5h5v5m0 6v5h-5M4 15v5h5',
  shrink: 'M4 9h5V4m6 0v5h5m0 6h-5v5M9 20v-5H4',
  dots: 'M5 5h.1m7 0h.1m7 0h.1M5 12h.1m7 0h.1m7 0h.1M5 19h.1m7 0h.1m7 0h.1',
};
const glyph = name => paths[name] ? `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === 'dots' ? 3 : 1.8}" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${paths[name]}"/></svg>` : icon(name, 19);
const divider = '<i class="board-divider"></i>';
const button = (action, label, symbol, key = '', show = false, attrs = '') =>
  `<button type="button" class="board-tool${action === 'delete' ? ' board-tool-danger' : ''}" data-board="${action}" aria-label="${label}" title="${label}${key ? '（' + key + '）' : ''}" ${attrs}>${glyph(symbol)}${show ? '<span>' + label + '</span>' : ''}</button>`;

const previews = {
  media: `<g transform="rotate(-11 49 40)"><rect x="14" y="12" width="73" height="53" rx="6" fill="#d6ccff" stroke="#a996df"/></g>
    <rect x="25" y="17" width="78" height="56" rx="6" fill="#b9e3ff" stroke="#7db1cb"/>
    <circle cx="81" cy="32" r="8" fill="#fff2a5"/><path d="M26 60 47 35 72 62 91 47 103 58v9q0 6-6 6H31q-6 0-6-6Z" fill="#7ac6a4"/>
    <path d="M26 68 54 54 87 73H32q-5 0-6-5" fill="#3d9379"/>
    <circle cx="93" cy="63" r="15" fill="#206d5c" stroke="white" stroke-width="2"/><path d="M90 56 100 63 90 70Z" fill="white"/>`,
  quick: `<g transform="rotate(10 67 42)"><rect x="41" y="16" width="56" height="55" rx="5" fill="#acdaca" stroke="#84bca8"/></g>
    <g transform="rotate(-8 50 42)"><path d="M28 10h48q5 0 5 5v39L65 70H28q-5 0-5-5V15q0-5 5-5" fill="#ffea90" stroke="#ddbf55"/>
    <path d="M65 70V59q0-5 5-5h11" fill="#fff8cf" stroke="#ddbf55"/><path d="M39 32h26M39 42h18" stroke="#86682c" stroke-width="3"/></g>`,
  ideas: `<path d="M20 22Q20 42 56 42T97 19M22 64Q26 42 56 42T98 64" fill="none" stroke="#669483" stroke-width="2"/>
    <rect x="4" y="7" width="30" height="21" rx="4" fill="#ffe686" stroke="#daba50"/>
    <rect x="6" y="55" width="30" height="21" rx="4" fill="#d7c8ff" stroke="#ad96df"/>
    <rect x="85" y="7" width="30" height="21" rx="4" fill="#ffc3b0" stroke="#ec9d82"/>
    <rect x="84" y="55" width="30" height="21" rx="4" fill="#b8ddff" stroke="#88b7de"/>
    <rect x="39" y="27" width="42" height="29" rx="6" fill="#36947c" stroke="#20775e"/>
    <path d="M51 41h18" stroke="white" stroke-width="3"/>`,
  tasks: ['#ffe589', '#d2c1fa', '#a8e3cc'].map((color, i) =>
    `<g transform="translate(${i * 39 + 4} 10)"><rect width="34" height="63" rx="5" fill="#eff4f2" stroke="#b0c8be"/>
    <path d="M7 8h14" stroke="#698c82" stroke-width="2.5"/>
    <rect x="4" y="15" width="26" height="18" rx="3" fill="${color}"/>
    ${i !== 1 ? '<rect x="4" y="37" width="26" height="18" rx="3" fill="' + color + '"/>' : ''}</g>`).join(''),
};
const starters = [['media', '导入图片或视频'], ['quick', '新建便签'], ['ideas', '头脑风暴'], ['tasks', '任务看板']].map(([id, name]) =>
  `<button type="button" data-board="${id}"><svg viewBox="0 0 120 84" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">${previews[id]}</svg><span>${name}</span></button>`).join('');

const shortcuts = [
  ['选择 / 平移', 'V / H'], ['文字 / 便签 / 分组框', 'T / N / F'], ['连线 / 画笔 / 橡皮', 'L / D / E'],
  ['加粗 / 斜体 / 下划线', 'Ctrl B / I / U'],
  ['临时平移', '空格 + 拖动'], ['关闭吸附', 'Alt + 拖动'], ['多选', 'Shift + 点击 / 框选'], ['编辑文字', '双击 / Enter'],
  ['查看原图或播放', '双击 / Enter'], ['粘贴图片或视频链接', 'Ctrl V'],
  ['多选等比缩放', '拖动选区四角'],
  ['复制所选', 'Ctrl D'], ['移动 1 或 10 px', '方向键 / Shift + 方向键'], ['撤销 / 重做', 'Ctrl Z / Ctrl Shift Z'],
  ['分段调整 / 重连', '拖动方形手柄 / 端点'], ['保存', 'Ctrl S'], ['聚焦所选或全部 / 原始大小', '1 / 0'], ['取消操作', 'Esc'],
];
const swatches = (colors, kind, names) => colors.map((color, i) =>
  `<button type="button" class="board-swatch" data-board="color" data-color="${color}" style="--color:${color}" title="${names[i]}" aria-label="${kind}${names[i]}">${icon('check', 14)}</button>`).join('');

const ports = {auto:'自动',top:'上',right:'右',bottom:'下',left:'左'};
const edgeSelect = (key, label, choices, prefix = '') =>
  `<select data-edge-field="${key}" aria-label="${label}" title="${label}">${Object.entries(choices).map(([key,text]) =>
    `<option value="${key}">${prefix}${text}</option>`).join('')}</select>`;

export function boardControls() {
  return `<div class="board-dock board-history" role="group" aria-label="编辑历史">
    ${button('undo', '撤销', 'undo', 'Ctrl Z')}${button('redo', '重做', 'redo', 'Ctrl Shift Z')}
    ${button('retry', '重试保存', 'save', 'Ctrl S', true, 'hidden')}
  </div>
  <div class="board-dock board-tools" role="toolbar" aria-label="白板工具">
    ${TOOLS.map(([id, label, key, symbol], i) => (i === 2 ? divider + button('media','媒体','media','导入图片、GIF 或视频',true) : '') + button(id, label, symbol, key, true, 'data-tool="' + id + '" aria-keyshortcuts="' + key + '"')).join('')}
  </div>
  <div class="board-dock board-file">
    ${button('export', '导出', 'download', '', true, 'aria-expanded="false"')}${divider}${button('focus', '专注模式', 'expand')}
  </div>
  <div class="board-dock board-export" hidden>
    ${button('png', '导出图片 PNG', 'download', '', true)}
    ${button('json', '导出白板 JSON', 'code', '', true)}
    <small hidden>JSON 只含媒体引用。迁移原件请使用完整工程 ZIP。</small>
  </div>
  <div class="board-starters">${starters}<span>拖入图片、GIF 或视频，也可粘贴图片或视频链接</span></div>
  <input hidden class="board-files" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,video/mp4,video/webm,video/ogg">
  <div class="board-dropping" hidden>松开以添加到白板</div>
  <div class="board-dock board-import" hidden>
    <div><span role="status"></span><progress></progress></div>${button('cancel-import','取消导入','close')}
  </div>
  <span class="board-empty" hidden>白板暂无内容</span>
  <div class="board-dock board-options" role="group" aria-label="白板设置">
    ${button('grid', '点阵网格', 'dots')}${button('help', '快捷键', 'keyboard', '?', false, 'aria-expanded="false"')}
  </div>
  <section class="board-dock board-shortcuts" hidden>
    <header>白板快捷键${button('help', '关闭快捷键', 'close')}</header>
    ${shortcuts.map(([name, key]) => `<div><span>${name}</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? key.replaceAll('Ctrl', '⌘') : key}</kbd></div>`).join('')}
  </section>
  <div class="board-dock board-scale" role="group" aria-label="缩放画布">
    ${button('out', '缩小', 'minus', '−')}<button type="button" class="board-tool board-zoom" data-board="reset" aria-label="恢复到 100%" title="恢复到 100%（0）"></button>${button('in', '放大', 'plus', '+')}
    ${divider}${button('fit', '适应全部内容', 'fit', '1')}
  </div>
  <div class="board-dock board-context" role="group" aria-label="元素操作" hidden>
    <span class="board-selection-count"></span>
    ${button('edit', '编辑文字', 'edit', 'Enter')}
    ${boardTextControls()}
    <div class="board-edge-options" hidden data-keyboard-owner>
      ${edgeSelect('lineType','连线形状',{auto:'自动',curve:'曲线',straight:'直线',polyline:'折线'})}
      ${edgeSelect('style','线条样式',{solid:'实线',dashed:'虚线',thick:'粗线'})}
      ${edgeSelect('direction','箭头方向',{forward:'单向 →',both:'双向 ↔',none:'无箭头'})}
      <input type="color" data-edge-field="stroke" aria-label="连线颜色" title="连线颜色">
      ${edgeSelect('sourcePort','起点连接位置',ports,'起点 · ')}
      ${edgeSelect('targetPort','终点连接位置',ports,'终点 · ')}
      ${button('reverse-edge','交换起点与终点','swap')}
      ${button('reset-edge','重置线形','resetLine')}
    </div>
    ${button('view', '查看原件', 'expand', 'Enter')}
    ${button('play', '播放', 'play')}
    ${button('stop', '停止播放', 'stop')}
    <div class="board-palette board-note-colors">${swatches(NOTE_COLORS, '便签颜色', ['浅黄','杏橙','浅粉','淡紫','天蓝','薄荷绿'])}</div>
    <div class="board-palette board-ink-colors">${swatches(INKS, '画笔颜色', ['墨黑','深绿','蓝色','紫色','红色','橙色','亮黄'])}</div>
    <div class="board-widths"><select aria-label="笔型" data-board-pen>${penOptions}</select>
      <select aria-label="笔迹美化" title="笔迹美化" data-board-smoothing>
        <option value="raw">原迹</option><option value="natural" selected>自然</option><option value="soft">柔和</option>
      </select>${divider}${[2, 4, 8].map(w => `<button type="button" data-board="width" data-width="${w}" title="${w} px" aria-label="笔宽 ${w} 像素"><i style="width:${w + 1}px;height:${w + 1}px"></i></button>`).join('')}</div>
    <div class="board-selection-actions">${divider}${button('tags','标签','tag','',true,'aria-expanded="false"')}${button('duplicate', '复制所选', 'copy', 'Ctrl D')}${button('delete', '删除所选元素', 'trash', 'Delete')}</div>
  </div>
  <form class="board-dock board-tags" aria-label="所选对象的标签" data-keyboard-owner hidden>
    <div class="board-tag-row">
      <input type="text" aria-label="新标签" placeholder="添加标签" autocomplete="off" required>
      <button type="submit" class="board-tool">添加</button>
      ${button('close-tags','关闭标签','close')}
    </div>
    <div class="board-tag-list"></div>
  </form>
  <div class="board-hint" role="status" hidden></div>`;
}

export function toggleFocus(button, enabled) {
  const label = enabled ? '退出专注模式' : '专注模式';
  button.innerHTML = glyph(enabled ? 'shrink' : 'expand');
  button.setAttribute('aria-label', label); button.title = label;
  button.setAttribute('aria-pressed', enabled);
}

export function template(id, makeId) {
  const elements = [];
  const note = (x, y, text, color, parentId) => {
    const item = {id: makeId(), kind: 'note', x, y, w: 180, h: 112, text, color};
    if (parentId) item.parentId = parentId;
    elements.push(item);
    return item.id;
  };
  if (id === 'ideas') {
    const topic = note(290, 134, '核心问题', NOTE_COLORS[5]);
    ['现有发现', '新想法', '待验证', '下一步'].forEach((label, i) => {
      const to = note(i < 2 ? 0 : 580, i % 2 * 268, label, NOTE_COLORS[[0, 3, 1, 4][i]]);
      elements.push({id: makeId(), kind: 'edge', from: topic, to, lineType: 'auto'});
    });
  } else {
    ['待办', '进行中', '已完成'].forEach((title, i) => {
      const frame = {id: makeId(), kind: 'frame', title, x: i * 250, y: 0, w: 220, h: 402};
      elements.push(frame);
      note(frame.x + 20, 48, '任务名称', NOTE_COLORS[[0, 3, 5][i]], frame.id);
    });
  }
  return elements;
}
