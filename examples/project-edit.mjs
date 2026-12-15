/** Adds one sample page to the chosen project, then renders it. */
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { WenShuClient } from './wenshu-client.mjs';

const { WENSHU_URL='https://localhost:3210', WENSHU_PROJECT_ID, WENSHU_PASSWORD, WENSHU_OUTPUT='./project-edit-output' }=process.env;
if(!WENSHU_PROJECT_ID||!WENSHU_PASSWORD){console.error('Set WENSHU_PROJECT_ID and WENSHU_PASSWORD before running this example. It adds one page to that project.');process.exitCode=1;}
else{
  const client=new WenShuClient(WENSHU_URL);
  await client.joinProject({projectId:WENSHU_PROJECT_ID,password:WENSHU_PASSWORD,nickname:'自动化编辑员'});
  const suffix=crypto.randomUUID().replaceAll('-','').slice(0,12),pageId=`example_page_${suffix}`,leftId=`example_left_${suffix}`,rightId=`example_right_${suffix}`;
  const args={id:pageId,title:'项目接口示例',summary:'通过接口创建并调整排版。',blocks:[
    {id:`example_heading_${suffix}`,type:'heading',content:'项目安排'},
    {id:leftId,type:'markdown',content:'### 本周工作\n\n- 整理需求\n- 核对依赖\n- 完成验证',span:12},
    {id:rightId,type:'callout',content:'负责人和验收记录在这里填写。',tone:'info',span:12}
  ]};
  const preview=await client.action('page.create',args,{dryRun:true});
  console.log('Validation passed; proposed page:',preview.result.pageId);
  await client.action('page.create',args);
  const output=resolve(WENSHU_OUTPUT);await mkdir(output,{recursive:true});
  await writeFile(resolve(output,'structure.json'),JSON.stringify(await client.layoutStructure(),null,2));
  try{
    const before=await client.render({kind:'page',id:pageId});
    await writeFile(resolve(output,'before.png'),Buffer.from(before.image.data,'base64'));
    await writeFile(resolve(output,'before-layout.json'),JSON.stringify(before.layout,null,2));
    await client.operations([
      {kind:'block:update',pageId,id:leftId,patch:{span:6},expected:{span:12}},
      {kind:'block:update',pageId,id:rightId,patch:{span:6},expected:{span:12}}
    ]);
    const after=await client.render({kind:'page',id:pageId});
    await writeFile(resolve(output,'after.png'),Buffer.from(after.image.data,'base64'));
    await writeFile(resolve(output,'after-layout.json'),JSON.stringify(after.layout,null,2));
    console.log(JSON.stringify({pageId,revision:client.revision,output,warnings:after.warnings},null,2));
  }catch(error){
    console.error(JSON.stringify({code:error.code,message:error.message,pageId,revision:client.revision},null,2));
    console.error('The created page remains in the project. Configure the server browser if rendering is unavailable.');process.exitCode=1;
  }
}
