import test from 'node:test';
import assert from 'node:assert/strict';
import {createResourceDragRegistry,RESOURCE_DRAG_MIME} from '../public/resource-drag.js';

class Transfer {
 data=new Map(); protected=false;
 setData(type,value){this.data.set(type,value);}
 getData(type){return this.protected?'':this.data.get(type)||'';}
 get types(){return [...this.data.keys()];}
}
const source={id:'resource:sheet',kind:'spreadsheet',projectId:'project',resourceId:'sheet',title:'预算表',preview:{source:'should not enter drag payload'}};
const origin={surface:'wiki',editable:true,projectId:'project',pageId:'page',workspaceId:'workspace',shared:false,localId:'local',viewVersion:1,mode:'read'};
const target={projectId:'project',pageId:'page',workspaceId:'workspace',shared:false,localId:'local',viewVersion:2,mode:'edit'};
function fixture(){
 const registry=createResourceDragRegistry(),transfer=new Transfer(),mount={},ends=[];
 const token=registry.begin({resource:source,context:origin,signature:'layout',onEnd:()=>ends.push('end')},transfer);
 const options={context:target,projectId:'project',pageId:'page',signature:'layout',mount};
 return {registry,transfer,token,options,ends};
}

test('a live resource gesture crosses the read-to-edit boundary with a protected payload, then ends once',()=>{
 const f=fixture();f.transfer.protected=true;
 assert.equal(f.registry.read(f.transfer,f.options),null,'inside the library is not a page insertion');
 f.registry.activate(f.token);
 const data=f.registry.read(f.transfer,f.options);
 assert.equal(data.type,'spreadsheet');assert.equal(data.resource.resourceId,'sheet');assert.equal(data.pageId,'page');
 assert.equal(f.transfer.effectAllowed,'copy');
 f.transfer.protected=false;
 assert.doesNotMatch(f.transfer.getData(RESOURCE_DRAG_MIME),/预算表|should not enter/,'only an ephemeral token belongs in the transfer');
 assert.equal(f.registry.read(f.transfer,{...f.options,protectedMode:false}).resource.id,'resource:sheet');
 f.registry.end(f.token);f.registry.end(f.token);
 assert.deepEqual(f.ends,['end']);assert.equal(f.registry.read(f.transfer,f.options),null);
});

test('a copied token alone, a missing actual drop payload and a replacement target mount cannot authorize insertion',()=>{
 const f=fixture();f.registry.activate(f.token);
 assert.equal(f.registry.read(f.transfer,f.options).resource.id,'resource:sheet');
 assert.equal(f.registry.read(f.transfer,{...f.options,mount:{}}),null);
 const encoded=f.transfer.getData(RESOURCE_DRAG_MIME);f.transfer.data.clear();
 assert.equal(f.registry.read(f.transfer,{...f.options,protectedMode:false}),null);
 f.transfer.setData(RESOURCE_DRAG_MIME,encoded);f.registry.end(f.token);
 assert.equal(createResourceDragRegistry().read(f.transfer,f.options),null);
});

test('layout changes and storage, connection or page changes reject a gesture before any write',()=>{
 for(const patch of [{projectId:'other'},{pageId:'other'},{workspaceId:'other'},{localId:'other'},{shared:true},{clientId:'reconnected'}]){
  const f=fixture();f.registry.activate(f.token);
  assert.equal(f.registry.read(f.transfer,{...f.options,context:{...target,...patch}}),null,JSON.stringify(patch));f.registry.end(f.token);
 }
 const f=fixture();f.registry.activate(f.token);
 assert.equal(f.registry.read(f.transfer,{...f.options,signature:'reordered'}),null);f.registry.end(f.token);
});

test('read-only or unrelated sources cannot start a trusted drag and replacing a gesture releases its owner',()=>{
 const registry=createResourceDragRegistry();
 assert.throws(()=>registry.begin({resource:source,context:{...origin,editable:false},signature:'layout'},new Transfer()),/编辑|页面/);
 assert.throws(()=>registry.begin({resource:{...source,projectId:'other'},context:origin,signature:'layout'},new Transfer()),/工程|资料/);
 const f=fixture();let observed=0;const unsubscribe=f.registry.subscribe(()=>observed++);
 const next=f.registry.begin({resource:source,context:origin,signature:'layout'},new Transfer());
 assert.deepEqual(f.ends,['end']);assert.equal(f.registry.has(f.token),false);assert.equal(f.registry.has(next),true);
 f.registry.end(f.token);assert.equal(f.registry.has(next),true);f.registry.end(next);assert.equal(observed,2);unsubscribe();
});
