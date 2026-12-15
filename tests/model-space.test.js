import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../public/vendor/three/model.js';
import {orientedAxes,axisMatrix,convertAxes,sourceSpace,modelSpace} from '../public/model-space.js';
import {rulerStep,rulerUnits} from '../public/model-ruler.js';
import {readMayaGeometry} from '../public/maya-worker.js';
import {mayaASCII,mayaBinary} from './helpers/maya.js';

test('the 48 signed bases map authored marks onto the same original point, including legacy Y-up poses',()=>{
  const original=new T.Vector3(1,2,3);
  const all=new Set();
  for(const up of [1,2,3,-1,-2,-3])for(const front of [1,2,3,-1,-2,-3])for(const mirror of [true,false]){
    if(Math.abs(up)===Math.abs(front))continue;
    const axes=orientedAxes(up,front,mirror);
    const basis=axisMatrix(T,axes);
    all.add(axes.join());
    assert.equal(basis.determinant(),mirror?-1:1);
    const current=original.clone().applyMatrix4(basis);
    assert.deepEqual(current.toArray(),axes);
    assert.deepEqual(current.clone().applyMatrix4(convertAxes(T,axes,undefined)),original);
    assert.deepEqual(current.clone().applyMatrix4(convertAxes(T,axes,[1,3,-2])).toArray(),[1,3,-2]);
  }
  assert.equal(all.size,48);
});

test('FBX GlobalSettings survive root collapse; exact sizes include node transforms, up and physical units',()=>{
  const props={UpAxis:2,UpAxisSign:1,CoordAxis:0,CoordAxisSign:1,FrontAxis:1,FrontAxisSign:-1,UnitScaleFactor:100};
  const text=`; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7400
}
GlobalSettings:  {
	Properties70:  {
${Object.entries(props).map(([key,value])=>'		P: "'+key+'", "'+(key==='UnitScaleFactor'?'double':'int')+'", "", "",'+value).join('\n')}
	}
}
Objects:  {
	Geometry: 1, "Geometry::Demo", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,2,0,0,0,3,4
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
	}
	Model: 2, "Model::Demo", "Mesh" {
		Version: 232
	}
	Model: 3, "Model::Root", "Null" {
		Properties70:  {
			P: "Lcl Scaling", "Lcl Scaling", "", "A",2,1,2
			P: "Lcl Translation", "Lcl Translation", "", "A",4,5,6
		}
	}
}
Connections:  {
	C: "OO",1,2
	C: "OO",2,3
	C: "OO",3,0
}
`;
  const model=new T.FBXLoader().parse(new TextEncoder().encode(text).buffer,'');
  assert.deepEqual(model.userData.fbxSpace,props);
  const source=sourceSpace(model.userData);
  assert.deepEqual(source,{axes:[1,3,-2],mm:1000});
  const space=modelSpace(T,model,source),units=rulerUnits(space,'cm');
  assert.equal(units.label,'cm');
  assert.deepEqual(space.box().getSize(new T.Vector3()).multiplyScalar(units.factor).toArray().map(Math.round),[400,800,300]);
  assert.ok(space.box().getCenter(new T.Vector3()).length()<1e-10);
  space.configure([1,2,3],1000);
  assert.deepEqual(space.box().getSize(new T.Vector3()).multiplyScalar(units.factor).toArray().map(Math.round),[400,300,800]);
  assert.deepEqual(sourceSpace({fbxSpace:{...props,CoordAxisSign:-1}}).axes,[-1,3,-2]);
});

test('OBJ comments supply optional units; anonymous coordinates remain explicitly unitless until calibrated',()=>{
  assert.deepEqual(sourceSpace({},'# Blender 5.0\n'),{axes:[1,2,3],mm:null});
  assert.deepEqual(sourceSpace({},'# up axis: Z\n# file units: millimetres\n'),{axes:[1,3,-2],mm:1});
  assert.deepEqual(rulerUnits({mm:null,unitsPerRadius:3},'cm'),{label:'模型单位',factor:3});
  assert.deepEqual(rulerUnits({mm:25.4,unitsPerRadius:2},'mm'),{label:'mm',factor:50.8});
  assert.equal(rulerStep(100,210),10);
  assert.equal(rulerStep(.01,210),.001);
});

test('Maya preserves scene scale and axis hints independently of world-space placement',()=>{
  const scene=readMayaGeometry(Buffer.from(mayaASCII.replace('requires','currentUnit -l m;\nupAxis -axis z;\nrequires')));
  assert.deepEqual(sourceSpace({mayaSpace:scene.space}),{axes:[1,3,-2],mm:1000});
  assert.deepEqual(scene.parts[0].min,[2,3,4]);
  assert.deepEqual(readMayaGeometry(mayaBinary()).space,{up:2,mm:10});
});
