/** Page icons stay portable strings: existing text, or a bounded static PNG. */
export const PAGE_ICON_LIMITS = Object.freeze({textLength:16,maxSide:128,maxBytes:32*1024,sourceBytes:10*1024*1024,sourceSide:8192,sourcePixels:16*1024*1024});
const PREFIX='data:image/png;base64,';
/** Public action/OpenAPI contract; byte-level checks remain in validatePageIcon. */
export const PAGE_ICON_SCHEMA = Object.freeze({
  description:'文字或 emoji（最多 16 个 UTF-16 code units），或最长边 128px、PNG 数据不超过 32 KiB 的静态 PNG data URL；服务器另行验证图片字节。',
  anyOf:[
    {type:'string',maxLength:PAGE_ICON_LIMITS.textLength},
    {type:'string',maxLength:PREFIX.length+4*Math.ceil(PAGE_ICON_LIMITS.maxBytes/3),pattern:'^data:image/png;base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$'},
  ],
});
const SIGNATURE=[137,80,78,71,13,10,26,10];
const invalid=()=>new Error('页面图标必须是 16 个字符以内的文字，或最长边 128 像素、32 KiB 以内的静态 PNG 图片');
const uint32=(bytes,offset)=>((bytes[offset]*0x1000000)+(bytes[offset+1]<<16)+(bytes[offset+2]<<8)+bytes[offset+3])>>>0;
function crc32(bytes,start,end){let crc=0xffffffff;for(let i=start;i<end;i++){crc^=bytes[i];for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
const verified=new Map();

/** Validate bytes too, so imports cannot disguise SVG, animation or oversized rasters. */
export function validatePageIcon(value){
  if(typeof value!=='string')throw invalid();
  if(!/^data:/i.test(value)){if(value.length>PAGE_ICON_LIMITS.textLength)throw invalid();return value;}
  if(verified.has(value))return value;
  if(!value.startsWith(PREFIX)||value.length>PREFIX.length+4*Math.ceil(PAGE_ICON_LIMITS.maxBytes/3))throw invalid();
  const encoded=value.slice(PREFIX.length);
  if(!encoded||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))throw invalid();
  let bytes;
  try{const binary=atob(encoded);if(binary.length>PAGE_ICON_LIMITS.maxBytes||btoa(binary)!==encoded)throw invalid();bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));}catch{throw invalid();}
  if(bytes.length<57||SIGNATURE.some((byte,index)=>bytes[index]!==byte))throw invalid();
  let offset=8,header=false,data=false,end=false,palette=false;
  while(offset+12<=bytes.length){
    const length=uint32(bytes,offset),finish=offset+12+length;
    if(finish>bytes.length)throw invalid();
    const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
    if(!/^[A-Za-z]{4}$/.test(type)||crc32(bytes,offset+4,finish-4)!==uint32(bytes,finish-4))throw invalid();
    if(!header&&type!=='IHDR')throw invalid();
    if(type==='IHDR'){
      if(header||length!==13)throw invalid();
      const width=uint32(bytes,offset+8),height=uint32(bytes,offset+12),depth=bytes[offset+16],color=bytes[offset+17];
      const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(!width||!height||width>PAGE_ICON_LIMITS.maxSide||height>PAGE_ICON_LIMITS.maxSide||!depths[color]?.includes(depth)||bytes[offset+18]!==0||bytes[offset+19]!==0||bytes[offset+20]>1)throw invalid();
      palette=color===3;header=true;
    }else if(type==='PLTE'){
      if(data||!length||length%3||length>768)throw invalid();palette=false;
    }else if(type==='IDAT'){
      if(palette)throw invalid();data=true;
    }else if(type==='IEND'){
      if(length||!data||finish!==bytes.length)throw invalid();end=true;
    }else if(['acTL','fcTL','fdAT'].includes(type)||type[0]===type[0].toUpperCase())throw invalid();
    offset=finish;if(end)break;
  }
  if(!end||offset!==bytes.length)throw invalid();
  if(verified.size>=32)verified.delete(verified.keys().next().value);
  verified.set(value,true);return value;
}

export function pageIconImage(value){try{return typeof value==='string'&&value.startsWith(PREFIX)?validatePageIcon(value):'';}catch{return '';}}
export function pageIconText(value){try{return !/^data:/i.test(value)&&validatePageIcon(value)?value:'📄';}catch{return '📄';}}

/** The source cap is checked both before and after native decoding. */
export function fitPageIconSize(width,height,maxSide=PAGE_ICON_LIMITS.maxSide){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>PAGE_ICON_LIMITS.sourceSide||height>PAGE_ICON_LIMITS.sourceSide||width*height>PAGE_ICON_LIMITS.sourcePixels)throw new Error('图片尺寸无效或过大，请使用单边不超过 8192 像素、总像素不超过 1600 万的图片');
  const scale=Math.min(1,maxSide/Math.max(width,height));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}
