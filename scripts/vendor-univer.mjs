import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const univerPackages = [
 '@univerjs/presets', '@univerjs/preset-sheets-core', '@univerjs/preset-sheets-filter',
 '@univerjs/preset-sheets-sort', '@univerjs/preset-sheets-find-replace',
 '@univerjs/preset-sheets-data-validation', '@univerjs/preset-sheets-conditional-formatting',
 '@univerjs/preset-sheets-table',
 'react', 'react-dom', 'rxjs',
];
export async function vendorUniver(staging) {
 const root=fileURLToPath(new URL('../',import.meta.url));
 const target=join(staging,'univer'); await mkdir(target,{recursive:true});
 for(const name of univerPackages.filter(n=>n.startsWith('@univerjs/'))) {
  const pkg=JSON.parse(await readFile(join(root,'node_modules',name,'package.json'),'utf8'));
  if(pkg.version!=='1.3.1'||pkg.license!=='Apache-2.0')throw new Error(`Univer 版本/许可不匹配：${name}`);
 }
 const result=await build({absWorkingDir:root,plugins:[{name:'remove-tailwind-fixture-url',setup(b){b.onLoad({filter:/\.css$/},async ({path})=>({loader:'css',contents:(await readFile(path,'utf8')).replace(/[^{}]+\{\s*background-image:\s*url\("https:\/\/example\.com\/a-b\.svg"\);\s*\}/g,'')}));}}],entryPoints:[join(root,'scripts/univer-entry.js')],outfile:join(target,'univer.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,metafile:true,legalComments:'linked',define:{'process.env.NODE_ENV':'"production"'},logLevel:'warning'});
 const preview=await build({absWorkingDir:root,entryPoints:[join(root,'scripts/univer-formula-preview-entry.js')],outfile:join(target,'formula-preview.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,metafile:true,legalComments:'linked',define:{'process.env.NODE_ENV':'"production"'},logLevel:'warning'});
 const metafile={inputs:{...result.metafile.inputs,...preview.metafile.inputs},outputs:{...result.metafile.outputs,...preview.metafile.outputs}};
 const inputs=Object.keys(metafile.inputs);
 if(inputs.some(path=>/@univerjs-pro\//.test(path)))throw new Error('离线编辑器不可包含商业版 Univer Pro。');
 const outputs=Object.keys(metafile.outputs);
 for(const output of Object.values(metafile.outputs))if(output.imports.some(i=>i.external))throw new Error('Univer 构建仍含外部模块。');
 const packageNames=[...new Set(inputs.flatMap(path=>{const m=path.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/);return m?[m[1]]:[];}))].sort();
 const packages=[];
 for(const name of packageNames){const pkg=JSON.parse(await readFile(join(root,'node_modules',name,'package.json'),'utf8'));packages.push({name,version:pkg.version,license:pkg.license});}
 const manifest={patches:['Removed unused Tailwind example.com/a-b.svg fixture utility; no runtime network assets.'],version:'1.3.1',license:'Apache-2.0',entry:'univer/univer.js',formulaPreview:'univer/formula-preview.js',stylesheet:'univer/univer.css',plugins:univerPackages.filter(n=>n.startsWith('@univerjs/preset-sheets')),packages};
 await writeFile(join(target,'MANIFEST.json'),JSON.stringify(manifest,null,2)+'\n');
 return {manifest,runtimeFiles:outputs.map(path=>resolve(root,path)),packages:packageNames};
}
