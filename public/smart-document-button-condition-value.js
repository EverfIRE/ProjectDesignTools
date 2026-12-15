import { esc } from './smart-document-render.js';
import { icon } from './icons.js';

export function bindSmartButtonConditionValue(host, { field, operator, binding, sources }) {
  const owner = host.ownerDocument;
  const wrapper = owner.createElement('div'), fixed = owner.createElement('fieldset');
  wrapper.className = 'sd-button-assignment-value sd-button-condition-value';
  fixed.dataset.buttonLiteral = '';
  fixed.className = 'sd-button-condition-literal';
  fixed.append(...host.childNodes);
  wrapper.append(fixed);
  wrapper.insertAdjacentHTML('beforeend', `<span class="sd-button-assignment-token" data-button-condition-source-token hidden>
    <span data-button-assignment-label></span><button type="button" data-button-remove-source aria-label="移除条件来源">×</button></span>
    <button type="button" class="sd-button-scope-source" data-button-scope-source aria-label="选择条件值来源" aria-haspopup="dialog" aria-expanded="false">${icon('circlePlus', 16)}</button>`);
  host.append(wrapper);
  const token = wrapper.querySelector('[data-button-condition-source-token]');
  const label = token.querySelector('[data-button-assignment-label]');
  const choose = wrapper.querySelector('[data-button-scope-source]');

  function refresh() {
    token.hidden = !binding;
    fixed.hidden = fixed.disabled = Boolean(binding);
    choose.disabled = !sources.hasSource(field, operator);
    const source = binding ? sources.resolve(binding, field, operator) : null;
    token.toggleAttribute('data-invalid-source', Boolean(source?.error));
    token.title = source?.error ?? binding?.title ?? '';
    if (source?.number) token.dataset.sourceStep = String(source.number); else delete token.dataset.sourceStep;
    if (binding?.sourceFieldId) token.dataset.sourceField = binding.sourceFieldId; else delete token.dataset.sourceField;
    if (!source) { label.replaceChildren(); return; }
    const step = source.number ? `第${source.number}步` : '已删除步骤';
    label.innerHTML = `${step} <span aria-hidden="true">|</span> <span class="sd-button-source-icon" data-field-icon="${esc(binding.icon)}" aria-hidden="true"></span>${esc(binding.title)}`;
  }

  choose.addEventListener('click', () => sources.open(choose, field, selected => {
    binding = selected;
    const details = fixed.querySelector('details[open]');
    if (details) details.open = false;
    refresh();
  }, operator));
  token.querySelector('[data-button-remove-source]').addEventListener('click', () => {
    binding = null;
    refresh();
    (fixed.querySelector('summary, [data-automation-condition-value]:not([type=hidden])') || choose).focus({ preventScroll:true });
  });
  refresh();

  return { control:choose, binding:() => binding, refresh, dismiss:sources.dismiss,
    read() {
      if (!binding) return null;
      const { error, number } = sources.resolve(binding, field, operator);
      if (error) throw Error(error);
      return { sourceFieldId:binding.sourceFieldId, ...(number > 1 ? { sourceStep:number } : {}) };
    } };
}
