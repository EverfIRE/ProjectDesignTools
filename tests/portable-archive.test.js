import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {digestBlob,createPortableZip,openPortableZip} from '../public/core/portable-archive.js';
import {createZipWriter} from '../server/zip.js';

test('LAN-compatible streaming SHA-256 matches Node for block boundaries and binary media',async()=>{
 for(const size of [0,1,55,56,63,64,65,127,65537,1024*1024]){
  const bytes=randomBytes(size),actual=await digestBlob(new Blob([bytes]));
  assert.equal(actual.sha256,createHash('sha256').update(bytes).digest('hex'));assert.equal(actual.size,size);
 }
 assert.equal((await digestBlob(new Blob(['123456789']))).crc32,0xcbf43926);
});

test('portable ZIP handles non-ASCII text, binary data and a manifest without materializing the archive',async()=>{
 const media=randomBytes(230007),entries=[{path:'project.json',blob:new Blob(['{"name":"文枢"}'])},{path:'media/a_test.png',blob:new Blob([media])}];
 const result=await createPortableZip(entries,{manifest:files=>({files})});
 const archive=await openPortableZip(result.blob);assert.equal(archive.entries.size,3);
 const manifest=JSON.parse(await (await archive.read('manifest.json')).text());assert.equal(manifest.files.length,2);
 const blob=await archive.read('media/a_test.png',manifest.files[1]);assert.deepEqual(Buffer.from(await blob.arrayBuffer()),media);
 await assert.rejects(archive.read('media/a_test.png',{sha256:'0'.repeat(64)}),/SHA-256/);
});

test('ZIP corruption, traversal, duplicate files and resource limits are rejected',async()=>{
 await assert.rejects(createPortableZip([{path:'../evil',blob:new Blob(['a'])}]),/路径/);
 await assert.rejects(createPortableZip([{path:'a',blob:new Blob(['a'])},{path:'a',blob:new Blob(['b'])}]),/重复/);
 const {blob}=await createPortableZip([{path:'data.txt',blob:new Blob(['hello'])}]);
 const bad=new Uint8Array(await blob.arrayBuffer());bad[38]^=1;
 const archive=await openPortableZip(new Blob([bad]));await assert.rejects(archive.read('data.txt'),/CRC/);
 await assert.rejects(openPortableZip(blob,{maxBytes:10}),/上限/);
 await assert.rejects(openPortableZip(blob.slice(0,-1)),/ZIP/);
});

test('portable recovery reads a streamed server ZIP64 backup by slicing the Blob', async () => {
 const chunks=[];
 const writer=createZipWriter({writeFile:async data=>chunks.push(data),sync:async()=>{}},{maxBytes:6_100_000_000});
 const data=Buffer.from('合成备份原件');
 const expected=await writer.add('media/test.mp4',[data]);
 await writer.add('project.json','{}');
 await writer.finish();
 class SlicedBackup extends Blob {
  async arrayBuffer(){assert.fail('portable recovery must slice the archive');}
  slice(start,end=this.size,...rest){assert.ok(end-start<1024*1024,'ZIP metadata reads remain bounded');return super.slice(start,end,...rest);}
 }
 const archive=await openPortableZip(new SlicedBackup(chunks));
 assert.equal(archive.entries.size,2);
 assert.deepEqual(Buffer.from(await (await archive.read('media/test.mp4',expected)).arrayBuffer()),data);

 const bytes=Buffer.concat(chunks), locator=bytes.length-42;
 const badOffset=Buffer.from(bytes);
 badOffset.writeBigUInt64LE(1n<<63n,locator+8);
 await assert.rejects(openPortableZip(new Blob([badOffset])),/ZIP/);
 const badDescriptor=Buffer.from(bytes), descriptor=30+Buffer.byteLength('media/test.mp4')+20+data.length;
 badDescriptor.writeBigUInt64LE(BigInt(data.length+1),descriptor+8);
 await assert.rejects(openPortableZip(new Blob([badDescriptor])),/描述符/);
});
