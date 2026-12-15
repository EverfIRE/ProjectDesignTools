export const WEBGL_GALAXY_EXAMPLE = `// 以固定种子生成四条旋臂和中央星团。顶点着色器计算每颗星的轨道。
const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
if (!gl) throw new Error('当前浏览器无法创建 WebGL 上下文');

function compile(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

const vertex = compile(gl.VERTEX_SHADER, [
  'attribute vec4 star;',
  'attribute vec2 orbit;',
  'uniform float time, yaw, pitch, zoom, aspect, dpr;',
  'varying vec3 color;',
  'varying float opacity;',
  'void main() {',
  '  float r = star.x;',
  '  float a = star.y + time * (0.085 + 0.24 / (0.65 + r));',
  '  vec3 p = vec3(r * cos(a), star.z, r * sin(a));',
  '  vec2 q = mat2(cos(yaw), sin(yaw), -sin(yaw), cos(yaw)) * p.xz;',
  '  vec2 v = mat2(cos(pitch), sin(pitch), -sin(pitch), cos(pitch)) * vec2(p.y, q.y);',
  '  float perspective = 4.6 / (4.6 - v.y);',
  '  gl_Position = vec4(vec2(q.x/aspect, v.x) * zoom * perspective, 0.0, 1.0);',
  '  gl_PointSize = (0.9 + 3.5 * pow(star.w, 4.0)) * dpr * sqrt(zoom) * perspective;',
  '  vec3 warm = mix(vec3(1.0,0.57,0.21), vec3(1.0,0.93,0.71), orbit.x);',
  '  vec3 cool = mix(vec3(0.32,0.52,1.0), vec3(0.62,0.87,1.0), orbit.x);',
  '  color = mix(warm, cool, smoothstep(0.15, 1.4, r));',
  '  opacity = (0.22 + 0.54 * star.w) * (0.8 + 0.2 * sin(orbit.y * time + star.y));',
  '}',
].join('\\n'));
const fragment = compile(gl.FRAGMENT_SHADER, [
  'precision mediump float;',
  'varying vec3 color;',
  'varying float opacity;',
  'void main() {',
  '  float d = length(gl_PointCoord - 0.5) * 2.0;',
  '  float glow = exp(-5.0*d*d) * (1.0 - smoothstep(0.65, 1.0, d));',
  '  gl_FragColor = vec4(color, opacity * glow);',
  '}',
].join('\\n'));
const program = gl.createProgram();
gl.attachShader(program, vertex);
gl.attachShader(program, fragment);
gl.linkProgram(program);
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
gl.deleteShader(vertex);
gl.deleteShader(fragment);
gl.useProgram(program);

const count = 10500, stars = new Float32Array(count * 6);
let seed = 68293;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
function spread() {
  return random() + random() + random() - 1.5;
}
for (let i = 0; i < count; i++) {
  const core = i < 1800;
  const r = core ? 0.5 * random() ** 1.5 : 0.12 + 1.75 * random() ** 1.15;
  const a = core ? 2 * Math.PI * random() : (i % 4) * Math.PI / 2 + 2.6 * r + spread() * (0.26 + 0.22 * r);
  const height = spread() * (core ? 0.24 : 0.105);
  stars.set([r, a, height, random(), random(), 0.5 + random() * 1.5], i * 6);
}
const buffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
gl.bufferData(gl.ARRAY_BUFFER, stars, gl.STATIC_DRAW);
for (const [name, size, offset] of [['star', 4, 0], ['orbit', 2, 16]]) {
  const index = gl.getAttribLocation(program, name);
  gl.enableVertexAttribArray(index);
  gl.vertexAttribPointer(index, size, gl.FLOAT, false, 24, offset);
}
const uniforms = Object.fromEntries(['time','yaw','pitch','zoom','aspect','dpr'].map(name => [name, gl.getUniformLocation(program, name)]));
gl.enable(gl.BLEND);
gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
gl.clearColor(0.021, 0.028, 0.074, 1);

const hud = document.createElement('div');
hud.style.cssText = 'position:absolute;top:10px;left:10px;right:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;color:#eff4ff;font:12px system-ui;pointer-events:none';
function control(markup) {
  const element = document.createElement('div');
  element.style.cssText = 'pointer-events:auto;background:#141b38;border:1px solid #566383;padding:4px 7px;border-radius:6px';
  element.innerHTML = markup;
  hud.append(element);
  return element.firstElementChild;
}
const pauseButton = control('<button type="button" aria-pressed="false">暂停</button>');
const resetButton = control('<button type="button">重置视图</button>');
const speed = control('<label style="display:flex;align-items:center;gap:5px">速度 <input type="range" style="width:65px" min="0.25" max="3" value="1" step="0.25" aria-label="星系转速"></label>').querySelector('input');
const help = document.createElement('span');
help.textContent = '拖动旋转 · 滚轮缩放 · 空格暂停';
hud.append(help);
document.body.append(hud);
canvas.style.touchAction = 'none';
canvas.style.cursor = 'grab';

const camera = {yaw: 0.22, pitch: 0.75, zoom: 0.73};
let phase = 0, lastTime = 0, paused = false, changed = true, drag = null, lastWheel = input.wheel;
let lastWidth = 0, lastHeight = 0;
function togglePause() {
  paused = !paused;
  pauseButton.textContent = paused ? '继续' : '暂停';
  pauseButton.setAttribute('aria-pressed', String(paused));
}
function resetView() {
  Object.assign(camera, {yaw: 0.22, pitch: 0.75, zoom: 0.73});
  lastWheel = input.wheel;
  changed = true;
}
pauseButton.onclick = togglePause;
resetButton.onclick = resetView;
canvas.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.code === 'Space') togglePause();
  if (event.code === 'KeyR') resetView();
});
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || drag) return;
  drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
  canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id) return;
  camera.yaw += (event.clientX - drag.x) * 0.012;
  camera.pitch = Math.max(-1.45, Math.min(1.45, camera.pitch + (event.clientY - drag.y) * 0.012));
  drag.x = event.clientX;
  drag.y = event.clientY;
  changed = true;
});
canvas.addEventListener('lostpointercapture', event => {
  if (event.pointerId !== drag?.id) return;
  drag = null;
  canvas.style.cursor = 'grab';
});
canvas.addEventListener('webglcontextlost', () => {
  throw new Error('WebGL 上下文已丢失，请重新运行案例');
});

function draw(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (!paused) phase += dt * Number(speed.value);
  if (input.wheel !== lastWheel) {
    camera.zoom = Math.max(0.28, Math.min(2.5, camera.zoom * Math.exp((lastWheel - input.wheel) * 0.001)));
    lastWheel = input.wheel;
    changed = true;
  }
  if (!paused || changed || canvas.width !== lastWidth || canvas.height !== lastHeight) {
    lastWidth = canvas.width;
    lastHeight = canvas.height;
    gl.viewport(0, 0, lastWidth, lastHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const aspect = lastWidth / lastHeight;
    const values = {time: phase, yaw: camera.yaw, pitch: camera.pitch, zoom: camera.zoom * Math.min(1, aspect), aspect, dpr: Math.min(devicePixelRatio || 1, 2)};
    for (const [name, value] of Object.entries(values)) gl.uniform1f(uniforms[name], value);
    gl.drawArrays(gl.POINTS, 0, count);
    changed = false;
  }
  if (!gl.isContextLost()) requestAnimationFrame(draw);
}
draw(performance.now());`;
