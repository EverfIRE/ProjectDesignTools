import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createApp} from '../server/app.js';
import {materialResourceAssetIds,rewriteMaterialResourceIds} from '../public/core/material-resource.js';

async function service(t,enabled){
  const dataDir=await mkdtemp(join(tmpdir(),'luojian-material-'));
  const app=await createApp({dataDir,materialPlugin:enabled});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  return 'http://127.0.0.1:'+app.port;
}

test('plugin disabled and enabled without an engine, native build and signalling endpoints retired',async t=>{
  for(const enabled of [false,true]){
    const base=await service(t,enabled);
    const {plugins}=await (await fetch(base+'/api/rendering/plugins')).json();
    assert.deepEqual(plugins,[{id:'material',title:'WebGPU 材质',status:enabled?'ready':'disabled'}]);
    assert.equal((await fetch(base+'/api/rendering/prototypes?action=templates')).status,404);
    assert.equal((await fetch(base+'/unreal-player.html')).status,404);
    for(const action of ['inspect','capabilities','export','exportBundle']){
      assert.equal((await fetch(base+'/api/rendering/materials?action='+action,{method:'POST'})).status,404);
    }
  }
});

test('backup remaps published texture aliases independently from the immutable artifact and source text',()=>{
  const id=n=>'a_'+String(n).repeat(32);
  const record={version:1,graph:{title:id(9),nodes:[{assetId:id(1)}]},source:{archiveAssetId:id(2)},
    report:{pendingImport:{original:{archiveAssetId:id(6)},report:{issues:[]}}},
    published:{artifactAssetId:id(3),coverAssetId:id(4),bindings:{[id(1)]:id(1)}}};
  const project={resources:[{type:'webgl',language:'material',content:JSON.stringify(record)}]};
  assert.deepEqual(new Set(materialResourceAssetIds(project)),new Set([1,2,3,4,6].map(id)));
  rewriteMaterialResourceIds(project,new Map([[id(1),id(5)],[id(6),id(8)],[id(9),id(7)]]));
  const updated=JSON.parse(project.resources[0].content);
  assert.equal(updated.graph.title,id(9));assert.equal(updated.graph.nodes[0].assetId,id(5));
  assert.deepEqual(updated.published.bindings,{[id(1)]:id(5)});
  assert.equal(updated.report.pendingImport.original.archiveAssetId,id(8));
});

