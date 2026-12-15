import {BufferGeometry,BufferAttribute} from './vendor/three/model.js';
import {mayaSceneOf,buildMayaModel} from './vendor/three/maya.js';

// Only numeric geometry and a few display properties cross this worker boundary.
// No MEL, Python, plug-ins, textures or file references are ever evaluated.
const limit=()=>{throw Error('MAYA_LIMIT');};
const invalid=()=>{throw Error('MAYA_INVALID');};
const maxVertices=1_000_000;
const readNumber=(node,key)=>node?.attrs.get(key)?.[0]?.values[0];

// A cached Maya binary MESH contains big-endian float positions, edge
// endpoints, and directed edge loops. Convert to the same vt/ed/fc arrays
// used by ASCII so transforms, instancing and material groups stay shared.
function unpackMesh(node) {
  const bytes=node.meshBytes, view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  let offset=0;
  const word=()=>{const n=view.getUint32(offset);offset+=4;return n;};
  function length(stride,max) {
    const n=word();
    if(n>max)limit();
    if(!n||n%stride||n*4>bytes.length-offset)invalid();
    return n;
  }
  const vt=[],ed=[],fc=[];
  const coordinates=length(3,maxVertices*3);
  for(let i=0;i<coordinates;i++){
    vt.push(view.getFloat32(offset));offset+=4;
  }
  const endpoints=length(2,maxVertices*6);
  for(let i=0;i<endpoints;i+=2){
    const a=word()&0x3fffffff,b=word()&0x3fffffff;
    if(a*3>=coordinates||b*3>=coordinates)invalid();
    ed.push(a,b,0);
  }
  const entries=length(1,maxVertices*4);
  let loop=[];
  for(let i=0;i<entries;i++){
    const ref=word(),edge=ref&0x1fffffff;
    if(edge*2>=endpoints||loop.length>=8192)invalid();
    loop.push(ref&0x80000000?-edge-1:edge);
    if(ref&0x40000000){
      if(loop.length<3)invalid();
      fc.push('f',loop.length,...loop);
      loop=[];
    }
  }
  if(loop.length||!fc.length)invalid();
  for(const [attr,values] of Object.entries({vt,ed,fc})) node.attrs.set(attr,[{start:0,values}]);
}

function guardScene(scene) {
  if(scene.nodes.size>50000||scene.connections.length>150000)limit();
  let work=0;
  for(const node of scene.nodes.values()){
    if(node.meshBytes&&!node.attrs.has('fc'))unpackMesh(node);
    if(node.type==='mesh'){
      for(const [key,pieces] of node.attrs){
        if(!['fc','vt','ed','pt'].includes(key))continue;
        for(const piece of pieces){
          if((piece.start??0)>maxVertices*(key==='vt'?1:3))limit();
          if(key==='fc'){
            // Negative face/UV counts could otherwise move the reader backwards.
            for(let i=0;i<piece.values.length;i++){
              const tag=piece.values[i];
              const count=['f','h'].includes(tag)?1:['mu','mh','mf'].includes(tag)?2:0;
              if(!count)continue;
              const n=piece.values[i+count];
              if(!Number.isSafeInteger(n)||n<0||i+count+n>=piece.values.length)invalid();
              if(n>8192)limit();
              i+=count+n;
            }
          }
          work+=piece.values.length;
        }
      }
    } else if(node.type.startsWith('poly')){
      for(const attr of ['sw','sh','sd','sa']){
        const n=readNumber(node,attr);
        if(n!==undefined&&(!Number.isFinite(n)||Math.abs(n)>256))limit();
      }
    }
    if(work>12000000)limit();
  }
}

function baseShapes(scene){
  // When e.g. a skinCluster is unavailable, a stored intermediate shape is
  // usable as a bind-pose review surface. Never claim it is the animated mesh.
  const originals=new Set();
  for(const shape of scene.nodes.values()){
    if(shape.type!=='mesh'||readNumber(shape,'io')||shape.attrs.has('fc'))continue;
    const original=scene.nodes.get(shape.path+'Orig');
    if(original?.type==='mesh'&&readNumber(original,'io'))originals.add(original);
  }
  return originals;
}

export function readMayaGeometry(bytes) {
  if(bytes.length>100*1024*1024)limit();
  if(bytes[0]!==70&&bytes.length>32*1024*1024)limit();
  const scene=mayaSceneOf(bytes,'Maya');
  guardScene(scene);
  let result=buildMayaModel(scene,'Maya');
  let bindPose=false;
  if(!result.parts.length){
    const originals=baseShapes(scene);
    if(originals.size){
      for(const node of scene.nodes.values()){
        if(node.type==='mesh')node.attrs.set('io',[{start:null,values:[originals.has(node)?0:1]}]);
      }
      result=buildMayaModel(scene,'Maya');
      bindPose=true;
    }
  }
  const parts=[];
  for(const {name,color,faces,tag} of result.parts){
    if(!faces.length||tag==='hidden')continue;
    if(parts.length>=4096)limit();
    const positions=new Float32Array(faces.length*9);
    let i=0;
    for(const face of faces){
      if(face.length!==9)invalid();
      for(const value of face){
        if(!Number.isFinite(value)||Math.abs(value)>1e15)invalid();
        positions[i++]=value;
      }
    }
    const rgb=color&&[color.r,color.g,color.b].every(Number.isFinite)?[color.r,color.g,color.b]:null;
    // Transfer render-ready buffers and bounds. A large mesh should not stall
    // the editing thread doing a second vertex pass on first draw.
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new BufferAttribute(positions,3));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const {min,max}=geometry.boundingBox,{center,radius}=geometry.boundingSphere;
    parts.push({name:name.slice(0,255),positions,rgb,normals:geometry.attributes.normal.array,
      min:min.toArray(),max:max.toArray(),center:center.toArray(),radius});
  }
  if(!parts.length)throw Error('MAYA_EMPTY');
  const omitted=Object.values(result.skipped).some(Boolean)||scene.references.length>0||
    result.warnings.some(w=>/holes|without vertices|do not close|left out/.test(w));
  // The mesh buffers retain source units. Do not apply the unit scale twice.
  const axisInfo=scene.fileInfo.find(([key])=>/^upAxis$/i.test(key))?.[1];
  const up=axisInfo??(bytes[0]!==70&&new TextDecoder().decode(bytes.subarray(0,65536))
    .match(/^\s*upAxis\s+-(?:ax|axis)\s+["']?([yz])["']?\s*(?:;|-)/im)?.[1]);
  return {parts,bindPose,omitted,space:{up:/^z$/i.test(up)?3:2,
    mm:result.warnings.some(w=>w.startsWith('the linear unit '))?null:result.frame.mm}};
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=({data})=>{
    try{
      const result=readMayaGeometry(new Uint8Array(data));
      self.postMessage(result,result.parts.flatMap(part=>[part.positions.buffer,part.normals.buffer]));
    }catch(error){
      self.postMessage({error:['MAYA_LIMIT','MAYA_EMPTY'].includes(error.message)?error.message:'MAYA_INVALID'});
    }
  };
}
