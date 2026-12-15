import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mayaASCII,mayaBinary} from './helpers/maya.js';
import {verifyProjectAssetBlob,projectAssetMime} from '../public/core/project-asset-types.js';
import {readMayaGeometry} from '../public/maya-worker.js';

test('Maya ASCII validates, applies the parent transform and ignores scripts',async()=>{
  const mime=projectAssetMime('零件.MA','text/plain');
  assert.equal(mime,'model/x-maya-ascii');
  const bytes=Buffer.from(mayaASCII+'\ncreateNode script -n "script";\nsetAttr ".b" -type "string" "throw Error()";\n');
  assert.equal(await verifyProjectAssetBlob(new Blob([bytes]),mime),true);
  assert.equal(await verifyProjectAssetBlob(new Blob(['//Maya ASCII 2024 scene\nother text']),mime),false);
  const result=readMayaGeometry(bytes);
  assert.deepEqual([...result.parts[0].positions],[2,3,4,3,3,4,2,4,4]);
  assert.deepEqual(result.parts[0].min,[2,3,4]);
  assert.deepEqual(result.parts[0].max,[3,4,4]);
  assert.equal(result.parts[0].normals[2],1);
  assert.throws(()=>readMayaGeometry(Buffer.from(mayaASCII.replace('f 3','f -3'))),/MAYA_INVALID/);
  assert.throws(()=>readMayaGeometry(Buffer.from(mayaASCII.replace('0:2','9000000:9000002'))),/MAYA_LIMIT/);
  assert.throws(()=>readMayaGeometry(Buffer.from(mayaASCII.split('createNode mesh')[0])),/MAYA_EMPTY/);
});

for(const width of [4,8])test('Maya binary FOR'+width+' validates container lengths and indexed mesh data',async()=>{
  const mime=projectAssetMime('零件.MB','application/octet-stream');
  assert.equal(mime,'model/x-maya-binary');
  const bytes=mayaBinary(width);
  assert.equal(await verifyProjectAssetBlob(new Blob([bytes]),mime),true);
  assert.equal(await verifyProjectAssetBlob(new Blob([bytes.subarray(0,-1)]),mime),false);
  const result=readMayaGeometry(bytes);
  assert.deepEqual([...result.parts[0].positions],[0,0,0,1,0,0,0,1,0]);
  assert.throws(()=>readMayaGeometry(mayaBinary(width,{count:9000000})),/MAYA_LIMIT/);
  assert.throws(()=>readMayaGeometry(mayaBinary(width,{end:0x60000003})),/MAYA_INVALID/);
  assert.throws(()=>readMayaGeometry(mayaBinary(width,{end:2})),/MAYA_INVALID/);
});
