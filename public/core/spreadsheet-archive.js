/** XLSX ZIP preflight checks actual expanded bytes before SheetJS sees the archive. */
import { SPREADSHEET_LIMITS } from './spreadsheet.js';
const decoder=new TextDecoder('utf-8',{fatal:true}),encoder=new TextEncoder();
const abort=message=>{throw new Error(`Excel 文件无效：${message}`);};
export function isZip(bytes){return bytes.length>=4&&bytes[0]===0x50&&bytes[1]===0x4b;}
export async function readZipEntries(input,{maxBytes=SPREADSHEET_LIMITS.expandedBytes,maxArchiveBytes=SPREADSHEET_LIMITS.importBytes}={}){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
 if(bytes.length>maxArchiveBytes)abort(`文件超过 ${maxArchiveBytes===SPREADSHEET_LIMITS.importBytes?'10 MiB':`${maxArchiveBytes} 字节`}`);
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=p=>view.getUint16(p,true),u32=p=>view.getUint32(p,true);let end=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length){end=p;break;}
 if(end<0)abort('ZIP 目录缺失');if(u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))abort('不支持分卷压缩');
 const count=u16(end+10),directorySize=u32(end+12),directoryOffset=u32(end+16);if(count>2048||count===65535||directoryOffset+directorySize!==end)abort('压缩目录过大或不支持 ZIP64');
 const entries=new Map();let cursor=directoryOffset,total=0;const spans=[];
 for(let i=0;i<count;i++){
  if(cursor+46>end||u32(cursor)!==0x02014b50)abort('ZIP 目录损坏');const flags=u16(cursor+8),method=u16(cursor+10),crc=u32(cursor+16),compressed=u32(cursor+20),expanded=u32(cursor+24),nameLength=u16(cursor+28),extraLength=u16(cursor+30),commentLength=u16(cursor+32),offset=u32(cursor+42);
  if(flags&1||![0,8].includes(method))abort('不支持加密或此压缩方式');if(compressed>bytes.length||expanded>maxBytes||total+expanded>maxBytes)abort('解压后内容超过 32 MiB');
  if(cursor+46+nameLength+extraLength+commentLength>end)abort('ZIP 文件名越界');let name;try{name=decoder.decode(bytes.subarray(cursor+46,cursor+46+nameLength));}catch{abort('文件名编码无效');}
  if(!name||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||name.includes('\0')||entries.has(name))abort('重复或不安全的 ZIP 路径');
  if(offset+30>directoryOffset||u32(offset)!==0x04034b50)abort('ZIP 文件头损坏');if(u16(offset+6)!==flags||u16(offset+8)!==method)abort('ZIP 文件头不一致');
  const localNameLength=u16(offset+26),localExtraLength=u16(offset+28),start=offset+30+localNameLength+localExtraLength,stop=start+compressed;
  if(stop>directoryOffset||start>stop||localNameLength!==nameLength)abort('ZIP 数据越界');if(decoder.decode(bytes.subarray(offset+30,offset+30+localNameLength))!==name)abort('ZIP 文件名不一致');
  if(spans.some(([a,b])=>offset<b&&stop>a))abort('ZIP 数据重叠');spans.push([offset,stop]);
  const data=bytes.subarray(start,stop);let content;
  if(method===0){if(data.length!==expanded)abort('文件长度不一致');content=data.slice();}
  else{
   if(typeof DecompressionStream==='undefined')abort('当前浏览器不支持安全解压，请升级浏览器');
   const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')),reader=stream.getReader(),chunks=[];let actual=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;actual+=value.length;if(actual>expanded||total+actual>maxBytes){await reader.cancel();abort('实际解压内容超过限制');}chunks.push(value);}}catch(e){if(e.message.startsWith('Excel 文件无效'))throw e;abort('压缩内容损坏');}
   if(actual!==expanded)abort('解压长度不一致');content=new Uint8Array(actual);let at=0;for(const c of chunks){content.set(c,at);at+=c.length;}
  }
  if(crc32(content)!==crc)abort('文件校验失败');total+=content.length;entries.set(name,content);cursor+=46+nameLength+extraLength+commentLength;
 }
 if(cursor!==end)abort('ZIP 目录长度不一致');return entries;
}
let crcTable;
export function crc32(bytes){if(!crcTable){crcTable=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcTable[n]=c>>>0;}}let crc=0xffffffff;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
/** Store-mode ZIP writer used only to preserve basic styles in SheetJS-generated XLSX. */
export function writeZipEntries(entries){
 const local=[],central=[];let offset=0,total=0;
 for(const [name,bytes] of entries){const n=encoder.encode(name),crc=crc32(bytes),head=new Uint8Array(30+n.length),v=new DataView(head.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,2048,true);v.setUint32(14,crc,true);v.setUint32(18,bytes.length,true);v.setUint32(22,bytes.length,true);v.setUint16(26,n.length,true);head.set(n,30);local.push(head,bytes);
  const c=new Uint8Array(46+n.length),cv=new DataView(c.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,2048,true);cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);c.set(n,46);central.push(c);offset+=head.length+bytes.length;total+=c.length;
 }
 const end=new Uint8Array(22),ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.size,true);ev.setUint16(10,entries.size,true);ev.setUint32(12,total,true);ev.setUint32(16,offset,true);const result=new Uint8Array(offset+total+22);let pos=0;for(const part of [...local,...central,end]){result.set(part,pos);pos+=part.length;}return result;
}
export const zipText=(entries,name)=>entries.has(name)?new TextDecoder().decode(entries.get(name)):'';
export const putZipText=(entries,name,text)=>entries.set(name,encoder.encode(text));
