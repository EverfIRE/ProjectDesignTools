export const mayaASCII=`//Maya ASCII 2024 scene
requires maya "2024";
createNode transform -n "master";
setAttr ".t" -type "double3" 2 3 4;
createNode mesh -n "masterShape" -p "master";
setAttr -s 3 ".vt[0:2]" -type "float3" 0 0 0 1 0 0 0 1 0;
setAttr -s 3 ".ed[0:2]" 0 1 0 1 2 0 2 0 0;
setAttr -s 1 ".fc[0]" -type "polyFaces" f 3 0 1 2;
`;

export function mayaBinary(width=8,{end=0x60000002,count=9}={}){
  const word=(n,float=false)=>{
    const result=Buffer.alloc(4);
    if(float)result.writeFloatBE(n);else result.writeUInt32BE(n);
    return result;
  };
  const chunk=(tag,...values)=>{
    const bytes=Buffer.concat(values.map(value=>typeof value==='string'?Buffer.from(value,'latin1'):value));
    return Buffer.concat([Buffer.from(tag),Buffer.alloc(width*2-8),word(bytes.length),bytes,
      Buffer.alloc(tag.startsWith('FOR')?0:(width-bytes.length%width)%width)]);
  };
  const group=(...args)=>chunk('FOR'+width,...args);
  return group('Maya',group('HEAD',chunk('VERS','2020')),
    group('XFRM',chunk('CREA','\x8ccube\0')),
    group('DMSH',chunk('CREA','\x04shape\0cube\0'),
      chunk('MESH','o\0 ',word(count),...[0,0,0,1,0,0,0,1,0].map(n=>word(n,true)),
        ...[6,0,1,1,2,2,0,3,0,1,end].map(n=>word(n)))));
}
