import test from 'node:test';
import assert from 'node:assert/strict';
import {diagramBlankTarget,mountDiagramNavigation} from '../public/diagram-navigation.js';
import {renderBlock} from '../public/wiki-content.js';
import {renderHomePage} from '../public/wiki-home.js';
import {createDefaultHome,createHomeModule} from '../public/core/home.js';
import {createBlock} from '../public/core/wiki.js';
import {Element} from './helpers/canvas-dom.js';

const node=(tag,attrs={})=>{const result=new Element(tag,{});for(const [key,value]of Object.entries(attrs))result.setAttribute(key,value);return result;};
function fixture(){
 const root=node('main'),listeners=new Map(),opened=[],errors=[];
 const element={addEventListener(type,listener){listeners.set(type,listener);},removeEventListener(type,listener){if(listeners.get(type)===listener)listeners.delete(type);}};
 const dispose=mountDiagramNavigation({root,element,onOpen:hit=>opened.push(hit),onError:error=>errors.push(error)});
 const add=(id='diagram_one',home=false)=>{
  const block=node('section',{class:'wiki-block','data-block':id}),content=node('div',{class:'block-content'}),card=node('div',{class:'diagram-card','data-diagram-doc':'flow'}),header=node('div',{class:'diagram-header'}),title=node('strong'),headerIcon=node('svg'),captionArea=node('div',{class:'media-figure'}),caption=node('figcaption'),canvas=node('div',{class:'embedded-graph'}),svg=node('svg'),background=node('rect');
  if(home){const module=node('section',{'data-home-module':'home_'+id}),preview=node('div',{class:'home-module-preview component-size-content'}),body=node('div',{class:'home-module-body'});root.append(module);module.append(preview);preview.append(body);body.append(block);}else root.append(block);
  block.append(content);content.append(card);card.append(header,canvas,captionArea);header.append(headerIcon,title);captionArea.append(caption);canvas.append(svg);svg.append(background);
  return {block,content,card,header,title,headerIcon,captionArea,caption,canvas,svg,background};
 };
 const emit=(type,target,time,extra={})=>{
  const event={target,button:0,timeStamp:time,clientX:200,clientY:150,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};listeners.get(type)?.(event);return event;
 };
 return {root,opened,errors,dispose,add,emit,listeners};
}

test('rendered diagram sources are identifiable in reading and editing previews',()=>{
 const project={pages:[],documents:[{id:'flow',mode:'text',source:'flowchart LR; A-->B;',name:'流程'}]};
 for(const editable of [true,false]){
  const html=renderBlock({id:'block',type:'diagram',docId:'flow',caption:'图表说明'},project,{editable}).html;
  assert.match(html,/data-diagram-doc="flow"/);assert.match(html,/双击画布、标题栏或说明区打开关系图/);
  assert.match(html,/<div class="diagram-header">/);assert.match(html,/<div class="media-figure"><figcaption>图表说明<\/figcaption><\/div><\/div>/);
 }
 assert.doesNotMatch(renderBlock({id:'empty',type:'diagram',docId:'missing'},project).html,/data-diagram-doc=/);
});

test('blank SVG background, margins and expanded component whitespace resolve the same source',()=>{
 const h=fixture(),part=h.add();
 for(const target of [part.background,part.svg,part.canvas,part.card,part.content,part.block])assert.deepEqual(diagramBlankTarget(target,h.root),{docId:'flow',blockId:'diagram_one',homeModuleId:''});
 h.dispose();
});

test('nodes, edges, group labels, controls and component sizing handles never open a graph',()=>{
 const h=fixture(),part=h.add();
 for(const attrs of [{'data-node':'A'},{'data-edge':'edge'},{'data-group':'group'},{class:'node'},{class:'edgeLabel'},{class:'flowchart-link'},{class:'cluster-label'}]){
  const shape=node('g',attrs),child=node('rect');shape.append(child);part.svg.append(shape);assert.equal(diagramBlankTarget(child,h.root),null);
 }
 for(const tag of ['button','a','input','textarea','select','text','foreignObject']){const child=node(tag);part.svg.append(child);assert.equal(diagramBlankTarget(child,h.root),null);}
 for(const attrs of [{'data-resize-handle':'s'},{class:'block-tools'},{class:'media-figure'}]){const child=node('div',attrs);part.block.append(child);assert.equal(diagramBlankTarget(child,h.root),null);}
 assert.equal(diagramBlankTarget(node('div'),h.root),null);h.dispose();
});

test('diagram title, header icon, caption text and caption margins open their own graph source',()=>{
 const h=fixture(),part=h.add();
 for(const target of [part.header,part.title,part.headerIcon,part.captionArea,part.caption])assert.deepEqual(diagramBlankTarget(target,h.root),{docId:'flow',blockId:'diagram_one',homeModuleId:''});
 for(const parent of [part.header,part.caption])for(const tag of ['button','a','input']){const target=node(tag);parent.append(target);assert.equal(diagramBlankTarget(target,h.root),null,'explicit controls preserve their own actions');}
 h.dispose();
});

for(const home of [true,false])for(const area of ['header','caption'])test(`${home?'home':'ordinary'} diagram ${area} double-click survives selection redraw and opens only once`,async()=>{
 const h=fixture();let part=h.add('diagram_one',home);
 h.emit('click',part[area],100);part.block.remove();part=h.add('diagram_one',home);
 h.emit('click',part[area],200,{detail:2});h.emit('dblclick',part[area],201,{detail:2});await Promise.resolve();
 assert.deepEqual(h.opened,[{docId:'flow',blockId:'diagram_one',homeModuleId:home?'home_diagram_one':''}]);h.dispose();
});

for(const home of [true,false])test(`double-click survives the ${home?'home':'ordinary'} editor's first-click component rerender`,async()=>{
 const h=fixture();let part=h.add('diagram_one',home);
 const first=h.emit('click',part.background,100);assert.equal(first.stopped,undefined);await Promise.resolve();assert.equal(h.opened.length,0);
 part.block.remove();part=h.add('diagram_one',home);
 const second=h.emit('click',part.background,250,{detail:2});assert.equal(second.stopped,true);
 h.emit('dblclick',part.background,251,{detail:2});await Promise.resolve();
 assert.equal(h.opened.length,1);assert.equal(h.opened[0].homeModuleId,home?'home_diagram_one':'');
 h.emit('click',part.background,400);h.emit('click',part.background,500,{detail:2});h.emit('dblclick',part.background,501,{detail:2});await Promise.resolve();assert.equal(h.opened.length,2,'a later independent double-click is still accepted');h.dispose();
});

test('two separate components and drag-sized displacement do not count as a double-click',async()=>{
 const h=fixture(),a=h.add('a'),b=h.add('b');
 h.emit('click',a.background,100);h.emit('click',b.background,200);h.emit('click',b.background,300,{clientX:220});await Promise.resolve();assert.equal(h.opened.length,0);h.dispose();
});

test('native double-clicks open a graph once and modifiers preserve their original gesture',async()=>{
 const h=fixture(),part=h.add();
 h.emit('dblclick',part.background,100,{ctrlKey:true});h.emit('dblclick',part.background,200,{button:2});await Promise.resolve();assert.equal(h.opened.length,0);
 h.emit('dblclick',part.background,800);await Promise.resolve();assert.equal(h.opened.length,1);h.dispose();
});

test('disposing the binding cancels an already queued open and removes both listeners',async()=>{
 const h=fixture(),part=h.add();h.emit('dblclick',part.background,100);h.dispose();await Promise.resolve();assert.equal(h.opened.length,0);assert.equal(h.listeners.size,0);
});

test('the actual homepage editing markup keeps graph hit targets active while text previews accept inline editing',async()=>{
 const home=createDefaultHome(),graph=createHomeModule('content',{id:'home_diagram_one',block:createBlock('diagram',{id:'diagram_one',docId:'flow'})}),text=createHomeModule('content',{id:'home_text',block:createBlock('markdown',{content:'保留普通文本组件选择行为'})});home.modules.push(graph,text);
 const project={id:'PROJECT',name:'工作项目',home,pages:[],documents:[{id:'flow',name:'关系图',mode:'text',source:'flowchart LR; A-->B;'}]};
 const html=renderHomePage(project,{home,editing:true,canEdit:true,withPalette:true,selectedModuleId:graph.id});
 const preview=id=>new RegExp('data-home-module="'+id+'"[\\s\\S]*?<div class="home-module-preview[^>]*>').exec(html)?.[0].split('<div class="home-module-preview').at(-1);
 const h=fixture(),part=h.add('diagram_one',true),actualPreview=part.block.closest('.home-module-preview');
 if(/\binert\b/.test(preview(graph.id)))actualPreview.setAttribute('inert','');
 // Browsers retarget hits away from inert subtrees to the live module parent.
 const hit=part.background.closest('[inert]')?.parentElement||part.background;
 h.emit('click',hit,100);h.emit('click',hit,200);h.emit('dblclick',hit,201);await Promise.resolve();
 assert.equal(h.opened.length,1,'the actual home preview must not swallow blank double-clicks');
 assert.doesNotMatch(preview(text.id),/\binert\b/,'text previews accept double-click for inline editing');
 assert.match(html,/data-graph-link="flow"[^>]*>[\s\S]*?打开图形画布/,'selected home graph has an explicit source-edit action');h.dispose();
});
