#!/usr/bin/env node
/** Copy verified upstream SheetJS bytes into the offline browser distribution. */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
export async function vendorSpreadsheet(staging){
  const source=join(root,'third-party','sheetjs-0.20.3');
  const pin=JSON.parse(await readFile(join(source,'manifest.json'),'utf8'));
  const destination=join(staging,'spreadsheet');
  await mkdir(destination,{recursive:true});
  const runtimeFiles=[];
  for(const file of pin.files){
    const bytes=await readFile(join(source,file.name));
    if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new Error(`SheetJS pin verification failed: ${file.name}`);
    await copyFile(join(source,file.name),join(destination,file.name));
    if(file.name.endsWith('.mjs'))runtimeFiles.push(join(destination,file.name));
  }
  await writeFile(join(destination,'SOURCE.json'),JSON.stringify(pin,null,2)+'\n');
  const licenseDirectory=join(staging,'licenses','xlsx@0.20.3');
  await mkdir(licenseDirectory,{recursive:true});
  await copyFile(join(source,'LICENSE'),join(licenseDirectory,'LICENSE'));
  return {runtimeFiles,license:{name:'xlsx',version:pin.version,license:pin.license,files:['licenses/xlsx@0.20.3/LICENSE']},manifest:{version:pin.version,entry:'spreadsheet/xlsx.mjs',codepages:'spreadsheet/cpexcel.full.mjs',source:pin.source}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=await vendorSpreadsheet(join(root,'public','vendor'));
  console.log(`SheetJS CE ${result.manifest.version}: verified ${result.runtimeFiles.length} offline modules`);
}
