// The rows of this signed permutation map source coordinates to display
// coordinates (right, up, towards the viewer). Never bake it into vertex data.
export const IDENTITY_AXES=Object.freeze([1,2,3]);
export const LENGTH_UNITS=Object.freeze({mm:1,cm:10,m:1000,in:25.4,ft:304.8});
const validAxis=n=>Number.isInteger(n)&&n!==0&&Math.abs(n)<=3;
const defaultFront=up=>Math.abs(up)===3?-2:3;
export function orientedAxes(up,front,mirror=false){
  if(!validAxis(up))up=2;
  if(!validAxis(front)||Math.abs(front)===Math.abs(up))front=defaultFront(up);
  const u=Math.abs(up),f=Math.abs(front);
  const right=(6-u-f)*Math.sign(up*front)*((u%3)+1===f?1:-1);
  return [mirror?-right:right,up,front];
}
export function axisMatrix(T,axes=IDENTITY_AXES){
  const rows=axes.flatMap(axis=>[1,2,3,0].map(index=>Math.abs(axis)===index?Math.sign(axis):0));
  return new T.Matrix4().set(...rows,0,0,0,1);
}
export function convertAxes(T,from,to){
  return axisMatrix(T,to).multiply(axisMatrix(T,from).transpose());
}
function unitMm(text){
  const unit=text?.toLowerCase();
  if(Object.hasOwn(LENGTH_UNITS,unit))return LENGTH_UNITS[unit];
  return /^(?:millimet(?:er|re)s?|毫米)$/.test(unit)?1:/^(?:centimet(?:er|re)s?|厘米)$/.test(unit)?10:
    /^(?:met(?:er|re)s?|米)$/.test(unit)?1000:/^(?:inch|inches|英寸)$/.test(unit)?25.4:
    /^(?:feet|foot|英尺)$/.test(unit)?304.8:null;
}
export function sourceSpace({fbxSpace,mayaSpace},objHeader=''){
  if(fbxSpace){
    const signed=name=>(fbxSpace[name+'Axis']+1)*(fbxSpace[name+'AxisSign']===-1?-1:1);
    const up=signed('Up'),right=signed('Coord'),front=signed('Front');
    let axes=orientedAxes(up,front);
    if(validAxis(right)&&Math.abs(right)===Math.abs(axes[0]))axes[0]=right;
    const mm=fbxSpace.UnitScaleFactor*10;
    return {axes,mm:mm>0&&Number.isFinite(mm)?mm:null};
  }
  if(mayaSpace)return {axes:orientedAxes(mayaSpace.up),mm:mayaSpace.mm};
  // OBJ has no required physical unit or axis convention. Respect explicit
  // comments only. An exporter name by itself is not a coordinate system.
  const axis=objHeader.match(/^\s*#\s*(?:up[-_ ]?axis|up)\s*[:=]\s*([+-]?[xyz])\b/im)?.[1];
  const up=axis?('XYZ'.indexOf(axis.at(-1).toUpperCase())+1)*(axis[0]==='-'?-1:1):2;
  const units=objHeader.match(/^\s*#\s*(?:file\s+)?units?\s*[:=]\s*([a-zA-Z]+|毫米|厘米|米|英寸|英尺)/im)?.[1];
  return {axes:orientedAxes(up),mm:unitMm(units)};
}

export function modelSpace(T,model,source,storageKey){
  // Retain the original viewer's framing exactly, including its conservative
  // bounding sphere. A tighter extent used by the ruler must not move decals.
  const bounds=new T.Box3().setFromObject(model);
  const radius=bounds.getSize(new T.Vector3()).length()/2;
  if(!(radius>0&&Number.isFinite(radius)))throw Error('模型没有可显示的几何体。');
  const center=bounds.getCenter(new T.Vector3());
  const root=new T.Group(),offset=new T.Group();
  root.matrixAutoUpdate=false;
  offset.position.copy(center).negate();
  offset.scale.setScalar(1/radius);
  offset.position.multiplyScalar(1/radius);
  offset.add(model);root.add(offset);
  // Maya and OBJ already supply exact world-aligned bounds. FBX may have
  // nested, rotated nodes; compute its tight bounds just once when requested.
  let rawBox,axes,mm;
  function orient(next){
    axes=next;
    root.matrix.copy(axisMatrix(T,next));
    root.matrixWorldNeedsUpdate=true;
  }
  let saved;
  try{if(storageKey)saved=JSON.parse(localStorage.getItem(storageKey));}catch{}
  const valid=saved?.axes?.length===3&&Array.isArray(saved.axes)&&saved.axes.every(validAxis)&&
    new Set(saved.axes.map(Math.abs)).size===3;
  orient(valid?saved.axes:source.axes);
  mm=Object.values(LENGTH_UNITS).includes(saved?.mm)?saved.mm:source.mm;
  return {
    root,source,orient,
    get axes(){return axes;},get mm(){return mm;},
    get unitsPerRadius(){return radius;},
    box(){
      if(!rawBox){
        root.updateMatrixWorld(true);
        rawBox=model.userData.fbxSpace?new T.Box3().setFromObject(model,true).applyMatrix4(axisMatrix(T,axes).transpose()):
          bounds.clone().applyMatrix4(offset.matrix);
      }
      return rawBox.clone().applyMatrix4(root.matrix);
    },
    configure(next,linear){
      orient(next);
      mm=linear;
      try{
        if(storageKey)localStorage.setItem(storageKey,JSON.stringify({axes,mm}));
        return true;
      }catch{return false;}
    }
  };
}
