import {build} from 'esbuild';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';

export async function bundleAcme(root){
  const result=await build({absWorkingDir:root,entryPoints:['server/acme.cjs'],bundle:true,
    platform:'node',target:'node22',write:false,metafile:true,legalComments:'inline',minify:true});
  const packages=new Set();
  for(const input of Object.keys(result.metafile.inputs)){
    const name=input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1];
    if(name)packages.add(name);
  }
  const licenses=[];
  for(const dir of [...packages].sort()){
    const folder=join(root,dir);
    const {name,version}=JSON.parse(await readFile(join(folder,'package.json'),'utf8'));
    const file=(await readdir(folder)).find(f=>/^licen[cs]e(?:\.|$)/i.test(f));
    const license=await readFile(join(folder,file||'README.md'),'utf8');
    if(!file&&!license.includes('Permission is hereby granted'))throw Error('找不到许可证 '+name);
    licenses.push(name+' '+version+'\n'+license);
  }
  return result.outputFiles[0].text+'\n/*\n'+licenses.join('\n\n').replaceAll('*/','* /')+'\n*/\n';
}
