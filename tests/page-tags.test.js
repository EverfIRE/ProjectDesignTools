import test from 'node:test';
import assert from 'node:assert/strict';
import {pageTagIndex,matchPageTags,tagKey} from '../public/core/page-tags.js';
import {createPage,searchPages} from '../public/core/wiki.js';
import {editingGuide} from '../public/core/editing-guide.js';
import {articleTags,homeTags} from '../public/wiki-tags.js';

test('tag counts follow visible pages and search without rewriting authored variants',()=>{
  const pages=[[' ＧＰＵ ','Gpu','角色','角色设计','新角色'],['角色','GPU'],['已归档'],['隐藏'],[' '],[]]
    .map((tags,i)=>createPage('页面 '+i,{tags,id:'item_'+i,archived:i===2}));
  pages[3].vault={};
  const copy=structuredClone(pages);
  const {tags,byKey,untagged}=pageTagIndex(pages);
  assert.equal(untagged,2);
  assert.equal(tags.length,4);
  assert.deepEqual(byKey.get('gpu'),{name:'ＧＰＵ',key:'gpu',count:2});
  assert.deepEqual(matchPageTags(tags,'角色').map(t=>t.name),['角色','角色设计','新角色']);
  for(const item of tags)assert.equal(searchPages({pages},'',{tag:item.name}).length,item.count);
  assert.equal(searchPages({pages},'',{untagged:true}).length,untagged);
  assert.equal(tagKey(' GPU '),tagKey('ＧｐＵ'));
  assert.match(homeTags(pages,1),/data-browse-tags/);
  assert.match(articleTags(pages[0]),/data-more-tags="1"/);
  assert.deepEqual(pages,copy);
});

test('the full tag index is searchable past the first batch and advice stays short',()=>{
  const pages=Array.from({length:500},(_,i)=>createPage('页面 '+i,{tags:Array.from({length:12},(_,j)=>'类别'+(i*12+j))}));
  const {tags}=pageTagIndex(pages);
  assert.equal(tags.length,6000);
  assert.equal(matchPageTags(tags,'类别５９９９')[0].name,'类别5999');
  assert.deepEqual(matchPageTags(tags,'',true).slice(0,3).map(t=>t.name),['类别0','类别1','类别2']);
  assert.equal(editingGuide({pages}).current.suggestedTags.length,12);
  const list={tagMode:'list',allowedTags:['模型','设计']};
  assert.deepEqual(editingGuide({pages,aiRules:{writeLimits:list}}).current.suggestedTags,list.allowedTags);
});
