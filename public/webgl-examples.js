import { WEBGL_GALAXY_EXAMPLE } from './core/webgl-galaxy-example.js';
export { WEBGL_GALAXY_EXAMPLE };
// The template uses real WebGL. Arrow/WASD keys move the triangle; dragging rotates it.
export const WEBGL_EXAMPLE = `const gl = canvas.getContext('webgl');
if (!gl) throw new Error('此浏览器无法创建 WebGL 上下文');
const shader = (type, source) => {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source); gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
};
const program = gl.createProgram();
gl.attachShader(program, shader(gl.VERTEX_SHADER, \`
attribute vec2 position;
uniform float angle, aspect;
uniform vec2 offset;
varying vec2 uv;
void main() {
  uv = position;
  mat2 rotation = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  vec2 p = rotation * position + offset;
  gl_Position = vec4(p.x / aspect, p.y, 0.0, 1.0);
}\`));
gl.attachShader(program, shader(gl.FRAGMENT_SHADER, \`
precision mediump float;
varying vec2 uv;
void main() { gl_FragColor = vec4(0.25 + uv.x * 0.5, 0.7, 0.65 + uv.y * 0.4, 1.0); }\`));
gl.linkProgram(program);
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
gl.useProgram(program);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0.65, -0.6,-0.45, 0.6,-0.45]), gl.STATIC_DRAW);
const position = gl.getAttribLocation(program, 'position');
gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
const angle = gl.getUniformLocation(program, 'angle');
const aspect = gl.getUniformLocation(program, 'aspect');
const offset = gl.getUniformLocation(program, 'offset');
let x = 0, y = 0, last = 0;
function draw(time) {
  const dt = Math.min((time-last)/1000, 0.05); last = time;
  x += ((input.keys.has('ArrowRight') || input.keys.has('d')) - (input.keys.has('ArrowLeft') || input.keys.has('a'))) * dt;
  y += ((input.keys.has('ArrowUp') || input.keys.has('w')) - (input.keys.has('ArrowDown') || input.keys.has('s'))) * dt;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.07,0.1,0.14,1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform1f(angle, time * 0.0004 + (input.pointer.down ? input.pointer.x * 3 : 0));
  gl.uniform1f(aspect, canvas.width / canvas.height); gl.uniform2f(offset, x, y);
  gl.drawArrays(gl.TRIANGLES, 0, 3); requestAnimationFrame(draw);
}
requestAnimationFrame(draw);`;

export const WEBGL_HTML_EXAMPLE = `<!doctype html>
<html><head><style>html,body{margin:0;height:100%;overflow:hidden;background:#101820}canvas{width:100%;height:100%}</style></head>
<body><canvas id="scene" tabindex="0"></canvas><script>
const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl');
if(!gl) throw new Error('WebGL 不可用');
function draw(t){canvas.width=innerWidth;canvas.height=innerHeight;gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(0.1,0.2+0.1*Math.sin(t/1000),0.3,1);gl.clear(gl.COLOR_BUFFER_BIT);requestAnimationFrame(draw)}
requestAnimationFrame(draw);
<\/script></body></html>`;


export const GPU_FEEDBACK_EXAMPLE=JSON.stringify({language:'shadertoy',passes:[
 {
  name:'Buffer A',channels:['Buffer A'],
  source:`void mainImage(out vec4 color, in vec2 pixel) {
  vec2 uv = pixel / iResolution.xy;
  vec2 spot = vec2(0.5) + 0.3 * vec2(cos(iTime), sin(iTime * 1.4));

  // Read the previous frame and let the older trail fade.
  vec3 trail = texture(iChannel0, uv).rgb * 0.97;
  vec2 offset = uv - spot;
  float particle = exp(-1200.0 * dot(offset, offset));

  color = vec4(max(trail, particle * vec3(0.15, 0.8, 1.0)), 1.0);
}`,
 },
 {
  name:'Image',channels:['Buffer A'],
  source:`void mainImage(out vec4 color, in vec2 pixel) {
  vec2 uv = pixel / iResolution.xy;
  vec3 trail = texture(iChannel0, uv).rgb;
  color = vec4(pow(trail, vec3(0.65)), 1.0);
}`,
 },
]},null,2);

export const GPU_WGSL_EXAMPLE=JSON.stringify({language:'wgsl',passes:[
 {
  name:'Waves',scale:0.5,
  source:`@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / wenshu.resolution.xy;
  let wave = 0.5 + 0.5 * cos(28.0 * length(uv - 0.5) - 3.0 * wenshu.time);
  return vec4f(wave * 0.25, wave * 0.6, wave, 1.0);
}`,
 },
 {
  name:'Image',channels:['Waves'],
  source:`@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / wenshu.resolution.xy;
  let tint = vec4f(1.0, 1.0, 1.0 - 0.4 * length(uv - 0.5), 1.0);
  return textureSample(channel0, sampler0, uv) * tint;
}`,
 },
]},null,2);

export const GPU_BASIC_EXAMPLES={
 javascript:WEBGL_EXAMPLE,
 html:WEBGL_HTML_EXAMPLE,
 shadertoy:`void mainImage(out vec4 color, in vec2 pixel) {
  vec2 uv = pixel / iResolution.xy;
  float wave = 0.5 + 0.5 * sin(10.0 * uv.x - 2.0 * iTime);
  color = vec4(uv.y, wave * 0.65, 1.0 - uv.y * 0.5, 1.0);
}`,
 glsl:`uniform vec3 iResolution;
out vec4 color;

void main() {
  vec2 uv = gl_FragCoord.xy / iResolution.xy;
  color = vec4(uv.x, uv.y, 0.75, 1.0);
}`,
 wgsl:GPU_WGSL_EXAMPLE,
 hlsl:`float4 main(float4 pixel : SV_Position) : SV_Target {
  float2 tile = floor(pixel.xy / 32.0);
  float checker = fmod(tile.x + tile.y, 2.0);
  float3 color = lerp(float3(0.10, 0.22, 0.35), float3(0.25, 0.75, 0.85), checker);
  return float4(color, 1.0);
}`,
 cpp:JSON.stringify({
  language:'cpp',
  shaderLanguage:'wgsl',
  cpp:`#include <cmath>

// 每帧按 index 0…3 读取 RGBA。运行窗把结果写入帧 uniform 的 cpp 字段。
extern "C" float wenshu_uniform(int index, float time, int frame) {
  const float tint[] = {
    0.65f + 0.30f * std::sin(time),
    0.70f + 0.25f * std::sin(time + 2.0f),
    0.72f + 0.22f * std::sin(time + 4.0f),
    1.0f,
  };
  return tint[index];
}`,
  passes:[
   {
    name:'Source',scale:0.5,
    source:`// 生成输入纹理，供 Tint Pass 作为 SRV 读取。
@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let position = pixel.xy / wenshu.resolution.xy - 0.5;
  let aspect = wenshu.resolution.x / wenshu.resolution.y;
  let p = position * vec2f(aspect, 1.0);
  let light = 0.18 + 0.82 * exp(-10.0 * dot(p, p));
  return vec4f(vec3f(0.18, 0.68, 1.0) * light, 1.0);
}`,
   },
   {
    name:'Tint',kind:'compute',scale:0.5,channels:['Source'],
    source:`// group 0 / binding 0：wenshu 是 uniform（CBV），cpp 是 C++ 返回的 RGBA。
// group 0 / binding 1：channel0 是只读纹理（SRV），来自 Source。
// group 0 / binding 9：wenshuOutput 是只写存储纹理（UAV），由本 Pass 写入。
@compute @workgroup_size(wenshuWorkgroupSize, wenshuWorkgroupSize)
fn main(@builtin(global_invocation_id) thread: vec3u) {
  let size = textureDimensions(wenshuOutput);
  if (any(thread.xy >= size)) { return; }

  let inputPixel = vec2i(thread.xy * textureDimensions(channel0) / size);
  let source = textureLoad(channel0, inputPixel, 0);
  let tint = wenshu.cpp;
  textureStore(wenshuOutput, vec2i(thread.xy), source * tint);
}`,
   },
   {
    name:'Image',channels:['Tint'],
    source:`// 上一 Pass 写入的 UAV 在此 Pass 绑定为只读 SRV。
@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / wenshu.resolution.xy;
  return textureSample(channel0, sampler0, uv);
}`,
   },
  ],
 },null,2),
};
