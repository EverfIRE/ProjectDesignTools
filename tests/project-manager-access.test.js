import test from 'node:test';
import assert from 'node:assert/strict';
import {createProjectManager} from '../public/project-manager.js';
import {ProjectSession} from '../public/session.js';

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function globalValue(t,key,value){const before=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});t.after(()=>before?Object.defineProperty(globalThis,key,before):delete globalThis[key]);}
function attrs(source){return Object.fromEntries([...source.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(m=>[m[1],m[2]??true]));}
class Field extends EventTarget{constructor(properties={}){super();Object.assign(this,{value:'',isConnected:true,disabled:false,required:false,checked:false,textContent:'',hidden:false},properties);}change(value){this.value=value;this.dispatchEvent(new Event('change'));}}
function dialogFixture(t){
 const NativeFormData=globalThis.FormData;
 globalValue(t,'FormData',class extends NativeFormData{constructor(form){super();for(const field of Object.values(form?.elements||{}))if(field?.name&&!field.disabled&&(field.type!=='checkbox'||field.checked))this.set(field.name,field.value);}});
 let nodes=new Map(),html='',form=null;const dialog=new Field({open:false});
 dialog.querySelector=selector=>nodes.get(selector)||null;dialog.querySelectorAll=()=>[];
 function show(_title,_subtitle,source){
  for(const node of nodes.values())node.isConnected=false;if(form){form.isConnected=false;for(const input of Object.values(form.elements))if(input instanceof Field)input.isConnected=false;}
  nodes=new Map();html=source;dialog.open=true;form=null;const owned=nodes;
  for(const match of source.matchAll(/\b(data-[a-z-]+)(?:="[^"]*")?/g))nodes.set(`[${match[1]}]`,new Field());
  if(!source.includes('<form'))return;
  form=new Field({elements:{},closest:()=>dialog});form.querySelector=selector=>owned.get(selector)||null;
  form.elements.namedItem=name=>form.elements[name];
  for(const match of source.matchAll(/<input\s+([^>]+)>|<select\s+([^>]+)>([\s\S]*?)<\/select>/g)){
   const data=attrs(match[1]||match[2]);if(!data.name)continue;
   let value=data.value??'';
   if(match[2]){const choices=[...match[3].matchAll(/<option\b([^>]*)>/g)].map(x=>attrs(x[1]));value=(choices.find(x=>x.selected)||choices[0])?.value||'';}
   const field=new Field({name:data.name,type:data.type||'text',value,required:data.required===true,disabled:data.disabled===true});
   field.closest=()=>owned.get('[data-password-field]')||owned.get('[data-access-editor]')||null;
   form.elements[data.name]=field;
  }
  nodes.set('[data-project-form]',form);nodes.set('[type="submit"]',new Field());
 }
 return {show,getDialog:()=>dialog,close(){dialog.open=false;for(const node of nodes.values())node.isConnected=false;if(form)form.isConnected=false;},get form(){return form;},get html(){return html;},query:selector=>nodes.get(selector)};
}
function fixture(t,{mode='protected',beforeSwitch=()=>{},getAccess}={}){
 globalValue(t,'localStorage',{setItem(){},getItem(){return null;}});
 const ui=dialogFixture(t),calls=[],messages=[];
 const policy={mode,hasEditorPassword:mode!=='open',hasReaderPassword:false};
 globalValue(t,'fetch',async()=>Response.json({access:policy}));
 const session={project:{id:'PROJECT1',name:'测试工程',revision:0},workspace:{workspaceId:'workspace'},room:{projectId:'PROJECT1',token:'old',clientId:'client',role:'editor',access:policy},nickname:'本机用户',role:'editor',writable:true,ready:true,pending:[],
  get isShared(){return !!this.room;},storageKey:key=>key,flushLocalWrites:async()=>{},getAccess:getAccess||(async()=>policy),
  async create(value){calls.push(['create',value]);this.room={projectId:this.project.id};},async join(value){calls.push(['join',value]);this.room={projectId:value.projectId};},
  async updateAccess(value){calls.push(['access',value]);this.room={...this.room,token:'new'};this.project={...this.project,revision:1};return {project:this.project};},
 };
 const manager=createProjectManager({session,...ui,beforeSwitch,toast:(...args)=>messages.push(args),onOpen:()=>calls.push(['opened'])});
 return {ui,session,manager,calls,messages,policy};
}
const submit=form=>form.onsubmit({preventDefault(){}});
for(const mode of ['open','public-read'])test(`actual create form submits ${mode} with only its applicable credentials`,async t=>{
 const {ui,manager,calls}=fixture(t);manager.create();const form=ui.form;
 assert.ok(form.elements.accessMode,'the shared policy selector is rendered');
 assert.equal(form.elements.password.disabled,true,'local creation never has a hidden required password');
 form.elements.name.value='新工程';form.elements.nickname.value='测试者';form.elements.storage.change('server');form.elements.accessMode.change(mode);
 form.elements.password.value='editor-secret';form.elements.readerPassword.value='stale-reader';
 assert.equal(form.elements.password.required,mode!=='open');assert.equal(form.elements.readerPassword.disabled,true);
 await submit(form);const data=calls.find(call=>call[0]==='create')?.[1];assert.ok(data);assert.equal(data.accessMode,mode);
 assert.equal(data.password,mode==='open'?undefined:'editor-secret');assert.equal(data.readerPassword,undefined);
});

test('actual join form defaults public preview to reader but an explicit editor request still requires a password',async t=>{
 const {ui,manager,calls}=fixture(t,{mode:'public-read'});
 await manager.join('PROJECT1');let form=ui.form;
 assert.equal(form.elements.role.value,'reader');assert.equal(form.elements.password.disabled,true);
 await submit(form);assert.equal(calls[0][1].role,'reader');assert.equal(calls[0][1].password,undefined);
 await manager.join('PROJECT1',{role:'editor'});form=ui.form;
 assert.equal(form.elements.role.value,'editor');assert.equal(form.elements.password.required,true);assert.equal(form.elements.password.disabled,false);
});

test('passwordless auto-join never runs after its policy-loading form was dismissed',async t=>{
 const gate=deferred(),{ui,manager,calls}=fixture(t,{mode:'open'});globalValue(t,'fetch',()=>gate.promise);
 const pending=manager.join('PROJECT1',{auto:true});ui.close();gate.resolve(Response.json({access:{mode:'open'}}));await pending;
 assert.equal(calls.length,0);
});

for(const auto of [false,true])for(const replace of [false,true])test(`${auto?'automatic':'submitted'} join cannot enter or open after its in-flight form is ${replace?'replaced':'closed'}`,async t=>{
 const response=deferred(),requested=deferred(),h=fixture(t,{mode:'open'}),{ui,session,manager,calls}=h;
 const oldRoom=session.room,oldProject=session.project;
 session.assertWorkspaceCurrent=()=>{};session.refreshWorkspace=async()=>session.workspace;
 session.request=async(url,body)=>{calls.push(['request',url,body]);requested.resolve();return response.promise;};
 session.enter=value=>{calls.push(['enter',value]);session.project=value.project;session.room={projectId:value.project.id,token:value.token};};
 session.join=ProjectSession.prototype.join;
 let pending=manager.join('TARGET',{auto});if(!auto){await pending;pending=submit(ui.form);}
 await requested.promise;ui.close();
 if(replace)ui.show('后来表单','', '<form data-project-form><p data-project-error>新表单自己的提示</p><button type="submit">保存</button></form>');
 const replacement=ui.form;if(replace)ui.query('[data-project-error]').textContent='新表单自己的提示';
 response.resolve({project:{id:'TARGET',name:'新工程',revision:0},token:'new',clientId:'client_new',role:'editor',access:{mode:'open'}});
 await pending;
 assert.equal(session.project,oldProject);assert.equal(session.room,oldRoom);
 assert.equal(calls.filter(([name])=>name==='enter'||name==='opened').length,0);
 assert.equal(ui.getDialog().open,replace);assert.equal(ui.form,replacement);
 if(replace)assert.equal(ui.query('[data-project-error]').textContent,'新表单自己的提示');
});

test('existing access settings preserve omitted passwords and do not navigate away from the current page',async t=>{
 const {ui,manager,calls}=fixture(t);assert.equal(typeof manager.access,'function');await manager.access();const form=ui.form;
 assert.equal(form.elements.password.required,false);form.elements.accessMode.change('public-read');await submit(form);
 assert.deepEqual(calls,[['access',{accessMode:'public-read',discoverable:true}]]);assert.equal(ui.getDialog().open,false);
});

test('changing an open project to protected requires a new password and a stale settings load cannot replace another form',async t=>{
 const {ui,manager,session}=fixture(t,{mode:'open'});assert.equal(typeof manager.access,'function');await manager.access();let form=ui.form;
 form.elements.accessMode.change('protected');assert.equal(form.elements.password.required,true);
 const gate=deferred();session.getAccess=()=>gate.promise;const pending=manager.access();manager.create();form=ui.form;
 gate.resolve({mode:'open',hasEditorPassword:false});await pending;assert.equal(ui.form,form);assert.ok(form.elements.storage);
});

test('a WPS editor who is not the owner cannot open access settings or permanent deletion',async t=>{
 const {manager,session,ui,messages}=fixture(t,{mode:'wps'});session.room.access.canManageAccess=false;
 await manager.access();assert.equal(ui.form,null);assert.match(messages.at(-1)[0],/可管理/);
 manager.remove('server',{id:session.project.id,name:session.project.name});assert.equal(ui.form,null);assert.match(messages.at(-1)[0],/所有者/);
});

test('WPS owners see the server management explanation and retain AI and plugin panels',async t=>{
 const {manager,session,ui}=fixture(t,{mode:'wps'});
 session.room.access.canManageAccess=true;
 await manager.access();
 assert.match(ui.html,/服务端管理页面/);
 assert.doesNotMatch(ui.html,/name="(?:accessMode|discoverable|wpsMembers|wpsGroups)"|data-wps-access-picker|type="submit"/);
 assert.match(ui.html,/data-project-ai-access/);
 assert.match(ui.html,/data-project-plugin-rules/);
 assert.equal(ui.form.onsubmit,undefined);
});
