import assert from 'node:assert/strict';
import test from 'node:test';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('embedded table and open record detail repaint authorized person information without storing it', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async code => {
    const result = await send('Runtime.evaluate', { expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await evaluate('return window.ready'), true);
  const state = await evaluate(`
    const { applySmartDocumentOperations, createSmartDocument } = await import('/core/smart-document.js');
    const { createProjectSmartPersonInfoReader } = await import('/smart-document-person-info-reader.js');
    const { renderBlock, mountInteractiveBlocks } = await import('/wiki-content.js');
    const contact = 'wps:' + 'a'.repeat(64), tableId = 'table_1';
    const smartTable = applySmartDocumentOperations(createSmartDocument(), [
      { type:'field:add', tableId, field:{ id:'owner', title:'负责人',type:'contact',multipleContacts:false,personInfoSettings:{parts:['department']} } },
      { type:'record:add', tableId, record:{ id:'sample',values:{ field_1:'合成任务',owner:[{id:contact,name:'合成人员'}] } } },
    ]);
    const resultId = smartTable.tables[0].fields.find(field => field.type === 'personInfoResult').id;
    const draft = applySmartDocumentOperations(smartTable, [
      { type:'record:add', tableId, record:{ id:'draft',values:{ field_1:'未保存任务',owner:[{id:'wps:' + 'b'.repeat(64),name:'草稿人员'}] } } },
    ]);
    const root = document.querySelector('#reader');
    const block = id => ({id,type:'smartTable',smartTable:draft});
    const project = {id:'sampleProject',pages:[],resources:[]};
    root.innerHTML = renderBlock(block('first'),project).html + renderBlock(block('second'),project).html;
    const pending = [];
    const session = { project,workspace:{workspaceId:'ws'},isShared:true,ready:true,blocked:false,
      room:{projectId:project.id, clientId:'sampleClient',token:'sampleToken',authProvider:'wps',wpsIdentity:{appId:'app',companyId:'company',userId:'user'}},
      request(endpoint,args,options) { return new Promise(resolve => pending.push({endpoint,args,options,resolve})); }
    };
    const mount = () => mountInteractiveBlocks(root,{
      personInfoReader:createProjectSmartPersonInfoReader(session), readPersonInfoDocument:() => smartTable,
    });
    const settle = () => new Promise(resolve => setTimeout(resolve,0));
    const find = (host, selector) => root.querySelector('[data-smart-block-id=' + host + '] ' + selector);
    const grid = id => find(id, 'td[data-grid-field-id=' + resultId + ']')?.textContent.trim()
      ?? find(id, '[data-record-row=sample]')?.textContent.includes('研发测试部');
    const shows = id => typeof grid(id) === 'string' ? grid(id).includes('研发测试部') : grid(id);
    const detail = () => find('first','[data-reader-detail]').textContent.includes('研发测试部');
    let cleanup = mount();
    if (!pending.length) { cleanup(); return { requests:0 }; }
    const initial = [shows('first'),shows('second')];
    const open = find('first','[data-record-row=sample] [data-action=record-detail]');
    open.click();
    pending[0].resolve({people:[{id:contact,values:{department:'研发测试部'}}]});
    await settle();
    const loaded = [shows('first'),shows('second'),detail()];
    const serialized = [...root.querySelectorAll('.sd-document-data')].some(script => script.textContent.includes('研发测试部'));
    session.blocked = true;
    cleanup.refreshPersonInfo();
    await settle();
    const revoked = [shows('first'),shows('second'),detail()];
    cleanup();
    session.blocked = false;
    cleanup = mount();
    const next = pending.at(-1);
    cleanup();
    next.resolve({people:[{id:contact,values:{department:'研发测试部'}}]});
    await settle();
    const late = shows('first');
    const { mountSmartDocumentViews } = await import('/smart-document-view.js');
    let sharedValue;
    const unmount = mountSmartDocumentViews(root,{readPersonInfo:(id,part)=>id===contact&&part==='department' ? sharedValue : undefined});
    find('first','[data-record-row=sample] [data-action=record-detail]').click();
    sharedValue = '研发测试部';
    unmount.refreshPersonInfo();
    const shared = [shows('first'),detail()];
    sharedValue = undefined;
    unmount.refreshPersonInfo();
    const cleared = [shows('first'),detail()];
    unmount();
    return { initial,loaded,serialized,revoked,aborted:next.options.signal.aborted, late,shared,cleared,requests:pending.length,
      endpoint:pending[0].endpoint, args:pending[0].args };
  `);
  assert.deepEqual(state, {
    initial: [false,false], loaded: [true,true,true], serialized: false, revoked:[false,false,false],
    aborted:true, late:false, shared:[true,true], cleared:[false,false], requests:2, endpoint:'/api/projects/sampleProject/smart-person-info',
    args:{requests:[{contactId:'wps:' + 'a'.repeat(64),parts:['department']}]},
  });
});
