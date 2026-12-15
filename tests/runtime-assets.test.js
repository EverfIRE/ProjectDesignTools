import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRenderNetworkPolicy} from '../server/page-renderer.js';

// A new shared UI dependency must remain loadable by the existing offline
// snapshot renderer. This catches a broken module graph before Chromium runs.
test('snapshot renderer permits every static first-party module in its real dependency graph',async()=>{
 const origin='http://127.0.0.1:3210';
 const allow=createRenderNetworkPolicy({origin,project:{id:'snapshot_test',pages:[],documents:[]},mainFrameId:'main'});
 const root=fileURLToPath(new URL('../public/',import.meta.url));
 const pending=['/ai-render.js'],seen=new Set();
 while(pending.length){
  const resource=pending.pop();if(seen.has(resource))continue;seen.add(resource);
  assert.equal(allow({request:{url:origin+resource,method:'GET'},resourceType:'Script',frameId:'main'}).allowed,true,`Renderer must load ${resource}`);
  if(resource.startsWith('/vendor/'))continue;
  const source=await readFile(path.join(root,resource),'utf8');
  // Lazy interactive editors are intentionally not opened by a read-only
  // snapshot. Only eager imports are necessary to initialize its module graph.
  const expressions=[/\b(?:import|export)\s+(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/g];
  for(const expression of expressions)for(const match of source.matchAll(expression)){
   if(!/^[./]/.test(match[1]))continue;
   const dependency=new URL(match[1],origin+resource);
   if(dependency.pathname.endsWith('.js')||dependency.pathname.endsWith('.mjs'))pending.push(dependency.pathname);
  }
 }
 assert.ok(seen.has('/wiki-ui.js'),'the shared UI path must be included');
 assert.ok(seen.has('/clipboard.js'),'clipboard integration must be included');
 assert.ok(seen.has('/page-icon.js')&&seen.has('/core/page-icon.js'),'image icon rendering must be included');
 assert.ok(seen.has('/core/spreadsheet-native.js'),'native workbook validation must be included');
 assert.equal(allow({request:{url:origin+'/vendor/univer/univer.js',method:'GET'},resourceType:'Script',frameId:'main'}).allowed,false,'interactive spreadsheet engine remains excluded');
 assert.equal(allow({request:{url:origin+'/app.js',method:'GET'},resourceType:'Script',frameId:'main'}).allowed,false,'interactive editor remains excluded');
});
