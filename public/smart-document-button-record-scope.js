import { bindAutomationConditions, smartAutomationConditionsMarkup } from './smart-document-automation-settings.js';
import { esc } from './smart-document-render.js';
import { bindSmartButtonConditionValue } from './smart-document-button-condition-value.js';

const stepPrefix = 'step:';
const scopeLabel = (lookup, deleting) => lookup ? '设置查找范围' : deleting ? '删除的记录范围' : '修改的记录范围';

export const smartButtonRecordScopeMarkup = (lookup = false, deleting = false) => `<label>${scopeLabel(lookup, deleting)}<select name="buttonRecordScope" required></select></label>
  <section class="sd-button-record-scope-conditions" data-button-record-scope-conditions aria-label="记录范围的筛选条件" hidden></section>`;

export function bindSmartButtonRecordScope(pane, { table, getDocument, action, selfId, sources, lookup = false, deleting = false }) {
  const select = pane.querySelector('[name=buttonRecordScope]');
  const host = pane.querySelector('[data-button-record-scope-conditions]');
  const placeholder = lookup ? '请选择查找范围' : `请选择${scopeLabel(false, deleting)}`;
  const drafts = new Map();
  let current;

  function show(target) {
    if (!target) { current = undefined; host?.replaceChildren(); refresh(); return; }
    if (!drafts.has(target.id)) {
      const stored = action?.tableId === target.id ? action.scope : undefined;
      const defaultScope = lookup ? 'all' : target.id === table.id ? 'trigger' : '';
      const value = stored?.type === 'step' ? stepPrefix + (sources.stepId(stored.sourceStep) ?? `missing-${stored.sourceStep}`)
        : stored === null ? '' : stored?.type ?? defaultScope;
      const draft = { target, value };
      if (host) {
        draft.node = pane.ownerDocument.createElement('div');
        draft.node.innerHTML = smartAutomationConditionsMarkup(stored?.conditions, '筛选条件');
        draft.editor = bindAutomationConditions(draft.node, target, getDocument, target.id === table.id ? selfId : undefined, {
          contactViewer: true,
          mountSourceOperand: (operand, { rule, field, operator, binding }) => bindSmartButtonConditionValue(operand, {
            field, operator, binding:binding ?? (rule.sourceFieldId ? sources.restore(rule) : undefined), sources,
          }),
        });
        draft.editor.show('recordScope', true);
      }
      drafts.set(target.id, draft);
    }
    current = drafts.get(target.id);
    host?.replaceChildren(current.node);
    refresh();
  }

  function refresh() {
    select.disabled = !current;
    const { target, value } = current ?? {};
    const earlier = target ? sources.scopeChoices(target) : [];
    const choices = [{ value:'', title:placeholder }];
    if (target?.id === table.id) choices.push({ value:'trigger', title:'第1步按钮触发的记录' });
    for (const source of earlier) choices.push({ value:stepPrefix+source.id, title:source.title, number:source.number });
    if (target) choices.push({ value:'all', title:'所有记录' });
    if (target && host) choices.push({ value:'matching', title:'满足条件的记录' });
    let issue = '';
    if (value?.startsWith(stepPrefix) && !choices.some(choice => choice.value === value)) {
      const { number, error } = sources.resolveScope(value.slice(stepPrefix.length), target);
      issue = error;
      choices.push({ value, title:number ? `第${number}步的记录（来源失效）` : '已删除步骤的记录（来源失效）' });
    }
    select.innerHTML = choices.map(choice => `<option value="${esc(choice.value)}"${choice.number ? ` data-source-step="${choice.number}"` : ''}>${esc(choice.title)}</option>`).join('');
    select.value = value ?? '';
    select.toggleAttribute('data-invalid-record-scope', Boolean(issue));
    select.title = issue;
    if (host) host.hidden = value !== 'matching';
    current?.editor?.refreshSources();
  }

  function read({ allowMissing = false } = {}) {
    if (!current?.value) {
      if (allowMissing) return undefined;
      throw Error(placeholder);
    }
    const { value, target, editor } = current;
    if (value === 'trigger') return lookup || deleting ? { type:'trigger' } : null;
    if (value === 'all') return { type:'all' };
    if (value === 'matching') {
      const conditions = editor.read();
      if (!conditions.length) throw Error('请至少设置一条筛选条件');
      return { type:'matching', conditions };
    }
    const { number, error } = sources.resolveScope(value.slice(stepPrefix.length), target);
    if (error) throw Error(error);
    return { type:'step', sourceStep:number };
  }

  const apply = () => {
    if (!current || current.value === select.value) return;
    current.value = select.value;
    sources.outputsChanged();
  };
  select.addEventListener('input', apply);
  select.addEventListener('change', apply);

  return { show, refresh, read, outputTable() {
    const { value, target } = current ?? {};
    if (value === 'trigger') return target;
    if (value?.startsWith(stepPrefix) && sources.resolveScope(value.slice(stepPrefix.length), target).kind === 'record') return target;
    return undefined;
  } };
}
