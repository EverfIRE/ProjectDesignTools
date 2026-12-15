import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createPage,createBlock,searchPages} from '../public/core/wiki.js';
import {validateProject,applyOperations} from '../public/core/operations.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {defaultPlot} from '../public/core/plot.js';
import {compileAction} from '../public/automation-actions.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {importMarkdown,prepareProjectImport} from '../public/wiki-import.js';
import {applyHomeEdit} from '../public/wiki-home.js';
import {renderArticle} from '../public/wiki-editor.js';

function example(){const workbook=createWorkbook();workbook.sheets[0].cells={A1:{value:'成本测算'},A2:{value:12},B2:{value:null,formula:'=A2*3'}};const plot=defaultPlot();plot.title='振幅调试';return validateProject({...createLocalProject(),pages:[createPage('工程预算',{id:'budget',blocks:[createBlock('spreadsheet',{id:'costs',workbook}),createBlock('plot',{id:'signal',plot})]})]});}
test('structured blocks survive core, AI, Markdown and whole-project import, with searchable cell data',()=>{
 const project=example(),page=project.pages[0];
 const md=pageToMarkdown(page,project),read=importMarkdown(md,'预算.md',validateProject(createLocalProject())).page;
 assert.deepEqual(read.blocks[0].workbook,page.blocks[0].workbook);assert.deepEqual(read.blocks[1].plot,page.blocks[1].plot);
 const imported=prepareProjectImport({project},validateProject(createLocalProject()));assert.deepEqual(imported.pages[0].blocks[0].workbook,page.blocks[0].workbook);
 assert.equal(searchPages(project,'成本测算').length,1);assert.equal(searchPages(project,'振幅调试').length,1);
 const action=compileAction(project,'block.add',{pageId:page.id,type:'plot'});assert.ok(applyOperations(project,action.ops).pages[0].blocks[2].plot);
});
test('nested block expectations reject concurrent overwrites while read and edit share rich output',()=>{
 const project=example(),page=project.pages[0],base=page.blocks[0].workbook,changed=structuredClone(base);changed.sheets[0].cells.A2.value=50;
 const op={kind:'block:update',pageId:page.id,id:'costs',patch:{workbook:changed},expected:{workbook:base}},next=applyOperations(project,[op]);
 assert.throws(()=>applyOperations(next,[op]),/冲突|已被|改变|修改/);
 for(const editing of [false,true]){const html=renderArticle(page,project,{editing,selectedBlockId:'costs'}).html;assert.match(html,/成本测算/);assert.match(html,/formula-plot/);assert.match(html,/data-cell="B2"/);}
 let home=applyHomeEdit(project.home,{kind:'add',type:'content',blockType:'spreadsheet'}),item=home.modules.at(-1);
 home=applyHomeEdit(home,{kind:'block',id:item.id,patch:{workbook:changed}});assert.deepEqual(validateProject({...project,home}).home.modules.at(-1).block.workbook,changed);
});
