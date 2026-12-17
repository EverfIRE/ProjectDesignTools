import {pens} from './pen-tools.js';
import {convertAxes,IDENTITY_AXES} from './model-space.js';

// A decal projected from the author's camera. The fixed depth image selects
// only the originally visible surface. The normal view depth test still hides
// marked fragments behind other objects as the reviewer orbits the model.
const vertexShader=`
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform mat4 projectionFromNote;
varying vec4 notePosition;
void main(){
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vec4 pos = vec4(transformed,1.);
  notePosition = projectionFromNote * modelMatrix * pos;
  gl_Position = projectionMatrix * modelViewMatrix * pos;
}`;
const fragmentShader=`
uniform sampler2D mask;
uniform sampler2D depthMap;
uniform vec2 pixel;
uniform vec3 ink;
varying vec4 notePosition;
void main(){
  vec3 uvz=notePosition.xyz/notePosition.w*.5+.5;
  vec3 dx=dFdx(uvz);
  vec3 dy=dFdy(uvz);
  if(notePosition.w<=0. || any(lessThan(uvz,vec3(0.))) || any(greaterThan(uvz,vec3(1.)))) discard;
  float coverage=texture2D(mask,uvz.xy).a;
  if(coverage<.01)discard;
  // Project depth to the sampled texel's centre to keep slanted surfaces
  // continuous without letting a broad depth epsilon paint hidden faces.
  vec2 delta=(floor(uvz.xy/pixel)+.5)*pixel-uvz.xy;
  vec3 normal=cross(dx,dy);
  float correction=abs(normal.z)>1.e-12?dot(normal.xy,delta)/normal.z:0.;
  float visible=texture2D(depthMap,uvz.xy).x;
  if(visible==1.||abs(uvz.z-correction-visible)>0.000002)discard;
  gl_FragColor=vec4(ink,.70*coverage);
}`;

export function paintStroke(ctx,stroke,color='#fff'){
  if(stroke.tool==='bubble')return;
  const {width:w,height:h}=ctx.canvas;
  const [[x,y],end]=stroke.points;
  ctx.fillStyle=ctx.strokeStyle=color;
  if(stroke.tool==='box'){
    if(end)ctx.fillRect(x*w,y*h,(end[0]-x)*w,(end[1]-y)*h);
    return;
  }
  ctx.lineWidth=stroke.width*h;
  ctx.save();
  ctx.globalAlpha*=pens[stroke.pen]?.opacity ?? 1;
  ctx.lineJoin='round';
  ctx.lineCap=stroke.pen==='highlighter'?'square':'round';
  ctx.beginPath();
  if(stroke.points.length===1){
    ctx.arc(x*w,y*h,ctx.lineWidth/2,0,Math.PI*2);
    ctx.fill();
  }else{
    ctx.moveTo(x*w,y*h);
    for(const [u,v] of stroke.points)ctx.lineTo(u*w,v*h);
    ctx.stroke();
  }
  ctx.restore();
}

export function modelProjection({T,scene,renderer,camera,radius,center,controls,draw,space,stage}){
  const size=1024;
  const mask=document.createElement('canvas'),ctx=mask.getContext('2d',{willReadFrequently:true});
  const texture=new T.CanvasTexture(mask);
  texture.generateMipmaps=false;
  texture.minFilter=T.NearestFilter;
  const depth=new T.MeshDepthMaterial({side:T.DoubleSide});
  const reference=new T.PerspectiveCamera(38,1,radius/1000,radius*200);
  const uniforms={
    projectionFromNote:{value:new T.Matrix4()}, mask:{value:texture},depthMap:{value:null},
    ink:{value:new T.Vector3()},pixel:{value:new T.Vector2()}
  };
  const overlay=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,side:T.DoubleSide,
    depthWrite:false,polygonOffset:true,polygonOffsetFactor:-.5,polygonOffsetUnits:-1,transparent:true});
  overlay.forceSinglePass=true;
  let target,active=false,pose,poseAxes;
  const normalized=v=>v.clone().sub(center).multiplyScalar(1/radius).toArray();
  const restore=(v,coords)=>v.fromArray(coords).multiplyScalar(radius).add(center);
  function capture(){
    return {eye:normalized(camera.position),target:normalized(controls.target),aspect:camera.aspect,
      ...(space.axes.some((n,i)=>n!==i+1)?{axes:space.axes.slice()}:{})};
  }
  function recall(view){
    const toViewer=convertAxes(T,view.axes,space.axes);
    restore(camera.position,view.eye).applyMatrix4(toViewer);
    restore(controls.target,view.target).applyMatrix4(toViewer);
    controls.update();draw();
  }
  function project(view){
    if(pose===view&&poseAxes===space.axes)return;
    pose=view;poseAxes=space.axes;
    const w=Math.max(1,Math.round(size*Math.min(1,view.aspect)));
    const h=Math.max(1,Math.round(size*Math.min(1,1/view.aspect)));
    if(!target||target.width!==w||target.height!==h){
      target?.dispose();
      target=new T.WebGLRenderTarget(w,h,{depthTexture:new T.DepthTexture(w,h)});
      uniforms.depthMap.value=target.depthTexture;
      uniforms.pixel.value.set(1/w,1/h);
      mask.width=w;mask.height=h;
    }
    restore(reference.position,view.eye);
    reference.aspect=view.aspect;
    reference.lookAt(restore(new T.Vector3(),view.target));
    reference.updateProjectionMatrix();
    reference.updateMatrixWorld();
    // The author may have used a different up axis or handedness. Render the
    // reference depth in that basis, then project today's vertices into it.
    uniforms.projectionFromNote.value.multiplyMatrices(reference.projectionMatrix,reference.matrixWorldInverse)
      .multiply(convertAxes(T,poseAxes,view.axes));
    const previous=renderer.getRenderTarget();
    try{
      space.orient(view.axes??IDENTITY_AXES);
      scene.overrideMaterial=depth;
      renderer.setRenderTarget(target);
      renderer.render(scene,reference);
    }finally{
      space.orient(poseAxes);
      renderer.setRenderTarget(previous);
      scene.overrideMaterial=null;
    }
  }
  function intersects(line){
    // Read only the bounds of the finished stroke. A click on a small
    // detail should not transfer two 1024² images back from the GPU.
    const {width:w,height:h}=mask;
    const pad=line.tool==='box'?0:Math.ceil(line.width*h/2);
    let left=w,top=h,right=0,bottom=0;
    for(const [u,v] of line.points){
      left=Math.min(left,Math.floor(u*w)-pad);
      right=Math.max(right,Math.ceil(u*w)+pad);
      top=Math.min(top,Math.floor(v*h)-pad);
      bottom=Math.max(bottom,Math.ceil(v*h)+pad);
    }
    left=Math.max(0,left);top=Math.max(0,top);
    right=Math.min(w,right);bottom=Math.min(h,bottom);
    const width=right-left,height=bottom-top;
    if(!width||!height)return false;
    const shape=ctx.getImageData(left,top,width,height).data;
    const pixels=new Uint8Array(shape.length);
    renderer.readRenderTargetPixels(target,left,h-bottom,width,height,pixels);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      if(shape[(y*width+x)*4+3]&&pixels[((height-y-1)*width+x)*4+3])return true;
    }
    return false;
  }
  const caster=new T.Raycaster();
  const bubbles=[];
  function addBubble(stroke,note){
    const [[x,y]]=stroke.points;
    caster.setFromCamera(new T.Vector2(x*2-1,1-y*2),reference);
    caster.ray.applyMatrix4(convertAxes(T,note.camera.axes,space.axes));
    space.root.updateMatrixWorld(true);
    const hit=caster.intersectObject(space.root,true).find(hit=>hit.object.isMesh);
    if(!hit)return;
    const tag=document.createElement('span');
    tag.className='review-bubble';
    tag.classList.toggle('is-resolved',!!note.done);
    const label=document.createElement('span');
    label.textContent=note.text||'气泡 '+(bubbles.length+1);
    tag.append(label);
    stage.append(tag);
    bubbles.push({tag,anchor:hit.point});
  }
  function renderBubbles(visible){
    for(const {tag,anchor} of bubbles){
      tag.hidden=true;
      if(!visible)continue;
      const p=anchor.clone().project(camera);
      if(Math.abs(p.x)>1||Math.abs(p.y)>1||Math.abs(p.z)>1)continue;
      caster.setFromCamera(new T.Vector2(p.x,p.y),camera);
      const hit=caster.intersectObject(space.root,true).find(hit=>hit.object.isMesh);
      if(!hit||hit.point.distanceTo(anchor)>radius*.001)continue;
      tag.style.left=(p.x+1)*50+'%';
      tag.style.top=(1-p.y)*50+'%';
      tag.classList.toggle('to-left',p.x>0);
      tag.classList.toggle('below',p.y>.7);
      tag.hidden=false;
    }
  }
  function show(note,checkHit=false){
    for(const {tag} of bubbles)tag.remove();
    bubbles.length=0;
    active=false;
    if(note?.strokes.length){
      project(note.camera);
      ctx.clearRect(0,0,mask.width,mask.height);
      for(const stroke of note.strokes){
        if(stroke.tool==='bubble')addBubble(stroke,note);
        else paintStroke(ctx,stroke);
      }
      active=note.strokes.some(stroke=>stroke.tool!=='bubble')&&(!checkHit||intersects(note.strokes[0]));
      if(active)texture.needsUpdate=true;
      uniforms.ink.value.set(...(note.done?[.01,.76,.57]:[1,.22,.03]));
    }
    draw();
    return active||bubbles.length>0;
  }
  function render(visible=true){
    renderBubbles(visible);
    if(!active||!visible)return;
    const clear=renderer.autoClear;
    try{
      renderer.autoClear=false;
      scene.overrideMaterial=overlay;
      renderer.render(scene,camera);
    }finally{
      scene.overrideMaterial=null;
      renderer.autoClear=clear;
    }
  }
  function dispose(){
    active=false;
    for(const {tag} of bubbles)tag.remove();
    texture.dispose();depth.dispose();overlay.dispose();target?.dispose();
  }
  return {capture,recall,show,render,dispose};
}
