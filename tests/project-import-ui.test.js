import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectImportWizard } from '../public/wiki-project-import.js';

// Simulate only the dialog, input values and FormData. Production wizard code
// renders the form, captures its fields and handles closing/reopening it.
function dialogHarness(t) {
  let root;
  const dialog = {
    open: false, listeners: [], classList: { toggle() {} },
    showModal() { this.open = true; },
    querySelectorAll() { return []; },
    addEventListener(type, listener) { if (type === 'close') this.listeners.push(listener); },
    close() { this.open = false; for (const listener of this.listeners.splice(0)) listener(); },
  };
  const makeRoot = () => ({
    form: null, listeners:new Map(), addEventListener(type,listener) {this.listeners.set(type,listener);}, contains(element) { return element === this.form; },
    set innerHTML(html) {
      this.form = null;
      if (!html.includes('id="project-import-form"')) return;
      const elements = {};
      for (const [, attributes] of html.matchAll(/<input\b([^>]+)>/g)) {
        const name = /\bname="([^"]+)"/.exec(attributes)?.[1];
        if (name) elements[name] = Object.assign(new EventTarget(),{ name, value: /\bvalue="([^"]*)"/.exec(attributes)?.[1] || '', disabled:false, required:/\brequired\b/.test(attributes) });
      }
      for(const [,attributes,options]of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)){
        const name=/\bname="([^"]+)"/.exec(attributes)?.[1],choices=[...options.matchAll(/<option\b([^>]*)>/g)];
        const chosen=choices.find(match=>/\bselected\b/.test(match[1]))||choices[0];
        if(name)elements[name]=Object.assign(new EventTarget(),{name,value:/\bvalue="([^"]*)"/.exec(chosen?.[1]||'')?.[1]||'',disabled:false});
      }
      const wrappers=new Map([...html.matchAll(/\b(data-access-[a-z-]+)/g)].map(match=>['['+match[1]+']',{hidden:false,textContent:''}]));
      this.form = {id:'project-import-form', elements,querySelector:selector=>wrappers.get(selector)||null };
    },
  });
  const content = { set innerHTML(_html) { root = makeRoot(); } };
  const globals = {
    document: { querySelector(selector) { return { '#wiki-modal': dialog, '#modal-content': content, '#project-import-root': root, '#project-import-form': root?.form }[selector] || null; } },
    FormData: class {
      constructor(form) { this.form = form; }
      *[Symbol.iterator]() { for (const [name, input] of Object.entries(this.form.elements)) if(!input.disabled)yield [name, input.value]; }
    },
  };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => { for (const [key, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]; });
  return { dialog, form: () => root?.form,submit:()=>root.listeners.get('submit')?.({target:root.form,preventDefault(){}}) };
}

test('closing and reopening an import clears all password inputs while retaining project name and nickname', t => {
  const h = dialogHarness(t);
  const summary = { name: '备份项目', sourceProjectId: 'OLD', sourceRevision: 3, pages: 1, archivedPages: 0, documents: 1, assets: 0, mediaBytes: 0, homeModules: 4, externalReferences: 0 };
  const wizard = createProjectImportWizard({ controller: { snapshot: () => ({ phase: 'ready', fileName: 'project.zip', summary }) } });
  wizard.open();
  const prior = h.form();
  prior.elements.name.value = 'Reviewed project'; prior.elements.nickname.value = '小林';
  for (const field of ['password', 'confirmPassword', 'readerPassword']) prior.elements[field].value = 'test-secret';
  h.dialog.close(); wizard.open();
  for (const field of ['password', 'confirmPassword', 'readerPassword']) {
    assert.equal(h.form().elements[field].value, '', `${field} must not be restored from the closed form`);
    assert.equal(prior.elements[field].value, '', `${field} must also be removed from the old inputs`);
  }
  assert.equal(h.form().elements.name.value, 'Reviewed project');
  assert.equal(h.form().elements.nickname.value, '小林');
});

test('a queued close event from a preceding dialog cannot hide the reopened import wizard', t => {
  const h = dialogHarness(t);
  const wizard = createProjectImportWizard({ controller: { snapshot: () => ({ phase: 'idle', fileName: '' }) } });
  wizard.open();
  // Native dialogs dispatch close asynchronously: a later step can already be
  // open when the previous close arrives.
  for (const listener of [...h.dialog.listeners]) listener();
  assert.equal(wizard.isVisible(), true);
  h.dialog.close();
  assert.equal(wizard.isVisible(), false);
});


test('real import wizard selects passwordless access, excludes disabled credentials and retains the selected mode when reopened',t=>{
 const h=dialogHarness(t),calls=[];
 const summary={name:'备份工程',sourceProjectId:'OLD',sourceRevision:0,pages:1,documents:1,assets:0,homeModules:4};
 const wizard=createProjectImportWizard({controller:{snapshot:()=>({phase:'ready',fileName:'backup.zip',summary}),commit:fields=>calls.push(fields)},getNickname:()=> '访客'});
 wizard.open();let form=h.form();assert.ok(form.elements.accessMode);
 assert.equal(form.elements.password.required,true);assert.equal(form.elements.confirmPassword.required,true);
 form.elements.accessMode.value='open';form.elements.accessMode.dispatchEvent(new Event('change'));
 assert.equal(form.elements.password.disabled,true);assert.equal(form.elements.confirmPassword.disabled,true);assert.equal(form.elements.readerPassword.disabled,true);
 form.elements.password.value='stale-secret';form.elements.confirmPassword.value='stale-secret';form.elements.readerPassword.value='stale-reader';
 h.submit();assert.equal(calls[0].accessMode,'open');assert.equal(calls[0].password,undefined);assert.equal(calls[0].readerPassword,undefined);
 h.dialog.close();wizard.open();form=h.form();assert.equal(form.elements.accessMode.value,'open');assert.equal(form.elements.password.value,'');assert.equal(form.elements.password.required,false);
 form.elements.accessMode.value='public-read';form.elements.accessMode.dispatchEvent(new Event('change'));assert.equal(form.elements.password.required,true);assert.equal(form.elements.readerPassword.disabled,true);
});
