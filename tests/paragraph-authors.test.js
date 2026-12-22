import test from 'node:test';
import assert from 'node:assert/strict';
import {splitParagraphs, alignParagraphAuthors} from '../public/core/paragraph-authors.js';
import {continueText} from '../public/wiki-smart-text.js';

const text = (source,mode) => splitParagraphs(source,mode).map(part => part.text);
const align = (before,after,authors,actor = '本次编辑') =>
  alignParagraphAuthors(before.join('\n\n'),after.join('\n\n'),authors,actor);

test('paragraph source offsets preserve mixed line endings, indentation, emoji and soft breaks', () => {
  const source = ' \r\n# 标题🖊️\r\n　　甲  \r\n续行\r\t \nBeta\r\r  结束  \n';
  const parts = splitParagraphs(source);
  assert.deepEqual(parts.map(p => p.text),['# 标题🖊️','　　甲  \r\n续行','Beta','  结束  ']);
  assert.deepEqual(parts.map(p => p.kind),['heading','paragraph','paragraph','paragraph']);
  for (const {text,start,end} of parts) {
    assert.equal(source.slice(start,end),text);
    assert.equal(start,source.indexOf(text));
  }
  const soft = continueText('甲乙',1,1,{soft:true}).value;
  const hard = continueText('甲乙',1,1).value;
  assert.deepEqual(text(soft),[soft]);
  assert.deepEqual(text(hard),['甲','乙']);
});

test('plain lines and opaque fields do not use Markdown syntax or manufacture empty authors', () => {
  const source = 'a\n# b\r\nc\r \r  d';
  assert.deepEqual(text(source,'plain'),['a','# b','c','  d']);
  assert.deepEqual(text(source,'single'),[source]);
  assert.deepEqual(alignParagraphAuthors(source,'a\r\n# d\rc',['x','y','z','w'],'编辑','plain'),['x','编辑','z']);
  assert.deepEqual(alignParagraphAuthors(source,source+'!',['x'],'编辑','single'),['编辑']);
  for (const input of [null,undefined,42,[],{},'  \n \r　\t']) {
    for (const mode of ['plain','single','markdown','callout']) assert.deepEqual(splitParagraphs(input,mode),[]);
  }
});

test('headings, divider, list items, wrapped quotes and tables each have stable boundaries', () => {
  const fragments = [
    ['heading','标题\n==='],['paragraph','正文'],['heading','### 执行'],
    ['list','1. 计划\n   详情'],['list','2. 输出'],['list','   - [ ] 核对'],
    ['quote','> A\n> B\nC'],['quote','> D'],['quote','>> 多层引用'],
    ['divider','* * *'],['table','|状态|负责|\n|:-|--:|\n|完成|甲|\n|未完成|乙|']
  ];
  const source = '标题\n===\n正文\n### 执行\n1. 计划\n   详情\n2. 输出\n   - [ ] 核对\n> A\n> B\nC\n>\n> D\n>> 多层引用\n\n* * *\n|状态|负责|\n|:-|--:|\n|完成|甲|\n|未完成|乙|';
  for (const mode of ['markdown','callout']) {
    assert.deepEqual(splitParagraphs(source,mode).map(p => [p.kind,p.text]),fragments);
  }
  const names = fragments.map((_,i) => String(i));
  const edited = source.replace('2. 输出','2. 交付').replace('> D','> D 修订');
  assert.deepEqual(alignParagraphAuthors(source,edited,names,'周明','callout'),
    names.map((name,i) => [4,7].includes(i) ? '周明' : name));
});

test('fences suppress fake headings, lists and blank paragraph boundaries', () => {
  const fenced = '````js\n# heading\n\n- item\n```\n~~~\n> ````\n````';
  const quoted = '> ~~~js\n> # title\n>\n> - marker\n> ~~~';
  const indented = '    x\n\n    y';
  const open = '~~~\n\n正文\n# heading';
  const source = ['前',fenced,quoted,indented,open].join('\n\n');
  assert.deepEqual(text(source),['前',fenced,quoted,indented,open]);
  assert.deepEqual(splitParagraphs(source).map(p => p.kind),['paragraph','code','code','code','code']);
  assert.deepEqual(alignParagraphAuthors(source,source.replace('item','item2'),['甲','乙','丁','戊','己'],'丙'),['甲','丙','丁','戊','己']);
});

test('creating and resaving a block never fills unknown history with the viewing user', () => {
  const old = ['正文','原文','待办'];
  assert.deepEqual(align([],old,[]),['本次编辑','本次编辑','本次编辑']);
  assert.deepEqual(align(old,old,undefined),['','','']);
  assert.deepEqual(align(old,old,['甲','','乙']),['甲','','乙']);
  assert.deepEqual(align(old,['正文','修订','待办'],undefined),['','本次编辑','']);
  assert.deepEqual(align(old,[],['甲','乙','丙']),[]);
  assert.deepEqual(alignParagraphAuthors('甲\r\n续\r\n\r\n乙','\n甲\n续\n\n\n乙\n',['A','B'],'C'),['A','B']);
  assert.deepEqual(align(['内容'],['　　内容'],['原名']),['本次编辑']);
});

test('moving identical source ranges preserves their labels, including unknown history', () => {
  const before = ['一','二','三','四','五','六'];
  const names = Object.freeze(['甲','乙','','丁','戊','己']);
  assert.deepEqual(align(before,['二','五','六','三','一','四'],names),['乙','戊','己','','甲','丁']);
  assert.deepEqual(align(before,['新','五','二','一','三','合并修订'],names),['本次编辑','戊','乙','甲','','本次编辑']);
  assert.deepEqual(align(['一二','三'],['一','二','三'],['甲','乙']),['本次编辑','本次编辑','乙']);
  assert.deepEqual(align(['一','二','三'],['一二','三'],['甲','丁','乙']),['本次编辑','乙']);
});

test('duplicates use unchanged context and each old source can be consumed only once', () => {
  const before = ['A','x','B','x','C'];
  const names = ['甲','前','乙','后','丙'];
  assert.deepEqual(align(before,['A','B','x','C'],names),['甲','乙','后','丙']);
  assert.deepEqual(align(before,['新增','B','x','尾'],names),['本次编辑','乙','后','本次编辑']);
  assert.deepEqual(align(before,['新增','x','B','尾'],names),['本次编辑','前','乙','本次编辑']);
  assert.deepEqual(align(before,['A','x','x','B','x','C'],names),['甲','前','本次编辑','乙','后','丙']);
  assert.deepEqual(align(['重复','重复'],['前','重复'],['甲','乙']),['本次编辑','乙']);
  assert.deepEqual(align(['x'],['x','x','x'],['']),['','本次编辑','本次编辑']);
});

test('malformed and misaligned labels stay unknown and input is never modified', () => {
  const names = Object.freeze(['甲',''.padEnd(49,'x'),{},'  ']);
  assert.deepEqual(align(['1','2','3','4'],['2','3','4','1','new'],names,null),['','','','甲','']);
  assert.deepEqual(align(['1','2'],['1','new','2'],['甲']),['','本次编辑','']);
  assert.deepEqual(align(['1'],['1','new'],{0:'甲',length:1}),['','本次编辑']);
  assert.deepEqual(alignParagraphAuthors('已知','未知',['甲'],undefined),['']);
});

test('a near-limit document of repeated paragraphs aligns without a quadratic diff matrix', () => {
  const count = 24000;
  const previous = '开头\n\n' + '同\n\n'.repeat(count) + '结尾';
  const names = Array.from({length:count + 2},(_,i) => '作者'+i);
  const next = '首\n\n' + '同\n\n'.repeat(count) + '尾';
  const result = alignParagraphAuthors(previous,next,names,'新');
  assert.deepEqual(result,['新',...names.slice(1,-1),'新']);
});
