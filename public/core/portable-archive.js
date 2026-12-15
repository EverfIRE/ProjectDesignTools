/** Streaming hashes and ZIP I/O work on ordinary LAN HTTP without crypto.subtle. */
import {validateDeflate} from './mindmap-deflate.js';
const K=Uint32Array.from([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n>>>1)^(0xedb88320&-(n&1));return n>>>0;});
const defaultEntryLimit=128*1024*1024;
const defaultArchiveLimit=1136*1024*1024;
const zip32Limit=0xffffffff;
const zip64Version=45;
const rotate=(n,s)=>(n>>>s)|(n<<(32-s));
class SHA256 {
 constructor(){this.h=Uint32Array.from([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);this.buffer=new Uint8Array(64);this.used=0;this.length=0;this.w=new Uint32Array(64);}
 block(bytes,offset=0){const w=this.w;for(let i=0;i<16;i++){const n=offset+i*4;w[i]=(bytes[n]<<24)|(bytes[n+1]<<16)|(bytes[n+2]<<8)|bytes[n+3];}for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=(w[i-16]+(rotate(a,7)^rotate(a,18)^(a>>>3))+w[i-7]+(rotate(b,17)^rotate(b,19)^(b>>>10)))>>>0;}
  const state=this.h;
  let a=state[0],b=state[1],c=state[2],d=state[3],e=state[4],f=state[5],g=state[6],h=state[7];
  for(let i=0;i<64;i++){const t1=(h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+K[i]+w[i])>>>0,t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
  state[0]+=a;state[1]+=b;state[2]+=c;state[3]+=d;state[4]+=e;state[5]+=f;state[6]+=g;state[7]+=h;
 }
 update(bytes){this.length+=bytes.length;let offset=0;if(this.used){const n=Math.min(64-this.used,bytes.length);this.buffer.set(bytes.subarray(0,n),this.used);this.used+=n;offset=n;if(this.used===64){this.block(this.buffer);this.used=0;}}for(;offset+64<=bytes.length;offset+=64)this.block(bytes,offset);if(offset<bytes.length){this.buffer.set(bytes.subarray(offset),0);this.used=bytes.length-offset;}}
 digest(){const pad=new Uint8Array(this.used<56?64:128);pad.set(this.buffer.subarray(0,this.used));pad[this.used]=128;new DataView(pad.buffer).setBigUint64(pad.length-8,BigInt(this.length)*8n,false);for(let i=0;i<pad.length;i+=64)this.block(pad,i);return [...this.h].map(n=>n.toString(16).padStart(8,'0')).join('');}
}
export async function digestBlob(blob,{signal,onProgress}={}){
 const hash=new SHA256();let crc=0xffffffff,size=0,nextYield=4*1024*1024,complete=false;const reader=blob.stream().getReader();
 try{while(true){signal?.throwIfAborted();const {done,value}=await reader.read();signal?.throwIfAborted();if(done){complete=true;break;}hash.update(value);for(let i=0;i<value.length;i++)crc=(crc>>>8)^crcTable[(crc^value[i])&255];size+=value.length;onProgress?.(size);if(size>=nextYield){nextYield=size+4*1024*1024;await new Promise(resolve=>setTimeout(resolve,0));}}}finally{if(!complete)await reader.cancel().catch(()=>{});reader.releaseLock();}
 return {size,crc32:(crc^0xffffffff)>>>0,sha256:hash.digest()};
}
export function sha256Bytes(bytes) {
 const hash = new SHA256();
 hash.update(bytes);
 return hash.digest();
}
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const fail=message=>{throw new Error(message);};
function safePath(name){if(typeof name!=='string'||!name||name.length>1024||/[\\:\x00-\x1f\x7f]/.test(name)||name.startsWith('/')||name.split('/').some(v=>!v||v==='.'||v==='..'))fail('ZIP 路径无效');return name;}
function bytes(size){const b=new Uint8Array(size);return {b,v:new DataView(b.buffer)};}
function wideExtra(values) {
  if (!values.length) return new Uint8Array();
  const { b, v } = bytes(4 + 8 * values.length);
  v.setUint16(0, 1, true);
  v.setUint16(2, b.length - 4, true);
  for (const [index, value] of values.entries()) v.setBigUint64(4 + 8 * index, BigInt(value), true);
  return b;
}

function zipFooter(count, size, offset, wide) {
  const end = bytes(22);
  end.v.setUint32(0, 0x06054b50, true);
  end.v.setUint16(8, wide ? 0xffff : count, true);
  end.v.setUint16(10, wide ? 0xffff : count, true);
  end.v.setUint32(12, wide ? zip32Limit : size, true);
  end.v.setUint32(16, wide ? zip32Limit : offset, true);
  if (!wide) return end.b;

  const { b, v } = bytes(56 + 20 + 22);
  v.setUint32(0, 0x06064b50, true);
  v.setBigUint64(4, 44n, true);
  v.setUint16(12, zip64Version, true);
  v.setUint16(14, zip64Version, true);
  v.setBigUint64(24, BigInt(count), true);
  v.setBigUint64(32, BigInt(count), true);
  v.setBigUint64(40, BigInt(size), true);
  v.setBigUint64(48, BigInt(offset), true);
  v.setUint32(56, 0x07064b50, true);
  v.setBigUint64(64, BigInt(offset + size), true);
  v.setUint32(72, 1, true);
  b.set(end.b, 76);
  return b;
}

export async function createPortableZip(entries, { manifest, signal, onProgress, entryLimit, maxBytes = defaultArchiveLimit } = {}) {
  if (!Array.isArray(entries) || entries.length > 59999) fail('ZIP 文件数量超过上限');
  const parts = [], central = [], files = [], names = new Set();
  let offset = 0, usesZip64 = false;

  async function add(entry) {
    signal?.throwIfAborted();
    const name = safePath(entry.path), key = name.toLowerCase();
    if (names.has(key)) fail('ZIP 文件名重复');
    names.add(key);
    const blob = entry.blob instanceof Blob ? entry.blob : new Blob([entry.blob]);
    if (blob.size > (entryLimit?.(name) ?? defaultEntryLimit)) fail('ZIP 单文件超过上限');
    const filename = encoder.encode(name);
    const wideSize = blob.size >= zip32Limit, wideOffset = offset >= zip32Limit;
    const size = wideSize ? zip32Limit : blob.size;
    const localExtra = wideExtra(wideSize ? [blob.size, blob.size] : []);
    const wideValues = wideSize ? [blob.size, blob.size] : [];
    if (wideOffset) wideValues.push(offset);
    const centralExtra = wideExtra(wideValues);
    usesZip64 ||= wideSize || wideOffset;
    const next = offset + 30 + filename.length + localExtra.length + blob.size;
    if (next > maxBytes) fail('ZIP 大小超过上限');
    const digest = await digestBlob(blob, { signal });
    if (digest.size !== blob.size) fail('ZIP 文件大小在读取期间发生变化');
    const local = bytes(30), head = bytes(46), version = wideValues.length ? zip64Version : 20;
    local.v.setUint32(0, 0x04034b50, true);
    local.v.setUint16(4, wideSize ? zip64Version : 20, true);
    local.v.setUint16(6, 0x800, true);
    local.v.setUint32(14, digest.crc32, true);
    local.v.setUint32(18, size, true);
    local.v.setUint32(22, size, true);
    local.v.setUint16(26, filename.length, true);
    local.v.setUint16(28, localExtra.length, true);
    head.v.setUint32(0, 0x02014b50, true);
    head.v.setUint16(4, version, true);
    head.v.setUint16(6, version, true);
    head.v.setUint16(8, 0x800, true);
    head.v.setUint32(16, digest.crc32, true);
    head.v.setUint32(20, size, true);
    head.v.setUint32(24, size, true);
    head.v.setUint16(28, filename.length, true);
    head.v.setUint16(30, centralExtra.length, true);
    head.v.setUint32(42, wideOffset ? zip32Limit : offset, true);
    parts.push(local.b, filename, localExtra, blob);
    central.push(head.b, filename, centralExtra);
    offset = next;
    files.push({ path:name, size:blob.size, sha256:digest.sha256 });
    onProgress?.({ files:files.length, bytes:offset });
  }

  for (const entry of entries) await add(entry);
  const listed = [...files];
  if (manifest) await add({ path:'manifest.json', blob:new Blob([JSON.stringify(manifest(listed), null, 2) + '\n']) });
  const centralSize = central.reduce((total, item) => total + item.byteLength, 0);
  const end = zipFooter(files.length, centralSize, offset, usesZip64 || offset + centralSize + 22 >= zip32Limit);
  if (offset + centralSize + end.length > maxBytes) fail('ZIP 大小超过上限');
  return { blob:new Blob([...parts, ...central, end], { type:'application/zip' }), files:listed };
}

function readWide(view, at) {
  const result = Number(view.getBigUint64(at, true));
  if (!Number.isSafeInteger(result)) fail('ZIP64 大小或偏移超出范围');
  return result;
}

function readExtra(view, at, length) {
  let zip64;
  const end = at + length;
  while (at < end) {
    if (at + 4 > end) fail('ZIP 扩展已截断');
    const tag = view.getUint16(at, true), size = view.getUint16(at + 2, true);
    at += 4;
    if (at + size > end) fail('ZIP 扩展已截断');
    if (tag === 0x9901 || tag === 0x0017) fail('不支持加密 ZIP');
    if (tag === 1) {
      if (zip64) fail('ZIP64 扩展重复');
      zip64 = new DataView(view.buffer, view.byteOffset + at, size);
    }
    at += size;
  }
  return zip64;
}

async function readDirectoryEnd(read, tail, end, position) {
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true);
  if (tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true) || tail.getUint16(end + 8, true) !== count) fail('不支持分卷 ZIP');
  if (count !== 0xffff && size !== zip32Limit && offset !== zip32Limit && offset + size === position) return { count, size, offset };

  const locator = await read(position - 20, 20);
  if (locator.getUint32(0, true) !== 0x07064b50 || locator.getUint32(4, true) || locator.getUint32(16, true) !== 1) fail('ZIP64 中央目录定位无效');
  const footerPosition = readWide(locator, 8);
  if (footerPosition !== position - 76) fail('ZIP64 中央目录位置不一致');
  const footer = await read(footerPosition, 56);
  if (footer.getUint32(0, true) !== 0x06064b50 || footer.getBigUint64(4, true) !== 44n
      || footer.getUint16(14, true) !== zip64Version || footer.getUint32(16, true) || footer.getUint32(20, true)) fail('ZIP64 中央目录无效');
  const wide = { count:readWide(footer, 32), size:readWide(footer, 40), offset:readWide(footer, 48) };
  if (readWide(footer, 24) !== wide.count || wide.offset + wide.size !== footerPosition
      || (count !== 0xffff && count !== wide.count) || (size !== zip32Limit && size !== wide.size)
      || (offset !== zip32Limit && offset !== wide.offset)) fail('ZIP64 中央目录大小或位置不一致');
  return wide;
}

function readCentralValues(values, extra, disk, version) {
  if (disk && disk !== 0xffff) fail('不支持分卷 ZIP');
  const count = values.filter(value => value === zip32Limit).length;
  const length = count * 8 + (disk === 0xffff ? 4 : 0);
  if ((extra?.byteLength ?? 0) !== length || (extra && (!length || version !== zip64Version))) fail('ZIP64 中央目录扩展无效');
  if (disk === 0xffff && extra.getUint32(count * 8, true)) fail('不支持分卷 ZIP');
  let at = 0;
  return values.map(value => {
    if (value !== zip32Limit) return value;
    const expanded = readWide(extra, at);
    at += 8;
    return expanded;
  });
}

export async function openPortableZip(blob, { maxBytes = defaultArchiveLimit, signal, entryLimit, allowDirectories = false, maxEntries = 60000 } = {}) {
  if (!(blob instanceof Blob) || blob.size > maxBytes) fail('ZIP 大小超过上限');
  if (blob.size < 22) fail('ZIP 文件已截断');
  async function readBlock(at, length) {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(at) || at < 0 || length < 0 || length > blob.size - at) fail('ZIP 文件已截断或超出边界');
    const data = await blob.slice(at, at + length).arrayBuffer();
    signal?.throwIfAborted();
    if (data.byteLength !== length) fail('ZIP 文件已截断');
    return new DataView(data);
  }

  const tailOffset = Math.max(0, blob.size - 65557), tail = await readBlock(tailOffset, blob.size - tailOffset);
  let end = tail.byteLength - 22;
  for (; end >= 0; end--) {
    if (tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength) break;
  }
  if (end < 0) fail('ZIP 目录缺失');
  const { count, size, offset } = await readDirectoryEnd(readBlock, tail, end, tailOffset + end);
  if (count > Math.min(maxEntries, 60000) || size > 32 * 1024 * 1024) fail('ZIP 目录超过上限');

  const index = await readBlock(offset, size), entries = new Map(), names = new Set();
  let at = 0, total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > size || index.getUint32(at, true) !== 0x02014b50) fail('ZIP 中央目录无效');
    const version = index.getUint16(at + 6, true), flags = index.getUint16(at + 8, true), method = index.getUint16(at + 10, true);
    const nameLength = index.getUint16(at + 28, true), extraLength = index.getUint16(at + 30, true), commentLength = index.getUint16(at + 32, true);
    const start = at + 46, extraAt = start + nameLength, next = extraAt + extraLength + commentLength;
    if (next > size || ((index.getUint32(at + 38, true) >>> 16) & 0xf000) === 0xa000) fail('ZIP 含无效条目或符号链接');
    const raw = [index.getUint32(at + 24, true), index.getUint32(at + 20, true), index.getUint32(at + 42, true)];
    const [expanded, compressed, local] = readCentralValues(raw, readExtra(index, extraAt, extraLength), index.getUint16(at + 34, true), version);
    if (flags & ~0x80e || ![0, 8].includes(method) || (method === 0 && (flags & 6 || compressed !== expanded))) fail('ZIP 压缩或加密格式不受支持');
    const name = decoder.decode(new Uint8Array(index.buffer, start, nameLength));
    if (allowDirectories && name.endsWith('/') && expanded === 0) safePath(name.slice(0,-1));
    else safePath(name);
    const key = name.toLowerCase();
    if (names.has(key)) fail('ZIP 文件名重复');
    names.add(key);
    if (expanded > (entryLimit?.(name) ?? defaultEntryLimit) || compressed > maxBytes || (total += expanded) > maxBytes) fail('ZIP 解压大小超过上限');
    entries.set(name, { name, flags, method, crc:index.getUint32(at + 16, true), compressed, size:expanded, local });
    at = next;
  }
  if (at !== size) fail('ZIP 条目数量不一致');

  const byOffset = [...entries.values()].sort((first, second) => first.local - second.local);
  if ((byOffset[0]?.local ?? offset) !== 0) fail('ZIP 条目重叠或缺失');
  for (const [i, entry] of byOffset.entries()) {
    const next = byOffset[i + 1]?.local ?? offset;
    if (entry.local + 30 > next) fail('ZIP 条目重叠或缺失');
    const h = await readBlock(entry.local, 30), deferred = Boolean(entry.flags & 8);
    if (h.getUint32(0, true) !== 0x04034b50 || h.getUint16(6, true) !== entry.flags || h.getUint16(8, true) !== entry.method) fail('ZIP 本地头不一致');
    const nameLength = h.getUint16(26, true), extraLength = h.getUint16(28, true);
    entry.dataOffset = entry.local + 30 + nameLength + extraLength;
    const dataEnd = entry.dataOffset + entry.compressed;
    if (dataEnd > next) fail('ZIP 条目超出边界');
    const fields = await readBlock(entry.local + 30, nameLength + extraLength);
    if (decoder.decode(new Uint8Array(fields.buffer, 0, nameLength)) !== entry.name) fail('ZIP 本地路径不一致');
    const extra = readExtra(fields, nameLength, extraLength);
    let packedSize = h.getUint32(18, true), unpackedSize = h.getUint32(22, true);
    const wideSize = packedSize === zip32Limit || unpackedSize === zip32Limit;
    if (extra || wideSize) {
      const sized = packedSize === zip32Limit && unpackedSize === zip32Limit;
      const deferredSizes = deferred && packedSize === 0 && unpackedSize === 0;
      if (extra?.byteLength !== 16 || h.getUint16(4, true) !== zip64Version || !(sized || deferredSizes)) fail('ZIP64 本地大小扩展无效');
      unpackedSize = readWide(extra, 0);
      packedSize = readWide(extra, 8);
    } else if (entry.size >= zip32Limit || entry.compressed >= zip32Limit) fail('ZIP64 本地大小扩展缺失');
    const declared = [h.getUint32(14, true), packedSize, unpackedSize];
    const expected = [entry.crc, entry.compressed, entry.size];
    if (declared.some((value, index) => value !== expected[index] && !(deferred && value === 0))) fail('ZIP 本地大小或校验值不一致');
    if (!deferred) {
      if (dataEnd !== next) fail('ZIP 包含未声明的数据');
      continue;
    }
    const unsignedLength = extra ? 20 : 12, length = next - dataEnd;
    if (length !== unsignedLength && length !== unsignedLength + 4) fail('ZIP 描述符长度无效');
    const descriptor = await readBlock(dataEnd, length), start = length - unsignedLength;
    const readSize = position => extra ? readWide(descriptor, position) : descriptor.getUint32(position, true);
    if ((start && descriptor.getUint32(0, true) !== 0x08074b50) || descriptor.getUint32(start, true) !== entry.crc
        || readSize(start + 4) !== entry.compressed || readSize(start + (extra ? 12 : 8)) !== entry.size) fail('ZIP 描述符不一致');
  }

  return { entries, async read(name, expected = {}) {
    signal?.throwIfAborted();
    const entry = entries.get(name);
    if (!entry) fail(`ZIP 缺少 ${name}`);
    if (expected.size !== undefined && expected.size !== entry.size) fail(`ZIP 大小校验失败：${name}`);
    let output = blob.slice(entry.dataOffset, entry.dataOffset + entry.compressed);
    if (entry.method === 8) {
      // The structural DEFLATE validator indexes input with 32-bit bit offsets.
      if (Math.max(entry.size, entry.compressed) >= 512 * 1024 * 1024) fail('浏览器恢复此压缩条目时超过大小上限');
      const input = new Uint8Array(await output.arrayBuffer());
      validateDeflate(input, entry.size);
      const reader = output.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const chunks = [];
      let length = 0, done = false;
      try {
        while (!done) {
          signal?.throwIfAborted();
          const result = await reader.read();
          done = result.done;
          if (done) break;
          length += result.value.length;
          if (length > entry.size) fail('ZIP 实际解压超过上限');
          chunks.push(result.value);
        }
      } finally {
        if (!done) await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      output = new Blob(chunks);
    }
    const digest = await digestBlob(output, { signal });
    if (digest.size !== entry.size) fail(`ZIP 大小校验失败：${name}`);
    if (digest.crc32 !== entry.crc) fail(`ZIP CRC 校验失败：${name}`);
    if (expected.sha256 && expected.sha256 !== digest.sha256) fail(`SHA-256 校验失败：${name}`);
    return output;
  } };
}
