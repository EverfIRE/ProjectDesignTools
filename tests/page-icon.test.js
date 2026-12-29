import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {captureResourceSession,matchesResourceSession} from '../public/resource-actions.js';
import {captureResourceModal} from '../public/resource-modal.js';
import {draftKey,captureField,updateDraft,fieldDraftSubmission,settleDrafts} from '../public/wiki-drafts.js';
import {emptyGraph} from '../public/core/graph.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {PAGE_ICON_LIMITS, validatePageIcon, fitPageIconSize} from '../public/core/page-icon.js';
import {normalizePageIconImage, renderPageIcon, renderPageIconInput, readPageIconInput, bindPageIconInput} from '../public/page-icon.js';
import {createPage} from '../public/core/wiki.js';
import {validateProject, applyOperations} from '../public/core/operations.js';
import {renderArticle} from '../public/wiki-editor.js';
import {renderWikiSidebar} from '../public/wiki-frame.js';
import {renderHomePage} from '../public/wiki-home.js';
import {renderBlock} from '../public/wiki-content.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {importMarkdown, prepareProjectImport} from '../public/wiki-import.js';

function crc32(bytes){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(type,data){const body=Buffer.concat([Buffer.from(type),data]),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(body));return Buffer.concat([size,body,crc]);}
function png(width=1,height=1,{extra=[],alpha=99}={}){
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const rows=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++)rows[y*(width*4+1)+1+x*4+3]=alpha;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...extra.map(([type,data])=>chunk(type,data)),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
const uri=bytes=>`data:image/png;base64,${bytes.toString('base64')}`;
const image=uri(png(24,12));
const file=(bytes,type='image/png')=>new Blob([bytes],{type});
const date='2026-11-05T08:00:00.000Z';
const project=(pages=[])=>({id:'PROJECT',name:'测试工程',revision:0,createdAt:date,updatedAt:date,pages,documents:[{id:'canvas',name:'图表',mode:'graph',source:'',graph:emptyGraph()}]});

test('page icons preserve existing emoji and text, and accept only bounded static PNG data URLs',()=>{
 for(const text of ['', '📄', '🧑🏽‍💻', '笔记', '<svg>'])assert.equal(validatePageIcon(text),text);
 assert.equal(validatePageIcon(image),image);
 for(const invalid of [null,{},'a'.repeat(17),'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,aGVsbG8=', 'data:image/png;base64,AAAA',`${image}#fragment`,uri(png(129,1)),uri(png(1,129)),uri(png(1,1,{extra:[['acTL',Buffer.alloc(8)]]})),uri(png(1,1,{extra:[['tEXt',Buffer.alloc(33000)]]}))])assert.throws(()=>validatePageIcon(invalid),/图标/);
 const damaged=png(4,2);damaged[35]^=1;assert.throws(()=>validatePageIcon(uri(damaged)),/图标/);
 assert.throws(()=>validatePageIcon(uri(Buffer.concat([png(),Buffer.from('<svg/>')]))),/图标/);
});

test('fit bounds preserve aspect ratio and avoid enlarging small clipboard images',()=>{
 assert.deepEqual(fitPageIconSize(400,200),{width:128,height:64});
 assert.deepEqual(fitPageIconSize(20,80),{width:20,height:80});
 assert.deepEqual(fitPageIconSize(1,8000),{width:1,height:128});
 for(const size of [[0,10],[10,Infinity],[100000,20],[8192,8192]])assert.throws(()=>fitPageIconSize(...size),/图片/);
});

test('normalization checks source limits before decode, resizes through transparent PNG canvas and closes decoded resources',async()=>{
 let decoded=0,closed=0;const calls=[];
 const decodeImage=async()=>{decoded++;return {width:400,height:200,close(){closed++;}};};
 const createCanvas=(width,height)=>({getContext:()=>({clearRect(...args){calls.push(['clear',...args]);},drawImage(_,...args){calls.push(['draw',...args]);}}),toDataURL(type){assert.equal(type,'image/png');return uri(png(width,height));}});
 const result=await normalizePageIconImage(file(png(400,200)),{decodeImage,createCanvas});
 assert.equal(validatePageIcon(result),result);assert.deepEqual(calls,[['clear',0,0,128,64],['draw',0,0,128,64]]);assert.equal(closed,1);
 for(const input of [file(Buffer.from('<svg/>'),'image/svg+xml'),file(Buffer.from('<svg/>'),'image/png'),file(png(1,1),'text/html'),{size:PAGE_ICON_LIMITS.sourceBytes+1,type:'image/png'},file(png(8193,1))])await assert.rejects(normalizePageIconImage(input,{decodeImage,createCanvas}),/图片/);
 assert.equal(decoded,1);
});

test('normalization reduces PNG resolution when the encoded icon exceeds the byte cap and surfaces decode/encode errors',async()=>{
 const sizes=[];let closed=0;
 const opts={decodeImage:async()=>({width:1024,height:512,close(){closed++;}}),createCanvas:(w,h)=>({getContext:()=>({clearRect(){},drawImage(){}}),toDataURL:()=>{sizes.push([w,h]);return uri(png(w,h,{extra:w===128?[['tEXt',Buffer.alloc(33000)]]:[]}));}})};
 const result=await normalizePageIconImage(file(png(1024,512)),opts);
 assert.equal(validatePageIcon(result),result);assert.deepEqual(sizes,[[128,64],[96,48]]);assert.equal(closed,1);
 await assert.rejects(normalizePageIconImage(file(png()),{decodeImage:async()=>{throw new Error('decode');}}),/图片/);
 await assert.rejects(normalizePageIconImage(file(png()),{...opts,createCanvas:()=>({getContext:()=>null})}),/图片/);
 assert.equal(closed,2);
});

// A minimal event target exercises the same binder used by the real rendered fields.
function control(initial='📄',{dialog=null}={}){
 const listeners=new Map(),status={textContent:''},preview={innerHTML:'',querySelector:()=>initial.startsWith('data:')?{getAttribute:()=>initial}:null};
 const field={querySelector:selector=>selector==='[data-page-icon-preview]'?preview:selector==='[data-page-icon-status]'?status:null,setAttribute(){},removeAttribute(){}};
 const input={value:initial.startsWith('data:')?'':initial,dataset:initial.startsWith('data:')?{iconImage:'true'}:{},isConnected:true,disabled:false,readOnly:false,
 closest:selector=>selector==='dialog'?dialog:selector==='.selected-block-body'?null:field,addEventListener:(type,handler)=>listeners.set(type,handler)};
 return {input,status,preview,emit(type,clipboardData){const event={clipboardData,preventDefault(){this.prevented=true;}};listeners.get(type)?.(event);return event;}};
}
const clipboard=(blob,text='')=>({items:blob?[{kind:'file',type:blob.type,getAsFile:()=>blob}]:[],files:[],getData:format=>format==='text/plain'?text:''});
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('real icon binder accepts file clipboard and text, updates previews, and does not put image data in visible inputs',async()=>{
 const c=control(),changes=[];bindPageIconInput(c.input,{onChange:value=>changes.push(value),normalize:async()=>image});
 const event=c.emit('paste',clipboard(file(png())));assert.equal(event.prevented,true);
 assert.throws(()=>readPageIconInput(c.input,{requireReady:true}),/处理/);await tick();
 assert.equal(c.input.value,'');assert.equal(readPageIconInput(c.input),image);assert.match(c.preview.innerHTML,/<img[^>]*data:image\/png/);assert.deepEqual(changes,[image]);
 c.emit('paste',clipboard(null,'🦉'));assert.equal(readPageIconInput(c.input),'🦉');assert.deepEqual(changes,[image,'🦉']);
 c.emit('paste',{items:[],files:[file(png())],getData:()=>''});await tick();assert.equal(changes.at(-1),image);
});

test('async paste cannot overwrite a newer text edit, a newer paste, detached control or changed page/session/permission context',async()=>{
 for(const change of ['text','paste','detach','context']){
  let finish,context=0;const c=control(),changes=[];
  bindPageIconInput(c.input,{normalize:()=>new Promise(resolve=>{finish=resolve;}),captureContext:()=>{const before=context;return ()=>context===before;},onChange:value=>changes.push(value)});
  c.emit('paste',clipboard(file(png())));
  if(change==='text'){c.input.value='新';c.emit('input');}
  if(change==='paste')c.emit('paste',clipboard(null,'🌿'));
  if(change==='detach')c.input.isConnected=false;
  if(change==='context')context++;
  finish(image);await tick();assert.ok(!changes.includes(image),change);
 }
});

test('failed and unsupported pastes leave the old icon untouched and stale failures stay silent',async()=>{
 const c=control('🍃'),changes=[];bindPageIconInput(c.input,{normalize:async()=>{throw new Error('图片损坏');},onChange:value=>changes.push(value)});
 c.emit('paste',clipboard(file(png())));await tick();assert.equal(readPageIconInput(c.input),'🍃');assert.match(c.status.textContent,/图片损坏/);assert.deepEqual(changes,[]);
 c.emit('paste',clipboard(null,'data:image/svg+xml;base64,PHN2Zz4='));await tick();assert.equal(readPageIconInput(c.input),'🍃');assert.ok(c.status.textContent);
 let reject;const stale=control();bindPageIconInput(stale.input,{normalize:()=>new Promise((_,r)=>{reject=r;})});stale.emit('paste',clipboard(file(png())));stale.input.value='后来';stale.emit('input');reject(new Error('旧错误'));await tick();assert.equal(stale.status.textContent,'');
});

test('page icon rendering escapes text, renders only validated inline rasters and keeps a compact editable text field',()=>{
 assert.equal(renderPageIcon('🦉'),'🦉');assert.equal(renderPageIcon('<svg>'),'&lt;svg&gt;');
 assert.match(renderPageIcon(image),/<img[^>]*class="page-icon-image"[^>]*src="data:image\/png;base64,/);
 for(const value of ['https://track.example/pixel.png','data:image/svg+xml;base64,PHN2Zz4=','<img src=x onerror=1>'])assert.doesNotMatch(renderPageIcon(value),/<img/);
 const html=renderPageIconInput(image,{name:'icon',pageField:true});assert.match(html,/data-page-field="icon"/);assert.match(html,/data-page-icon-input/);assert.match(html,/value=""/);assert.doesNotMatch(html,/<input[^>]*value="data:/);
});

test('actual tree, article, link, home and inspector render paths support image icons and keep source content unchanged',()=>{
 const p=createPage('自定义图标',{icon:image,blocks:[]}),data=project([p]),before=structuredClone(data);
 for(const html of [renderWikiSidebar(data),renderArticle(p,data).html,renderArticle(p,data,{editing:true}).html,renderHomePage(data),renderBlock({type:'pageLink',pageId:p.id},data).html])assert.match(html,/<img[^>]*class="page-icon-image"[^>]*src="data:image\/png/);
 assert.match(renderArticle(p,data,{editing:true}).html,/data-page-icon-input/);assert.deepEqual(data,before);
});

test('validation, field updates, JSON import and Markdown import preserve inline image icons exactly',()=>{
 const p=createPage('资料',{icon:image,createdAt:date,updatedAt:date}),source=validateProject(project([p]));assert.equal(source.pages[0].icon,image);
 const updated=applyOperations(source,[{kind:'page:update',pageId:p.id,patch:{icon:'🌿'},expected:{icon:image}}]);assert.equal(updated.pages[0].icon,'🌿');
 const restored=applyOperations(updated,[{kind:'page:update',pageId:p.id,patch:{icon:image},expected:{icon:'🌿'}}]);assert.equal(restored.pages[0].icon,image);
 const markdown=pageToMarkdown(p,source),plan=importMarkdown(markdown,'资料.md',project());assert.equal(plan.page.icon,image);
 const merged=prepareProjectImport(JSON.parse(JSON.stringify(source)),project());assert.equal(merged.pages[0].icon,image);
 assert.throws(()=>validateProject(project([{...p,icon:'data:image/svg+xml;base64,PHN2Zz4='}])) ,/图标/);
});

const wikiSource=readFileSync(new URL('../public/wiki.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function wikiFunction(name,next,scope){
 const start=wikiSource.indexOf(`function ${name}(`),end=wikiSource.indexOf(next,start);
 assert.ok(start>=0&&end>start,`${name} function exists`);
 vm.runInNewContext(wikiSource.slice(start,end)+`\nthis.run=${name};`,scope);return scope.run;
}
function contextScope(page){
 const data=project(page?[page]:[]),dialog={open:true},session={project:data,isShared:true,workspace:{workspaceId:'workspace'},room:{clientId:'client'},ready:true};
 const scope={session,project:()=>session.project,location:{hash:'#/page/PAGE'},state:{mode:'edit',route:'page',drafts:{},collapsed:new Set()},editable:()=>session.ready,structuredClone,JSON,
 captureResourceSession,matchesResourceSession,captureResourceModal,draftKey};
 return {scope,dialog,data};
}

test('actual wiki paste guard rejects page, session, route, mode, permission, draft and dialog changes',()=>{
 const changes=[c=>{c.scope.session.project=project();},c=>{c.scope.session.room.clientId='new';},c=>{c.scope.session.workspace.workspaceId='new';},c=>{c.scope.session.ready=false;},c=>{c.scope.location.hash='#/home';},c=>{c.scope.state.mode='read';},c=>{c.scope.state.route='search';},c=>{c.data.pages[0].icon='新';},c=>{c.data.pages[0].archived=true;},c=>{c.data.pages=[];},c=>{c.scope.state.drafts[draftKey(c.data.pages[0].id,null,'icon')]={value:'草稿'};},c=>{c.dialog.open=false;},c=>{c.control.input.disabled=true;}];
 for(const change of changes){
  const c=contextScope(createPage('图标',{icon:'🍃'}));c.control=control('🍃',{dialog:c.dialog});
  const capture=wikiFunction('captureIconPasteContext','function captureRenderedFields(',c.scope),current=capture(c.control.input,c.data.pages[0].id);
  assert.equal(current(),true);change(c);assert.equal(current(),false);
 }
});

function formScope(page){
 const c=contextScope(page),input=control(page?.icon||'',{dialog:c.dialog}),button={disabled:false},error={textContent:''};
 c.fields={title:page?.title||'新页面',parentId:page?.parentId||'',summary:page?.summary||'',cover:page?.cover||'sage',tags:page?.tags?.join('，')||''};
 c.form={isConnected:true,closest:()=>c.dialog,querySelector:selector=>({'[data-page-icon-input]':input.input,'[type=submit]':button,'.form-error':error}[selector])};
 c.control=input;c.errors=[];c.operations=[];c.error=error;
 c.scope.pageTagEditor=page=>()=>[...page.tags];
 Object.assign(c.scope,{renderPageIconInput,readPageIconInput,bindPageIconInput:(el,options)=>bindPageIconInput(el,{...options,normalize:async()=>image}),captureField,updateDraft,fieldDraftSubmission,settleDrafts,
 FormData:class{get(name){return c.fields[name];}},$:()=>c.form,modal:(_title,_desc,html)=>{c.html=html;},closeModal:()=>{c.dialog.open=false;},toast:message=>c.errors.push(message),icon:()=>'',esc:value=>String(value??''),getBreadcrumbs:()=>[],PAGE_TEMPLATES:[],listChildren:()=>[],templateBlocks:()=>[],createPage,
 collectProjectResources:()=>[],flushDrafts(){},applyOperations:(project,operations)=>applyOperations(project,JSON.parse(JSON.stringify(operations))),persistDrafts(){},render(){},renderStatus(){},navigatePage(){},commit:ops=>{c.operations.push(...ops);return true;},commitAutomation:async({ops})=>{c.operations.push(...ops);return {status:'saved'};}});
 c.scope.captureIconPasteContext=wikiFunction('captureIconPasteContext','function captureRenderedFields(',c.scope);
 return c;
}

test('actual create and settings forms render and submit pasted images through their real icon controls',async()=>{
 for(const settings of [false,true]){
  const p=createPage('设置图标',{icon:'🍃'}),c=formScope(settings?p:null);
  const open=wikiFunction(settings?'pageSettings':'newPageModal',settings?'function pageMenu(':'function newInteractivePage(',c.scope);open(settings?p.id:null);
  if(!settings)assert.doesNotMatch(c.html,/name="(?:kind|existing|template)"/);
  assert.match(c.html,/data-page-icon-input/);c.control.emit('paste',clipboard(file(png())));
  await c.form.onsubmit({target:c.form,preventDefault(){}});assert.equal(c.operations.length,0);assert.match(c.error.textContent||c.errors.at(-1),/处理/);
  await tick();await c.form.onsubmit({target:c.form,preventDefault(){}});
  const operation=c.operations.find(op=>op.kind===(settings?'page:update':'page:add'));assert.ok(operation,JSON.stringify({settings,errors:c.errors,formError:c.error.textContent,icon:readPageIconInput(c.control.input),operations:c.operations}));assert.equal(settings?operation.patch.icon:operation.page.icon,image);
  assert.equal(c.data.pages[0]?.icon,settings?'🍃':undefined);
 }
});

test('actual side-panel binding records image strings as icon drafts without changing other text fields',async()=>{
 const page=createPage('侧栏',{icon:'🍃'}),c=contextScope(page),icon=control('🍃'),other=control('原摘要');
 icon.input.dataset.pageField='icon';other.input.dataset.pageField='summary';const changes=[];
 Object.assign(c.scope,{wikiAuthors:{refresh(){}},currentPage:()=>page,document:{querySelectorAll:()=>[icon.input,other.input]},captureField,readPageIconInput,
 bindPageIconInput:(el,options)=>bindPageIconInput(el,{...options,normalize:async()=>image}),editField:(field,value)=>changes.push([field.target.field,value]),editorFieldKey:()=>'',refreshArticlePreview:()=>null,resizeTextareas(){},$:()=>null});
 c.scope.captureIconPasteContext=wikiFunction('captureIconPasteContext','function captureRenderedFields(',c.scope);
 c.scope.updateEditorField=wikiFunction('updateEditorField',"document.addEventListener('compositionstart'",c.scope);
 wikiFunction('captureRenderedFields','function editField(',c.scope)();
 icon.emit('paste',clipboard(file(png())));await tick();assert.deepEqual(changes,[['icon',image]]);
 other.input.value='新摘要';c.scope.updateEditorField(other.input);assert.deepEqual(changes.at(-1),['summary','新摘要']);
});

test('synchronous image processing failures release pending state so the previous icon can still be saved',()=>{
 const c=control('🍃');bindPageIconInput(c.input,{normalize:()=>{throw new Error('图片不可用');}});
 c.emit('paste',clipboard(file(png())));assert.equal(readPageIconInput(c.input,{requireReady:true}),'🍃');assert.match(c.status.textContent,/图片不可用/);
});
