import test from 'node:test';
import assert from 'node:assert/strict';
import * as navigation from '../public/project-navigation.js';
import {getOperationCatalog} from '../server/automation-api.js';

const origin = 'https://workspace.example';

test('a resource reading link preserves its target and can be consumed by the same workspace', async () => {
  const session = {isShared: true, room: {projectId: 'P_this'}, workspace: {publicUrl: origin}};
  const url = navigation.projectShareURL(session, {resourceId: 'resource:r_study'}, 'http://192.168.1.5');
  assert.equal(url.href, origin + '/?project=P_this&view=read#/resource/resource%3Ar_study');
  const {parseProjectLink} = await import('../public/core/project-link.js');
  assert.deepEqual(parseProjectLink(url.href, {origin, sharedOnly: true}), {
    origin, projectId: 'P_this', storage: 'shared', target: {kind: 'resource', id: 'resource:r_study'},
  });
});

test('project links accept home, page, graph and existing resource address forms', async () => {
  const {parseProjectLink} = await import('../public/core/project-link.js');
  for (const [path, target] of [
    ['/?project=P_this', {kind: 'home'}],
    ['/?project=P_this&view=read&focusBlock=block_one#/page/overview', {kind: 'page', id: 'overview'}],
    ['/graph.html?project=P_this&doc=chart&page=overview', {kind: 'document', id: 'chart'}],
    ['/?project=P_this&smartTable=table&smartView=view#/resource/page%3Aoverview%3Ablock_one', {kind: 'resource', id: 'page:overview:block_one'}],
    ['/?project=P_this#/resource/doc%3Achart', {kind: 'resource', id: 'doc:chart'}],
    ['/?project=P_this#/resource/media%3Ahome%3Amod%3Ablock%3A0', {kind: 'resource', id: 'media:home:mod:block:0'}],
  ]) assert.deepEqual(parseProjectLink(path, {origin, sharedOnly: true})?.target, target, path);
  assert.deepEqual(parseProjectLink('/?local=local_one#/home', {origin}), {
    origin, projectId: 'local_one', storage: 'local', target: {kind: 'home'},
  });
});

test('strict project links reject ambiguous context, unrecognized selectors and foreign origins', async () => {
  const {parseProjectLink} = await import('../public/core/project-link.js');
  for (const link of [
    '/?local=local_one#/home',
    '/?project=P_one&local=local_one#/home',
    '/?project=P_one&project=P_two#/home',
    '/?project=P_one&view=read&view=editor#/home',
    '/?project=P_one&doc=d_one#/page/page_one',
    '/?project=P_one&unknown=value#/home',
    '/?project=P_one&token=private#/home',
    '/?project=P_one#/page/%2F',
    '/?project=P_one#/resource/resource%253Ar_1',
    '/?project=P_one#/trash',
    '/graph.html?project=P_one',
    '/graph.html?project=P_one&doc=d_one#/page/page_one',
    '/nested/../?project=P_one#/home',
    'https://elsewhere.example/?project=P_one#/home',
    '//workspace.example/?project=P_one#/home',
    'https://name:secret@workspace.example/?project=P_one#/home',
  ]) assert.equal(parseProjectLink(link, {origin, sharedOnly: true}), null, link);
});

test('native optimistic guards are discoverable and optional', () => {
  const catalog = getOperationCatalog();
  for (const kind of ['home:replace', 'block:update', 'block:remove']) {
    const parameter = catalog.find(operation => operation.kind === kind).parameters;
    assert.deepEqual(parameter.properties.expectedRevision, {type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER}, kind);
    assert.ok(!parameter.required.includes('expectedRevision'), kind);
  }
});
