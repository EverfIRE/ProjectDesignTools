import assert from 'node:assert/strict';
import test from 'node:test';
import {openPortableZip} from '../public/core/portable-archive.js';
import {exportMaterialBundle,importMaterialBundle} from '../public/material-workspace.js';
import {materialIds} from '../public/core/material-resource.js';

test('standalone material ZIP restores source, pending original, texture, cover and published binding',async()=>{
  const id=n=>'a_'+String(n).repeat(32);
  const record={version:1,graph:{title:'材质',nodes:[{id:'sample',assetId:id(1)}]},source:{archiveAssetId:id(2)},
    report:{pendingImport:{original:{archiveAssetId:id(3)}}},
    published:{revision:1,artifactAssetId:id(4),coverAssetId:id(5),bindings:{[id(1)]:id(1)}}};
  const types=['image/png','application/zip','application/zip','text/plain','image/png'];
  const source=new Map(types.map((type,index)=>[id(index+1),new Blob(['payload-'+index],{type})]));
  const bundle=await exportMaterialBundle({name:'Example',content:JSON.stringify(record)},()=>({readAsset:async key=>({blob:source.get(key)})}));
  const zip=await openPortableZip(bundle);
  const restored=new Map();
  const result=await importMaterialBundle(zip,()=>({storeAsset:async item=>restored.set(item.id,item.blob)}));
  const copy=JSON.parse(result.content);
  assert.equal(result.name,'Example');
  assert.equal(restored.size,5);
  assert.deepEqual(materialIds(copy),new Set(restored.keys()));
  assert.equal(copy.published.bindings[id(1)],copy.graph.nodes[0].assetId);
  assert.equal(await restored.get(copy.report.pendingImport.original.archiveAssetId).text(),'payload-2');
  assert.equal(await restored.get(copy.published.coverAssetId).text(),'payload-4');
});
