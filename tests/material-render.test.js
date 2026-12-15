import test from 'node:test';
import assert from 'node:assert/strict';
import {compileMaterialGraph, materialSamples, materialAssetIds, rewriteMaterialAssetIds} from '../public/core/material-graph.js';

test('every sample produces code and a unique parameter binding for each named value', () => {
  const samples = materialSamples();
  assert.deepEqual([...new Set(samples.map(graph => graph.blend))].sort(), ['additive', 'masked', 'opaque', 'translucent']);
  for (const graph of samples) {
    const material = compileMaterialGraph(graph);
    assert.match(material.source, /fn evaluateMaterial/);
    for (const parameter of material.parameters) assert.equal(parameter.offset % 16, 0);
    assert.equal(new Set(material.parameters.map(parameter => parameter.name)).size, material.parameters.length);
  }
});

test('generated C++ names each typed parameter and checks byte offsets shared with WGSL', () => {
  const animated = compileMaterialGraph(materialSamples().find(graph => graph.id === 'animated-metal'));
  assert.equal(animated.cppMode, 'typed');
  assert.match(animated.cpp, /alignas\(16\) MaterialFloat4 p_BaseColor;/);
  assert.match(animated.cpp, /offsetof\(MaterialParameters, p_BaseColor\) == 0/);
  assert.match(animated.cpp, /offsetof\(MaterialParameters, p_Roughness\) == 32/);
  assert.match(animated.cpp, /sizeof\(MaterialParameters\) == 48/);
  assert.match(animated.cpp, /updateMaterial\(materialParameters, time, frame\)/);
  assert.match(animated.source, /materialParameters\.values\[2\]\.x/);
});

test('cycles identify the node and scalar output uses the first channel only', () => {
  const graph = {nodes:[{id:'bright',type:'vec3',value:[1,0.5,0.25]}],outputs:{opacity:{node:'bright'}}};
  assert.match(compileMaterialGraph(graph).source, /material\.opacity = node_0\.x;/);
  graph.nodes[0] = {id:'bright',type:'add',inputs:{a:{node:'bright'}}};
  assert.throws(() => compileMaterialGraph(graph), error => error.nodeId === 'bright' && /循环/.test(error.message));
});

test('imported Fresnel consumes its explicit world normal without a tangent-space transform', () => {
  const normal = {id:'direction',type:'vec3',value:[0,0,2]};
  const fresnel = {id:'rim',type:'fresnel',normalSpace:'world',inputs:{normal:{node:'direction'}}};
  const graph = {nodes:[normal,fresnel],outputs:{emissive:{node:'rim'}}};
  const world = compileMaterialGraph(graph).source;
  assert.match(world,/abs\(1\.0f - max\(dot\(viewDirection\(input\), node_\d+\), 0\.0f\)\)/);
  assert.doesNotMatch(world,/surfaceNormal\(/);
  fresnel.normalSpace = 'tangent';
  assert.match(compileMaterialGraph(graph).source,/surfaceNormal\(input, node_\d+, frontFace\)/);
});

test('texture references include unused nodes and instance overrides', () => {
  const graph = {nodes:[{id:'tex',type:'textureParameter',name:'Tint',assetId:'old'}],
    instances:[{id:'one',parameters:{Tint:'alternate'}}]};
  assert.deepEqual(materialAssetIds(graph).sort(), ['alternate', 'old']);
  assert.deepEqual(materialAssetIds(rewriteMaterialAssetIds(graph, {old:'new', alternate:'second'})).sort(), ['new', 'second']);
  assert.equal(graph.nodes[0].assetId, 'old');
});
