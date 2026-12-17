import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {accessSummary} from '../public/project-access-ui.js';
import {projectShareURL} from '../public/project-navigation.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const sources={wiki:await readFile(new URL('../public/wiki.js',import.meta.url),'utf8'),graph:await readFile(new URL('../public/app.js',import.meta.url),'utf8')};
function extractShare(kind){const source=sources[kind],start=source.indexOf('function shareModal(){'),end=source.indexOf(kind==='wiki'?'\nfunction projectBackup(':'\nasync function projectsModal(',start);assert.ok(start>=0&&end>start);return source.slice(start,end);}
function fixture(kind){
 let resolve,reject;const lookup=new Promise((yes,no)=>{resolve=yes;reject=no;});const dialog={open:true},info={isConnected:true,textContent:'读取中'},buttons={};
 const idSelector=kind==='wiki'?'#copy-project-id':'#copy-id',linkSelector=kind==='wiki'?'#copy-reading-link':'#copy-invite';buttons[idSelector]={};buttons[linkSelector]={};
 const session={isShared:true,project:{id:'PORIGINAL',name:'测试工程'}},copied=[],rendered=[];
 const location={origin:'http://192.168.1.10:3210'},shareURL=(session,options)=>projectShareURL(session,options,location.origin);
 const ctx={session,state:{route:"home"},project:()=>session.project,location,projectShareURL:shareURL,readingLink:()=>shareURL(session,{pageId:'one'}).href,createProjectModal(){throw new Error('unexpected create');},esc:String,icon:()=>'',modal:(...args)=>rendered.push(args),openModal:(...args)=>rendered.push(args),copyText:text=>copied.push(text),readProjectAccess:()=>lookup,accessSummary,$:selector=>selector==='#share-access-info'?info:selector==='#wiki-modal'||selector==='#modal'?dialog:buttons[selector]};
 vm.runInNewContext(extractShare(kind)+'\nthis.openShare=shareModal;',ctx);ctx.openShare();
 return {ctx,session,dialog,info,buttons,idSelector,linkSelector,copied,rendered,resolve,reject};
}

for(const kind of ['wiki','graph'])test(`${kind} sharing opens a reader link and reports the actual password policy`,async()=>{
 const f=fixture(kind);f.resolve({mode:'public-read'});await tick();
 assert.match(f.info.textContent,/预览无需密码/);f.buttons[f.linkSelector].onclick();assert.equal(new URL(f.copied[0]).searchParams.get('view'),'read');
 assert.ok(f.rendered[0].some(value=>typeof value==='string'&&value.includes('PORIGINAL')));
 f.session.project={id:'POTHER',name:'后来工程'};f.buttons[f.idSelector].onclick();assert.equal(f.copied.at(-1),'PORIGINAL','copy must match the code shown in the captured dialog');
});

for(const kind of ['wiki','graph'])test(`${kind} late access metadata cannot rewrite a replaced or closed sharing dialog`,async()=>{
 for(const change of ['replace','close','project']){
  const f=fixture(kind);f.info.textContent='后来的内容';
  if(change==='replace')f.info.isConnected=false;
  if(change==='close')f.dialog.open=false;
  if(change==='project')f.session.project={id:'POTHER'};
  f.resolve({mode:'open'});await tick();assert.equal(f.info.textContent,'后来的内容');
 }
 const f=fixture(kind);f.info.isConnected=false;f.info.textContent='后来的内容';f.reject(new Error('旧请求失败'));await tick();assert.equal(f.info.textContent,'后来的内容');
});

test('graph joining uses the shared manager so passwordless and protected flows use one policy',()=>{
 const source=sources.graph,start=source.indexOf('function joinProjectModal('),end=source.indexOf('\nfunction shareModal(',start),joined=[];
 const ctx={projectManager:{join:id=>joined.push(id)}};vm.runInNewContext(source.slice(start,end)+'\njoinProjectModal("POPEN");',ctx);assert.deepEqual(joined,['POPEN']);
});
