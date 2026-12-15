import { applySmartDocumentOperations, isAutomaticRecordLink, SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { createSmartFormulaClock, parseSmartFormula, evaluateSmartFormula, smartFormulaSheetMetadata } from './core/smart-document-formula.js';
import { createSmartWorkdayCounter } from './core/smart-document-workdays.js';
import { isSmartHyperlink, smartHyperlinkAddress } from './core/smart-document-hyperlink.js';
import { smartCascadeText } from './core/smart-document-cascade.js';
import { projectSmartTable, formatSmartValue, formatSmartPerson, isSmartPersonMetadataField } from './core/smart-document-query.js';
import { smartFieldSourceDeleted, smartReadOnlyTypes, parseSmartInput } from './smart-document-editor-state.js';
import { button, esc, fieldOption } from './smart-document-render.js';

const canWriteField = field => !smartReadOnlyTypes.has(field.type) && !isAutomaticRecordLink(field) && !smartFieldSourceDeleted(field)
  && !(field.type === 'barcode' && field.barcodeScanOnly);

export function planFieldBatch(context, targetId, source, search) {
  const now = Date.now();
  const readToday = createSmartFormulaClock(now);
  const { workdayCalendar } = context.document;
  const countCalendarWorkdays = workdayCalendar && createSmartWorkdayCounter(workdayCalendar);
  const p = projectSmartTable(context.document, { tableId: context.table.id, viewId: context.view.id,
    options: context.options, search, now, viewerContactId:context.viewerContactId });
  const field = p.fields.find(item => item.id === targetId);
  if (!field || !canWriteField(field)) throw Error('请选择可写入的可见字段');
  const formula = parseSmartFormula(source);
  if (formula.columns.length) throw Error('批处理表达式仅支持当前记录的字段引用');
  const fieldsById = new Map(p.table.fields.map(item => [item.id, item]));
  const { titles: tableTitles, tablesById: tableMetadata } = smartFormulaSheetMetadata(context.document);
  const readTableMetadata = () => tableMetadata.get(p.table.id);
  const readFormulaText = (_tableId, fieldId) => {
    const sourceField = fieldsById.get(fieldId);
    return sourceField?.type === 'formula' ? sourceField.formula : undefined;
  };
  for (const id of formula.references) {
    if (!p.table.fields.some(item => item.id === id)) throw Error('找不到脚本引用的字段 ' + id);
  }
  const operations = [], changes = [];
  for (const [index, record] of p.records.entries()) {
    let value;
    try {
      const raw = evaluateSmartFormula(formula, id => {
        const issue = record.issues.find(item => item.fieldId === id && item.code === 'formula');
        if (issue) throw Error(issue.message);
        const value = record.values[id];
        const sourceField = fieldsById.get(id);
        if (isSmartPersonMetadataField(sourceField)) return formatSmartPerson(value) || null;
        if (sourceField.type === 'address') return formatSmartValue(sourceField, value) || null;
        if (sourceField.type === 'cascade') return smartCascadeText(sourceField.cascadeSettings, value, true) || null;
        return isSmartHyperlink(value) ? smartHyperlinkAddress(value) : value ?? null;
      }, undefined, undefined, undefined, readToday, undefined, id => fieldsById.get(id)?.type === 'date', readFormulaText, readTableMetadata, countCalendarWorkdays, tableTitles);
      value = parseSmartInput(field, raw);
    } catch (error) { throw Error('第 ' + (index + 1) + ' 条记录：' + error.message); }
    const before = record.values[targetId] ?? null;
    if (JSON.stringify(before) === JSON.stringify(value)
      || field.type === 'url' && isSmartHyperlink(before) && before.address === value) continue;
    changes.push({ id: record.id, index: index + 1, before, value });
    operations.push({ type: 'record:update', tableId: p.table.id, recordId: record.id, values: { [targetId]: value } });
    if (operations.length > SMART_DOCUMENT_LIMITS.operations) throw Error('单次最多修改 ' + SMART_DOCUMENT_LIMITS.operations + ' 条记录，请先筛选视图');
  }
  if (operations.length) applySmartDocumentOperations(context.document, operations);
  return { changes, operations, field, count: p.records.length };
}

export function openFieldBatch(context, search, openPanel, apply, canEdit) {
  const c = context(), visible = projectSmartTable(c.document, { tableId:c.table.id, viewId:c.view.id, options:c.options }).fields;
  const targets = visible.filter(canWriteField);
  if (!targets.length) throw Error('当前视图没有可写入的字段');
  const definition = {
    title:'批处理脚本', submit:'应用更改',
    body:`<label>写入字段<select name="batchTarget">${targets.map(f => fieldOption(f)).join('')}</select></label>
      <label>逐条计算的表达式<textarea name="batchSource" rows="3" maxlength="2048" autofocus placeholder='例如 CONCAT("已核对：", {字段ID})'></textarea></label>
      <div class="sd-batch-reference"><select aria-label="可引用字段">${c.table.fields.map(f => fieldOption(f)).join('')}</select>${button('insert-reference','插入字段引用')}</div>
      <p class="sd-note">按当前筛选和查找结果计算。支持字段引用、数值运算、IF 和 CONCAT 等表格函数。</p>
      ${button('preview-batch','预览结果')}<div data-batch-result aria-live="polite"></div>`
  };
  let previewKey;
  const key = (plan, form) => JSON.stringify([c.table.id, c.view.id, form.elements.batchSource.value, plan.field.id, plan.changes]);
  const plan = form => {
    const live = context();
    if (!canEdit() || live.table.id !== c.table.id || live.view.id !== c.view.id) throw Error('视图或编辑权限已改变，请重新打开脚本');
    return planFieldBatch(live, form.elements.batchTarget.value, form.elements.batchSource.value, search);
  };
  const form = openPanel(definition, form => {
    const result = plan(form);
    if (!result.changes.length || key(result, form) !== previewKey) throw Error('内容已改变，请重新预览结果');
    apply(result.operations);
  }, 'batch');
  const submit = form.querySelector('[type=submit]'), output = form.querySelector('[data-batch-result]');
  function reset() {
    previewKey = null;
    submit.disabled = true;
    output.replaceChildren();
    form.querySelector('[data-panel-error]').textContent = '';
  }
  reset();
  form.addEventListener('input', reset);
  form.querySelector('[data-action=insert-reference]').addEventListener('click', () => {
    const source = form.elements.batchSource;
    source.setRangeText('{' + form.querySelector('[aria-label=可引用字段]').value + '}', source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input', { bubbles:true }));
    source.focus();
  });
  form.querySelector('[data-action=preview-batch]').addEventListener('click', () => {
    reset();
    try {
      const result = plan(form);
      previewKey = key(result, form);
      const formatted = value => esc(formatSmartValue(result.field, value) || '（空）');
      output.innerHTML = `<p>已检查 ${result.count} 条，将修改 ${result.changes.length} 条。</p>` +
        (result.changes.length ? `<table><caption>前 ${Math.min(10, result.changes.length)} 条更改</caption><thead><tr><th>行</th><th>原值</th><th>新值</th></tr></thead><tbody>${result.changes.slice(0,10).map(item => `<tr><th>${item.index}</th><td>${formatted(item.before)}</td><td>${formatted(item.value)}</td></tr>`).join('')}</tbody></table>` : '');
      submit.disabled = !result.changes.length;
    } catch (error) { form.querySelector('[data-panel-error]').textContent = error.message; }
  });
}
