import { canUseSmartAirScriptField, normalizeSmartAirScriptAction } from './core/smart-document-button.js';
import { esc, fieldOption } from './smart-document-render.js';

export function smartAirScriptInputs() {
  return `<label class="sd-setting-label">已登记脚本<select name="buttonAirScript"><option value="">选择脚本</option></select></label>
    <p class="sd-note" data-button-air-script-status role="status"></p>
    <fieldset class="sd-button-direct-options" data-button-air-script-arguments hidden>
      <legend>脚本入参</legend><div data-button-air-script-bindings></div>
    </fieldset>`;
}

const resultPrefix = 'result:';
const resultChoice = stepId => resultPrefix + (stepId ?? '');

export function readSmartAirScriptInputs(root, action, flow) {
  const script = root.querySelector('[name=buttonAirScript]');
  const ready = script.dataset.optionsReady === 'true';
  const scriptId = ready ? script.value : action?.scriptId;
  const inputs = [...root.querySelectorAll('select[data-air-script-argument]')];
  const resolveResultStep = stepId => {
    const source = flow?.priorSteps().find(step => step.id === stepId);
    if (!source) throw Error('请选择较早步骤的脚本返回值');
    return source.number;
  };
  const bindings = ready ? inputs.filter(input => input.value).map(input => {
    const name = input.dataset.airScriptArgument;
    if (!input.value.startsWith(resultPrefix)) return { name, fieldId:input.value };
    const sourceStep = resolveResultStep(input.value.slice(resultPrefix.length));
    if (input.selectedOptions[0]?.hasAttribute('data-air-script-result-unavailable')) throw Error('脚本返回值的使用权限已变更');
    return { name, sourceStep };
  }) : (action?.arguments ?? []).map(binding => binding.sourceStep === undefined ? binding : {
    name:binding.name, sourceStep:resolveResultStep(flow?.initialStepId(binding.sourceStep)),
  });
  return normalizeSmartAirScriptAction({ type:'runAirScript', scriptId, ...(bindings.length ? { arguments:bindings } : {}) }, flow?.stepNumber());
}

export function bindSmartAirScriptInputs(root, { service, table, getDocument, action, flow }) {
  const win = root.ownerDocument.defaultView;
  const input = root.querySelector('[name=buttonAirScript]');
  const status = root.querySelector('[data-button-air-script-status]');
  const argumentsPane = root.querySelector('[data-button-air-script-arguments]');
  const bindingsList = root.querySelector('[data-button-air-script-bindings]');
  const scriptsById = new Map();
  const selectedBindings = new Map();
  let request;
  const scriptId = () => input.dataset.optionsReady === 'true' ? input.value : action?.scriptId;

  function renderBindings() {
    const script = scriptsById.get(input.value);
    const selections = selectedBindings.get(input.value);
    const names = new Set([...(script?.fieldArgs ?? []), ...(flow ? script?.resultArgs ?? [] : []), ...(selections?.keys() ?? [])]);
    const currentTable = getDocument?.()?.tables.find(candidate => candidate.id === table?.id) ?? table;
    const fields = currentTable?.fields.filter(canUseSmartAirScriptField) ?? [];
    const results = (flow?.priorSteps() ?? []).flatMap(step => {
      const source = scriptsById.get(step.scriptId);
      return source?.shareResult ? [{ id:resultChoice(step.id), title:`第${step.number}步 · ${source.label}` }] : [];
    });
    argumentsPane.hidden = names.size === 0;
    bindingsList.innerHTML = [...names].map(name => {
      const selected = selections?.get(name);
      const registeredField = script?.fieldArgs?.includes(name);
      const registeredResult = script?.resultArgs?.includes(name);
      const registered = registeredField || registeredResult;
      const choices = fields.filter(field => registeredField || field.id === selected);
      const resultOptions = registeredResult ? results : [];
      const missingResult = selected?.startsWith(resultPrefix) && !resultOptions.some(option => option.id === selected);
      return `<label class="sd-setting-label"><span>${esc(name)}${registered ? '' : '（已取消登记）'}</span>
        <select name="buttonAirScriptArgument_${esc(name)}" data-air-script-argument="${esc(name)}"><option value="">不传递</option>
          ${choices.map(field => fieldOption(field, selected)).join('')}
          ${resultOptions.length ? `<optgroup label="脚本返回值">${resultOptions.map(option => fieldOption(option, selected)).join('')}</optgroup>` : ''}
          ${missingResult ? `<option value="${esc(selected)}" data-air-script-result-unavailable selected>原脚本返回值不可用</option>` : ''}
        </select></label>`;
    }).join('');
  }
  input.addEventListener('change', () => { renderBindings(); flow?.refresh(); });
  bindingsList.addEventListener('change', event => {
    const name = event.target.dataset.airScriptArgument;
    if (!name) return;
    if (!selectedBindings.has(input.value)) selectedBindings.set(input.value, new Map());
    const selections = selectedBindings.get(input.value);
    if (event.target.value) selections.set(name, event.target.value);
    else selections.delete(name);
  });

  function dispose() {
    request?.abort();
    request = undefined;
  }

  function load(saved = action) {
    dispose();
    const selected = saved?.scriptId;
    if (selected) selectedBindings.set(selected, new Map(saved.arguments?.map(({ name, fieldId, sourceStep }) =>
      [name, sourceStep === undefined ? fieldId : resultChoice(flow?.initialStepId(sourceStep))])));
    if (!service) { status.textContent = '当前工程未启用 AirScript'; return; }
    const controller = new win.AbortController();
    request = controller;
    status.textContent = '正在读取登记的脚本…';
    delete input.dataset.optionsReady;
    input.length = 1;
    renderBindings();
    service.load({ signal:controller.signal }).then(({ scripts }) => {
      if (controller.signal.aborted || !root.isConnected) return;
      input.dataset.optionsReady = 'true';
      scriptsById.clear();
      for (const entry of scripts) {
        scriptsById.set(entry.id, entry);
        input.add(new win.Option(entry.label, entry.id));
      }
      if (selected && !scriptsById.has(selected)) input.add(new win.Option(`${selected}（已取消登记）`, selected));
      if (selected) input.value = selected;
      renderBindings();
      status.textContent = scripts.length ? '' : '当前工程没有登记的脚本';
    }).catch(() => {
      if (!controller.signal.aborted && root.isConnected) status.textContent = '无法读取登记的脚本';
    });
  }

  return { load, dispose, scriptId, refresh:renderBindings, focus:() => input.focus({ preventScroll:true }) };
}
