import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {createPageRenderer,pngDimensions} from '../server/page-renderer.js';
import {createDemoProject} from '../public/wiki-demo.js';
import {validateProject} from '../public/core/operations.js';

test('backend Chromium captures real spreadsheet cells and formula curves in the shared reader layout',{skip:!process.env.WENSHU_TEST_BROWSER_PATH,timeout:60000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'wenshu-v17-render-')),app=await createApp({dataDir:dir}),renderer=createPageRenderer({baseUrl:`http://127.0.0.1:${app.port}`,browserPath:process.env.WENSHU_TEST_BROWSER_PATH,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
 t.after(async()=>{await renderer.close();await app.close();await rm(dir,{recursive:true,force:true});});
 const project=validateProject(createDemoProject());
 for(const [pageId,blockId]of [['spreadsheets','demo_sheet'],['formula_lab','demo_plot']]){
  const result=await renderer.capture({project,target:{kind:'page',id:pageId},viewport:{width:1440,height:1000}});
  assert.deepEqual(result.warnings,[]);assert.equal(result.layout.fonts,'ready');assert.ok(result.png.length>10000);assert.equal(pngDimensions(result.png).width,1440);
  const block=result.layout.elements.find(e=>e.blockId===blockId);assert.ok(block?.rect.width>400&&block.rect.height>200);
  assert.match(block.text,pageId==='spreadsheets'?/原型设计|1500/:/阻尼振动|位移/);
 }
});
