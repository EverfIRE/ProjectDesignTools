const GLASS = new Set(['additive','translucent']);
export const isBlended = blend => GLASS.has(blend);
export const HDR_FORMAT = 'rgba16float';
export const DEPTH_FORMAT = 'depth32float';
export const VERTEX_LAYOUT = {arrayStride:48,attributes:[
  {format:'float32x3',offset:0,shaderLocation:0},
  {format:'float32x3',offset:12,shaderLocation:1},
  {format:'float32x4',offset:24,shaderLocation:2},
  {format:'float32x2',offset:40,shaderLocation:3}
]};

const frameCode = `
struct Frame {
  viewProjection: mat4x4f,
  cameraTime: vec4f,
  viewport: vec4f,
  environment: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;

struct VertexInput {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) tangent: vec4f,
  @location(3) uv: vec2f,
};
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) tangent: vec4f,
  @location(3) uv: vec2f,
};
@vertex fn meshVertex(input: VertexInput) -> VertexOutput {
  var output: VertexOutput;
  output.position = frame.viewProjection * vec4f(input.position, 1.0);
  output.world = input.position;
  output.normal = input.normal;
  output.tangent = input.tangent;
  output.uv = input.uv;
  return output;
}
`;

const fullscreenCode = `
@vertex fn fullscreen(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let point = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(point * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const SCENE_SHADER = frameCode + fullscreenCode + `
@fragment fn sky(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let uv = position.xy / frame.viewport.xy;
  let bands = smoothstep(0.46, 0.48, uv.x) * 0.05 + smoothstep(0.7, 0.73, uv.x) * 0.07;
  let dark = mix(vec3f(0.024, 0.031, 0.051), vec3f(0.087, 0.117, 0.158), uv.y) + bands;
  let light = mix(vec3f(0.57, 0.66, 0.83), vec3f(0.71, 0.77, 0.82), uv.y) + bands;
  return vec4f(mix(dark, light, frame.environment.x), 1.0);
}
@fragment fn floorColor(input: VertexOutput) -> @location(0) vec4f {
  let world = input.world.xz * 2.0;
  let width = max(fwidth(world), vec2f(0.001));
  let grid = abs(fract(world - 0.5) - 0.5) / width;
  let lines = 1.0 - min(min(grid.x, grid.y), 1.0);
  let falloff = smoothstep(2.4, 9.0, distance(input.world, frame.cameraTime.xyz));
  let shadow = 0.50 + 0.50 * smoothstep(0.1, 1.55, length(input.world.xz));
  let base = mix(vec3f(0.065, 0.081, 0.107), vec3f(0.49, 0.54, 0.59), frame.environment.x);
  let color = base * shadow + vec3f(lines * 0.11 * (1.0 - falloff));
  return vec4f(color, 1.0);
}`;

export const PRESENT_SHADER = fullscreenCode + `
@group(0) @binding(0) var hdr: texture_2d<f32>;
fn displayColor(value: vec3f) -> vec3f {
  let linear = clamp((value * (2.51 * value + 0.03)) / (value * (2.43 * value + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  return select(1.055 * pow(linear, vec3f(1.0 / 2.4)) - 0.055, 12.92 * linear, linear <= vec3f(0.0031308));
}
@fragment fn present(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let linear = max(textureLoad(hdr, vec2i(position.xy), 0).rgb, vec3f(0.0));
  return vec4f(displayColor(linear), 1.0);
}`;

const materialCode = `
@group(0) @binding(1) var sceneDepth: texture_depth_2d;

struct Material {
  baseColor: vec3f,
  metallic: f32,
  roughness: f32,
  normal: vec3f,
  emissive: vec3f,
  opacity: f32,
  opacityMask: f32,
};

fn decodeNormalTexture(value: vec4f) -> vec4f {
  return vec4f(value.rgb * 2.0 - 1.0, value.a);
}
fn viewDirection(input: VertexOutput) -> vec3f {
  return normalize(frame.cameraTime.xyz - input.world);
}
fn baseNormal(input: VertexOutput, frontFace: bool) -> vec3f {
  return normalize(input.normal) * select(-1.0, 1.0, frontFace);
}
fn surfaceNormal(input: VertexOutput, local: vec3f, frontFace: bool) -> vec3f {
  let n = baseNormal(input, frontFace);
  let t = normalize(input.tangent.xyz - n * dot(input.tangent.xyz, n));
  let b = cross(n,t) * input.tangent.w;
  return normalize(t * local.x + b * local.y + n * max(local.z, 0.0001));
}
fn sceneInputDepth(input: VertexOutput) -> f32 {
  return textureLoad(sceneDepth, vec2i(input.position.xy), 0);
}
fn linearDepth(depth: f32) -> f32 {
  let near = frame.viewport.z;
  let far = frame.viewport.w;
  return near * far / max(far - depth * (far - near), 0.00001);
}
fn depthFade(input: VertexOutput, opacity: f32, distance: f32) -> f32 {
  let toScene = linearDepth(sceneInputDepth(input)) - linearDepth(input.position.z);
  return opacity * clamp(toScene / max(distance, 0.0001), 0.0, 1.0);
}

const PI = 3.14159265;
fn fresnelSchlick(cosine: f32, f0: vec3f) -> vec3f {
  return mix(f0, vec3f(1.0), pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0));
}
fn directLight(n: vec3f, v: vec3f, l: vec3f, color: vec3f, metallic: f32, roughness: f32, strength: vec3f) -> vec3f {
  let h = normalize(v + l);
  let nv = max(dot(n, v), 0.001);
  let nl = max(dot(n, l), 0.0);
  let nh = max(dot(n, h), 0.0);
  let vh = max(dot(v, h), 0.0);
  let squareAlpha = pow(roughness, 4.0);
  let denominator = nh * nh * (squareAlpha - 1.0) + 1.0;
  let ndf = squareAlpha / max(PI * denominator * denominator, 0.00001);
  let geometryV = nl * sqrt(nv * nv * (1.0 - squareAlpha) + squareAlpha);
  let geometryL = nv * sqrt(nl * nl * (1.0 - squareAlpha) + squareAlpha);
  let visibility = 0.5 / max(geometryV + geometryL, 0.001);
  let reflection = fresnelSchlick(vh, mix(vec3f(0.04), color, metallic));
  let diffuse = (vec3f(1.0) - reflection) * (1.0 - metallic) * color / PI;
  return strength * nl * (diffuse + ndf * visibility * reflection);
}
fn ambientLight(n: vec3f, v: vec3f, color: vec3f, metallic: f32, roughness: f32) -> vec3f {
  let r = reflect(-v, n);
  let horizon = smoothstep(-0.42, 0.55, r.y);
  let sky = mix(vec3f(0.12, 0.11, 0.12), vec3f(0.42, 0.57, 0.76), horizon);
  let panel = pow(max(dot(r, normalize(vec3f(-1.4, 1.5, 0.65))), 0.0), mix(24.0, 1.4, roughness));
  let environment = sky + vec3f(1.85, 1.75, 1.54) * panel * mix(1.0, 0.32, roughness);
  let reflection = fresnelSchlick(max(dot(n, v), 0.0), mix(vec3f(0.04), color, metallic));
  return environment * reflection * (1.0 - 0.45 * roughness) + (1.0 - metallic) * color * (0.12 + 0.18 * max(n.y, 0.0));
}
fn evaluateLit(input: VertexOutput, material: Material, frontFace: bool) -> vec3f {
  let n = surfaceNormal(input, material.normal, frontFace);
  let v = viewDirection(input);
  let color = max(material.baseColor, vec3f(0.0));
  let metallic = clamp(material.metallic, 0.0, 1.0);
  let roughness = clamp(material.roughness, 0.045, 1.0);
  return ambientLight(n, v, color, metallic, roughness)
    + directLight(n, v, normalize(vec3f(-0.8, 1.6, 1.2)), color, metallic, roughness, vec3f(2.0, 1.74, 1.5))
    + directLight(n, v, normalize(vec3f(0.85, 0.5, -0.9)), color, metallic, roughness, vec3f(0.83, 1.11, 1.6));
}`;

export function materialShader(compiled) {
  const size = Math.max(1,compiled.parameters.length);
  const params = `struct Parameters { values: array<vec4f, ${size}>, };\n@group(1) @binding(0) var<uniform> materialParameters: Parameters;`;
  const textures = compiled.textures.map((_,i) => [
    `@group(1) @binding(${i*2+1}) var materialTexture${i}: texture_2d<f32>;`,
    `@group(1) @binding(${i*2+2}) var materialSampler${i}: sampler;`
  ].join('\n'));
  const lines = [frameCode,materialCode,params,...textures].join('\n').split('\n');
  const diagnostics = new Map();
  for (const helper of compiled.helpers ?? []) {
    const code = helper.source.split('\n');
    code.forEach((_,i) => diagnostics.set(lines.length+i+1,{nodeId:helper.nodeId,line:Math.max(0,i)}));
    lines.push(...code);
  }
  for (const [line,nodeId] of Object.entries(compiled.shaderLines ?? {})) {
    diagnostics.set(lines.length+Number(line)+1,{nodeId});
  }
  // Previously published artifacts keep the surface convention used to draw their cover.
  const base = compiled.shading === 'lit' ? 'evaluateLit(input, material, frontFace)' :
    compiled.surfaceModel ? 'vec3f(0.0)' : 'material.baseColor';
  const alpha = isBlended(compiled.blend) ? 'clamp(material.opacity, 0.0, 1.0)' : '1.0';
  const mask = compiled.blend === 'masked' ? `if (material.opacityMask < ${compiled.maskThreshold}f) { discard; }` : '';
  lines.push(compiled.source, `@fragment fn materialColor(input: VertexOutput, @builtin(front_facing) frontFace: bool) -> @location(0) vec4f {
  let material = evaluateMaterial(input, frontFace);
  if (input.position.z >= sceneInputDepth(input)) { discard; }
  ${mask}
  let color = max(${base} + material.emissive, vec3f(0.0));
  return vec4f(color, ${alpha});
}`);
  return {source:lines.join('\n'),diagnostics};
}

const subtract = (a,b) => a.map((value,i) => value-b[i]);
const dot = (a,b) => a.reduce((sum,value,i) => sum+value*b[i],0);
const normalize = value => value.map(component => component / Math.hypot(...value));
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const NEAR = 0.05, FAR = 35;

export function frameUniforms({yaw,pitch,distance,time,width,height,background}) {
  const target = [0,-0.02,0];
  const eye = [distance*Math.sin(yaw)*Math.cos(pitch),target[1]+distance*Math.sin(pitch),distance*Math.cos(yaw)*Math.cos(pitch)];
  const z = normalize(subtract(eye,target)), x = normalize(cross([0,1,0],z)), y = cross(z,x);
  const view = [x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1];
  const f = 1/Math.tan(Math.PI/7.8), aspect = width/height, depth = FAR/(NEAR-FAR);
  const data = new Float32Array(28);
  for (let column = 0; column < 16; column += 4) {
    data[column] = view[column]*f/aspect;
    data[column+1] = view[column+1]*f;
    data[column+2] = view[column+2]*depth + view[column+3]*NEAR*depth;
    data[column+3] = -view[column+2];
  }
  data.set([...eye,time,width,height,NEAR,FAR,background === 'light' ? 1 : 0,0,0,0],16);
  return data;
}

export function meshGeometry(mesh) {
  const vertices = [], indices = [];
  function quad(center, tangent, down, normal, width, height) {
    const start = vertices.length/12;
    const sign = Math.sign(dot(cross(normal,tangent),down));
    for (const [u,v] of [[0,0],[1,0],[0,1],[1,1]]) {
      const pos = center.map((value,i) => value+(u-0.5)*width*tangent[i]+(v-0.5)*height*down[i]);
      vertices.push(...pos,...normal,...tangent,sign,u,v);
    }
    const order = sign > 0 ? [0,1,2,1,3,2] : [0,2,1,1,2,3];
    indices.push(...order.map(index => index+start));
  }
  if (mesh === 'plane') {
    quad([0,0.02,0],[1,0,0],[0,-1,0],[0,0,1],2.25,1.72);
  } else if (mesh === 'floor') {
    quad([0,-0.74,0],[1,0,0],[0,0,1],[0,1,0],17,17);
  } else if (mesh === 'cube') {
    for (const [normal,tangent] of [
      [[0,0,1],[1,0,0]], [[0,0,-1],[-1,0,0]], [[1,0,0],[0,0,-1]],
      [[-1,0,0],[0,0,1]], [[0,1,0],[1,0,0]], [[0,-1,0],[1,0,0]]
    ]) {
      const center = normal.map((value,i) => value*0.68+(i === 1 ? -0.05 : 0));
      quad(center,tangent,cross(tangent,normal),normal,1.36,1.36);
    }
  } else {
    const rings = 40, segments = 64, radius = 0.82;
    for (let y = 0; y <= rings; y++) {
      const v = y/rings, theta = v*Math.PI;
      for (let x = 0; x <= segments; x++) {
        const u = x/segments, phi = u*2*Math.PI;
        const normal = [Math.sin(theta)*Math.cos(phi),Math.cos(theta),Math.sin(theta)*Math.sin(phi)];
        const position = normal.map((value,i) => value*radius+(i === 1 ? 0.11 : 0));
        vertices.push(...position,...normal,-Math.sin(phi),0,Math.cos(phi),1,u,v);
        if (y < rings && x < segments) {
          const a = y*(segments+1)+x, b = a+1, c = a+segments+1, d = c+1;
          indices.push(a,b,c,b,d,c);
        }
      }
    }
  }
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)};
}
