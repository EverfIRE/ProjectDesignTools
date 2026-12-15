import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('shared smart table preserves the active address picker until dismissal', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = condition => evaluate(`new Promise((resolve, reject) => {
    const started = performance.now();
    function poll() {
      if (${condition}) return resolve();
      if (performance.now() - started > 5000) return reject(Error(${JSON.stringify(condition)}));
      setTimeout(poll, 20);
    }
    poll();
  })`);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const set = (selector, value) => evaluate(`(() => {
    const input = ${find(selector)};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const row = '#app [data-record-row=a]';
  const picker = '#app dialog[data-address-picker][open]';
  const textarea = `${picker} [data-address-detail]`;
  const details = `shared.getDocument().tables[0].records[0].values`;
  const editAddress = async value => {
    await click(`${row} [data-address-open]`);
    await set(textarea, value);
  };

  await send('Page.navigate', { url: host.url });
  await wait('window.ready');
  await evaluate(`(async () => {
    const { mountSmartDocumentHost } = await import('/typed-smart-document.js');
    const { createLocalProject } = await import('/wiki-demo.js');
    const { createTypedPageOperations } = await import('/core/typed-pages.js');
    const { applyOperations } = await import('/core/operations.js');
    const baseline = structuredClone(sample);
    baseline.tables[0].fields.push({
      id: 'address', title: '地址', type: 'address', addressSettings: { level: 1, detailed: true },
    });
    baseline.tables[0].records[0].values.address = { districts: ['北京市'], detail: '原门牌' };
    window.createShared = () => {
      window.editor.destroy();
      window.shared?.destroy();
      let project = createLocalProject();
      const plan = createTypedPageOperations('smartTable', '共享测试表', { smartTable: baseline }, project);
      project = applyOperations(project, plan.operations);
      const resourceId = plan.page.resourceId;
      window.session = {
        project, authoritative: structuredClone(project), writable: true, isShared: true,
        workspace: { workspaceId: 'test' }, room: { clientId: 'test-client' },
        pending: [], nickname: '测试者', status: 'synced',
      };
      window.submitted = [];
      window.notices = [];
      window.shared = mountSmartDocumentHost(document.querySelector('#app'), {
        session, pageId: plan.page.id,
        persist: async ops => {
          const requestId = 'save-' + submitted.push(ops);
          session.pending = [{ opId: requestId }];
          session.status = 'saving';
          return { status: 'pending', requestId };
        },
        onMessage: (message, isError) => notices.push({ message, isError }),
      });
      window.remoteUpdate = (title, detail) => {
        const previous = session.project.resources.find(item => item.id === resourceId).smartTable;
        const document = structuredClone(previous);
        document.tables[0].records[0].values.title = title;
        if (detail) document.tables[0].records[0].values.address.detail = detail;
        session.project = applyOperations(session.project, [{
          kind: 'resource:update', resourceId, patch: { smartTable: document }, expected: { smartTable: previous },
        }]);
        session.authoritative = structuredClone(session.project);
        shared.refresh();
      };
      window.acknowledgeSave = () => {
        session.project = applyOperations(session.project, submitted[0]);
        session.authoritative = structuredClone(session.project);
        session.pending = [];
        session.status = 'synced';
        shared.refresh();
      };
    };
  })()`);

  await t.test('cancel and Escape apply the latest collaboration update', async () => {
    await evaluate('createShared()');
    for (const [method, title] of [['cancel', '远端初次更新'], ['escape', '远端再次更新']]) {
      await editAddress('临时门牌');
      assert.equal(await evaluate('shared.isDirty()'), false);
      await evaluate(`remoteUpdate(${JSON.stringify(title + '尚未最终')})`);
      await evaluate(`remoteUpdate(${JSON.stringify(title)})`);
      assert.equal(await evaluate(`${find(textarea)}?.value`), '临时门牌', 'remote updates must keep the open picker and its input');
      assert.equal(await evaluate(`${details}.title === ${JSON.stringify(title)}`), false);
      if (method === 'cancel') {
        await click(`${picker} [data-address-cancel]`);
      } else {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      }
      await wait(`!${find(picker)} && ${details}.title === ${JSON.stringify(title)}`);
      assert.equal(await evaluate(`${details}.address.detail`), '原门牌');
      assert.equal(await evaluate('shared.isDirty()'), false);
    }
  });

  await t.test('confirm after an unrelated update keeps both cells', async () => {
    await evaluate('createShared()');
    await editAddress('独立修改');
    await evaluate('remoteUpdate("远端标题")');
    await click(`${picker} [data-address-confirm]`);
    await wait('submitted.length === 1');
    const [op] = await evaluate('submitted[0]');
    assert.equal(op.expected.smartTable.tables[0].records[0].values.title, '远端标题');
    assert.equal(op.patch.smartTable.tables[0].records[0].values.address.detail, '独立修改');
  });

  await t.test('confirm after a same-cell update keeps a recoverable conflict', async () => {
    await evaluate('createShared()');
    await editAddress('本地新门牌');
    await evaluate('remoteUpdate("协作者标题", "协作者门牌")');
    assert.equal(await evaluate(`${find(textarea)}?.value`), '本地新门牌');
    await click(`${picker} [data-address-confirm]`);
    await wait('notices.some(notice => notice.isError && notice.message.includes("你的草稿已保留"))');
    assert.equal(await evaluate('shared.isDirty()'), true);
    assert.equal(await evaluate('shared.save()'), false);
    assert.equal(await evaluate(`${details}.address.detail`), '本地新门牌');
    assert.equal(await evaluate('submitted.length'), 0, 'saving the conflict cannot overwrite the collaborator');
  });

  await t.test('a save acknowledgment preserves a newer address draft', async () => {
    await evaluate('createShared()');
    await set(`${row} [data-cell-field=title]`, '上一笔提交');
    assert.equal(await evaluate('shared.save()'), false, 'the initial save waits for acknowledgment');
    await editAddress('确认后再保存的门牌');
    await evaluate('acknowledgeSave()');
    assert.equal(await evaluate(`${find(textarea)}?.value`), '确认后再保存的门牌');
    await click(`${picker} [data-address-confirm]`);
    await wait('!shared.isBusy()');
    assert.equal(await evaluate('shared.isDirty()'), true);
    assert.equal(await evaluate('shared.save()'), false, 'the subsequent save also waits for acknowledgment');
    const [operation] = await evaluate('submitted[1]');
    assert.equal(operation.expected.smartTable.tables[0].records[0].values.title, '上一笔提交');
    assert.equal(operation.patch.smartTable.tables[0].records[0].values.address.detail, '确认后再保存的门牌');
  });

  await t.test('revoking edit access closes the picker during a pending acknowledgment', async () => {
    await evaluate('createShared()');
    await set(`${row} [data-cell-field=title]`, '撤权前提交');
    assert.equal(await evaluate('shared.save()'), false);
    await editAddress('不能提交的门牌');
    await evaluate('session.writable = false; acknowledgeSave()');
    assert.equal(await evaluate(`!!${find(picker)}`), false);
    assert.equal(await evaluate('shared.isBusy()'), false);
    assert.equal(await evaluate('shared.isDirty()'), false);
    assert.equal(await evaluate(`${find('#app [data-action=save]')}.disabled`), true);
    assert.deepEqual(await evaluate(`[${details}.title, ${details}.address.detail]`), ['撤权前提交', '原门牌']);
  });
});
