/** Compact, data-only appearance shared by import, validation and SVG rendering. */
const HEX = /^#[0-9a-f]{6}$/i;
const KINDS = new Set(['box', 'underline']);
const WEIGHTS = new Set([400, 600, 700]);
const FIELDS = new Set(['kind', 'fill', 'stroke', 'text', 'fontSize', 'fontWeight', 'fontFamily', 'fontStyle', 'textDecoration', 'textAlign',
  'strokeWidth', 'strokeStyle', 'marker', 'markerSide', 'markerShape', 'radius', 'paddingX', 'paddingY']);
export const GRAPH_FONTS = Object.freeze({
  sans: 'Inter, PingFang SC, Microsoft YaHei, Noto Sans SC, Apple Color Emoji, Segoe UI Emoji, sans-serif',
  serif: 'Georgia, Songti SC, SimSun, Noto Serif SC, Apple Color Emoji, Segoe UI Emoji, serif',
  mono: 'Consolas, Courier New, Microsoft YaHei, Noto Sans SC, Apple Color Emoji, Segoe UI Emoji, monospace',
});
export const NODE_MARKER_SIDES = ['left', 'right', 'top', 'bottom'];
export const NODE_MARKER_SHAPES = ['dot', 'diamond', 'flag', 'bar'];
export const NOTE_STYLES = ['sticky', 'bubble', 'card'];
const CHOICES = {
  fontFamily: Object.keys(GRAPH_FONTS), fontStyle: ['normal','italic'], textDecoration: ['none','underline','line-through'],
  textAlign: ['start','middle','end'], strokeStyle: ['solid','dashed','dotted'], markerSide: NODE_MARKER_SIDES, markerShape: NODE_MARKER_SHAPES,
};
const graphId = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

export function normalizeNodeNote(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !NOTE_STYLES.includes(value.style) ||
    Object.keys(value).some(key=>!['style','anchor'].includes(key))) throw new Error('备注节点样式无效');
  if (!Object.hasOwn(value,'anchor')) return {style:value.style};
  const anchor = value.anchor;
  if (!anchor || typeof anchor !== 'object' || !['node','group'].includes(anchor.kind) ||
    typeof anchor.id !== 'string' || !graphId.test(anchor.id) || Object.keys(anchor).length!==2) throw new Error('备注依附对象无效');
  return {style:value.style,anchor:{kind:anchor.kind,id:anchor.id}};
}

export function noteAnchorIsValid(anchor,nodes,groups) {
  return anchor.kind==='node'?nodes.has(anchor.id)&&!nodes.get(anchor.id).note:groups.has(anchor.id);
}

export function clearNoteAnchors(nodes,kind,id) {
  return nodes.map(node=>node.note?.anchor?.kind===kind && node.note.anchor.id===id?
    {...node,note:{style:node.note.style}}:node);
}
export const MINDMAP_ROUTINGS = new Set(['mindmap-curve', 'mindmap-branch']);
export const EDGE_LINE_TYPES = new Set(['auto', 'curve', 'straight', 'polyline']);
export const EDGE_BEND_LIMIT = 200000;
export const EDGE_WAYPOINT_LIMIT = 32;
export const GROUP_FRAME_LIMIT = 210000;

export function normalizeCurveControls(value) {
  if (value === null) return null;
  if (!Array.isArray(value) || ![2,5].includes(value.length) || value.some(point=>!point)) throw new Error('曲线控制点无效');
  return value.map(normalizeEdgeBend);
}

export function normalizeEdgeWaypoints(value) {
  if (!Array.isArray(value) || value.length > EDGE_WAYPOINT_LIMIT || value.some(point=>!point)) throw new Error('曲线转折位置无效');
  return value.map(normalizeEdgeBend);
}

export function normalizeGroupFrame(value) {
  const keys = ['x','y','width','height'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
    !keys.every(key=>Object.hasOwn(value,key)&&Number.isFinite(value[key])&&Math.abs(value[key])<=GROUP_FRAME_LIMIT) ||
    value.width<48 || value.height<40) throw new Error('分组边界无效');
  return Object.fromEntries(keys.map(key=>[key,value[key]]));
}

export function groupFrame(group,nodes) {
  if(group.frame)return group.frame;
  const members=group.nodeIds.map(id=>nodes.get(id)).filter(Boolean);
  if(!members.length)return null;
  const x=Math.min(...members.map(node=>node.x))-24,y=Math.min(...members.map(node=>node.y))-46;
  return {x,y,width:Math.max(...members.map(node=>node.x+(node.width||180)))-x+24,
    height:Math.max(...members.map(node=>node.y+(node.height||72)))-y+24};
}

/** Prefer the current group in an overlap, then the topmost visible group. */
export function groupUpdatesForPositions(graph, positions) {
  const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const groups=graph.groups.map(group=>({group,frame:groupFrame(group,nodes),members:new Set(group.nodeIds)}));
  for(const position of positions){
    const node=nodes.get(position.id)||position;
    const x=position.x+node.width/2,y=position.y+node.height/2;
    const contains=entry=>entry.frame&&x>=entry.frame.x&&x<=entry.frame.x+entry.frame.width&&y>=entry.frame.y&&y<=entry.frame.y+entry.frame.height;
    const current=groups.find(entry=>entry.members.has(node.id));
    const destination=current?.group.collection?current:current&&contains(current)?current:groups.findLast(entry=>!entry.group.collection&&contains(entry));
    if(current!==destination){current?.members.delete(node.id);destination?.members.add(node.id);}
  }
  const moved=new Set(positions.map(position=>position.id));
  return groups.flatMap(({group,frame,members})=>{
    const changed=members.size!==group.nodeIds.length||group.nodeIds.some(id=>!members.has(id));
    const freeze=frame&&!group.frame&&(changed||group.nodeIds.some(id=>moved.has(id)));
    return changed||freeze?[{id:group.id,patch:{...(freeze?{frame}:{}),...(changed?{nodeIds:[...members]}:{})}}]:[];
  });
}

export function normalizeEdgeBend(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 ||
    !['x', 'y'].every(key => Object.hasOwn(value, key) && Number.isFinite(value[key]) && Math.abs(value[key]) <= EDGE_BEND_LIMIT)) {
    throw new Error('连线转折点坐标无效');
  }
  return {x: value.x, y: value.y};
}

export function graphPaint(value, allowNone = false) {
  if (typeof value !== 'string' || !(value.length === 7 && HEX.test(value) || allowNone && value === 'none')) throw new Error('图形颜色必须是六位十六进制颜色');
  return value;
}

export function normalizeNodeAppearance(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error('节点外观必须是对象');
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (!FIELDS.has(key)) throw new Error(`不支持的节点外观字段：${key}`);
    if (key === 'kind') { if (!KINDS.has(item)) throw new Error('节点外观类型无效'); }
    else if (['fill', 'stroke', 'text', 'marker'].includes(key)) graphPaint(item, ['fill', 'stroke', 'marker'].includes(key));
    else if (key === 'fontWeight') { if (!WEIGHTS.has(item)) throw new Error('节点字重无效'); }
    else if (Object.hasOwn(CHOICES,key)) { if(!CHOICES[key].includes(item)) throw new Error(`节点外观 ${key} 无效`); }
    else {
      const [min, max] = key === 'fontSize' ? [8, 48] : key === 'strokeWidth' ? [0, 8] : [0, 64];
      if (typeof item !== 'number' || !Number.isFinite(item) || item < min || item > max) throw new Error(`节点外观 ${key} 超出范围`);
    }
    clean[key] = item;
  }
  if (!KINDS.has(clean.kind)) throw new Error('节点外观缺少有效类型');
  return clean;
}

export function nodeAppearance(node) {
  if (!node?.appearance) return null;
  const saved = normalizeNodeAppearance(node.appearance), underline = saved.kind === 'underline';
  return {
    fill: underline ? 'none' : '#EEEEEE', stroke: '#333333', text: '#222222',
    fontSize: underline ? 14 : 16, fontWeight: underline ? 400 : 600,
    strokeWidth: 1, paddingX: underline ? 8 : 16, paddingY: underline ? 4 : 10,
    ...saved,
    ...(saved.marker==='none'?{marker:null}:{}),
  };
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const glyphs = text => segmenter ? [...segmenter.segment(text)].map(part => part.segment) : [...text];
function glyphWidth(glyph, size, weight, fontFamily) {
  const first = glyph.codePointAt(0);
  const em = first > 255 ? 1 : fontFamily==='mono' ? .61 : /^\s+$/u.test(glyph) ? .34 : /[ilI.,:;'!|`]/.test(glyph) ? .3 : /[MW@%]/.test(glyph) ? .86 : .56;
  return size * em * (weight >= 600 ? 1.025 : 1);
}
export function graphTextWidth(text, fontSize = 14, fontWeight = 400, fontFamily) {
  return glyphs(String(text)).reduce((total, glyph) => total + glyphWidth(glyph, fontSize, fontWeight,fontFamily), 0);
}

/** maxWidth is the full node width, including both paddings and the marker. */
export function measureNodeText(label, { fontSize = 14, fontWeight = 400, fontFamily, maxWidth = 320, paddingX = 8, paddingY = 4, marker, markerSide = 'left' } = {}) {
  const marked = marker && marker !== 'none';
  const inset = paddingX * 2 + (marked && ['left','right'].includes(markerSide) ? 16 : 0), available = Math.max(fontSize, maxWidth - inset), lines = [];
  for (const source of String(label).replace(/\r\n?/g, '\n').split('\n')) {
    let line = '', width = 0;
    for (const glyph of glyphs(source)) {
      const next = glyphWidth(glyph, fontSize, fontWeight,fontFamily);
      if (line && width + next > available + .001) { lines.push(line); line = ''; width = 0; }
      line += glyph; width += next;
    }
    lines.push(line);
  }
  const lineHeight = fontSize * 1.4;
  return {
    width: Math.max(16, Math.ceil(Math.max(0, ...lines.map(line => graphTextWidth(line, fontSize, fontWeight,fontFamily))) + inset)),
    height: Math.max(16, Math.ceil(lines.length * lineHeight + paddingY * 2 + (marked && ['top','bottom'].includes(markerSide) ? 16:0))), lines, lineHeight,
  };
}

function textAppearance(node){
  const appearance=nodeAppearance(node) || (node.autoSize!==undefined||node.note?{fontSize:15,fontWeight:600,paddingX:14,paddingY:8}:null);
  if(!appearance)return null;
  const paddingX=Math.max(appearance.paddingX,['diamond','hexagon','parallelogram','subroutine'].includes(node.shape)?24:0);
  return {...appearance,paddingX};
}

export function adaptiveNodeSize(node) {
  const appearance=textAppearance(node)||{fontSize:15,fontWeight:600,paddingX:14,paddingY:8};
  const measured=measureNodeText(node.label,{...appearance,maxWidth:360});
  const geometricHeight=['diamond','cylinder'].includes(node.shape)?16:0;
  const width=Math.min(4096,Math.max(node.note?120:88,measured.width));
  const height=Math.min(4096,Math.max(node.note?60:42,measured.height+geometricHeight));
  if(node.shape==='circle'){const side=Math.ceil(Math.max(width,height)*1.25);return {width:Math.min(side,4096),height:Math.min(side,4096)};}
  return {width,height};
}

export function mindmapTextLayout(node) {
  const appearance = textAppearance(node);
  if (!appearance) return null;
  const layout = measureNodeText(node.label, { ...appearance, maxWidth: node.width });
  const underline = appearance.kind === 'underline', markerSide=appearance.markerSide||'left';
  const markerOffset=side=>appearance.marker&&markerSide===side?16:0;
  const left=appearance.paddingX+markerOffset('left'), right=node.width-appearance.paddingX-markerOffset('right');
  const top=appearance.paddingY+markerOffset('top'), bottom=node.height-appearance.paddingY-markerOffset('bottom');
  const anchor=appearance.textAlign||(underline||node.note?'start':'middle');
  const maxLines=Math.max(1,Math.floor((bottom-top)/layout.lineHeight+.02));
  const lines=node.autoSize===false?layout.lines.slice(0,maxLines):layout.lines;
  if(lines.length<layout.lines.length)lines[lines.length-1]=lines.at(-1)+'…';
  return {
    ...layout, lines, appearance,
    x: anchor==='start'?left:anchor==='end'?right:(left+right)/2,
    y: Math.max(top,(top+bottom-lines.length*layout.lineHeight)/2)+appearance.fontSize,
    anchor,
  };
}
