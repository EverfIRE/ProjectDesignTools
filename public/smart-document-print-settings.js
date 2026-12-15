import { SMART_DOCUMENT_LIMITS, SMART_PRINT_PAPER_SIZES, SMART_PRINT_TEMPLATE_LIMITS, smartPrintDetailTargetTable, smartPrintTemplateHasContent } from './core/smart-document.js';
import { SMART_PRINT_TEXT_FORMAT, smartPrintTextReferences } from './core/smart-document-rich-text.js';
import { makeId } from './core/graph.js';
import { copySmartRelationSources } from './core/smart-document-relation-sources.js';
import { copySmartPersonInfo } from './core/smart-document-person-info-runtime.js';
import { button, esc } from './smart-document-render.js';
import { bindSmartFieldOrder } from './smart-document-field-order.js';
import { orderedSmartFields } from './smart-document-field-groups.js';
import { bindPrintLayout, printLayoutMarkup } from './smart-document-print-layout.js';
import { bindSmartPrintFullWindow, bindSmartPrintPageNavigation, openSmartPrintRecordPicker,
  renderSmartPrintPage, scaleSmartPrintFrame, smartPrintPageNavigationMarkup } from './smart-document-print-preview.js';
import { openSmartRichTextEditor } from './smart-document-rich-text-editor.js';

const orientations = { portrait:'纵向', landscape:'横向' };
const regularPrintMargin = 15;
const marginEdges = [ ['top','Top','上'], ['right','Right','右'], ['bottom','Bottom','下'], ['left','Left','左'] ];
const gridMarginPresets = { regular:['常规边距', regularPrintMargin, regularPrintMargin] };
const textMarginPresets = {
  normal:['普通', 25.4, 31.75],
  moderate:['适中', 25.4, 19.05],
  narrow:['窄', 12.7, 12.7],
  extraNarrow:['极窄', 4.9, 4.9],
  wide:['宽', 25.4, 50.8],
  wider:['较宽', 25.4, 25.4],
};
const layoutNames = { grid:'表格模板', text:'文字模板', list:'字段清单' };
const storedMode = template => template?.textLayout ? 'text' : template?.layout ? 'grid' : 'list';

function marginPresets(mode) {
  return mode === 'text' ? textMarginPresets : gridMarginPresets;
}

function marginPresetOptions(mode, values) {
  const options = Object.entries(marginPresets(mode));
  const selected = options.find(([, [, vertical, horizontal]]) =>
    values[0] === vertical && values[1] === horizontal && values[2] === vertical && values[3] === horizontal)?.[0] ?? 'custom';
  return [...options, ['custom', ['自定义边距']]].map(([value, [label]]) =>
    `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`).join('');
}

export function printTemplateManager(table, editable) {
  const templates = table.printTemplates ?? [];
  const tableAttr = `data-table-id="${esc(table.id)}"`;
  const rows = templates.map(template => {
    const attrs = `${tableAttr} data-print-template-id="${esc(template.id)}"`;
    const print = button('print-template', '打印', `${attrs} aria-label="打印 ${esc(template.title)}"${smartPrintTemplateHasContent(template) ? '' : ' disabled title="请先设置打印内容"'}`);
    const editing = editable
      ? button('print-template-edit', '编辑', `${attrs} aria-label="编辑 ${esc(template.title)}" data-write`)
        + button('print-template-remove', '删除', `${attrs} class="sd-danger" aria-label="删除 ${esc(template.title)}" data-write`)
      : '';
    const kind = storedMode(template);
    const summary = kind === 'list' ? `${template.fields.length} 个字段` : layoutNames[kind];
    return `<li><div class="sd-print-template-name"><strong>${esc(template.title)}</strong><small>${orientations[template.orientation]} · ${summary}</small></div>
      <div class="sd-print-template-actions">${print}${editing}</div></li>`;
  }).join('');
  const create = templates.length >= SMART_PRINT_TEMPLATE_LIMITS.templates ? `<p class="sd-note">此表已达到 ${SMART_PRINT_TEMPLATE_LIMITS.templates} 个打印模板的上限。</p>`
    : `<div class="sd-print-template-actions">${button('print-template-add', '创建打印模板', `${tableAttr} class="sd-primary" data-write`)}
      ${button('print-template-add-text', '创建文字模板', `${tableAttr} data-write`)}</div>`;
  return { title:'自定义打印', body:`<div class="sd-print-template-manager"><p class="sd-note">${esc(table.title)}</p>
    ${rows ? `<ul class="sd-print-template-list">${rows}</ul>` : '<p class="sd-empty">当前数据表暂无打印模板。</p>'}
    ${editable ? create : ''}</div>` };
}

function defaultPrintFields(fields) {
  return fields.filter(field => !['button','automation'].includes(field.type)).map(field => ({ fieldId:field.id }));
}

function layoutFieldList(layout) {
  const bound = layout.cells.filter(cell => cell.fieldId).sort((a,b) => a.row-b.row || a.column-b.column);
  return [...new Set(bound.map(cell => cell.fieldId))].map(fieldId => ({ fieldId }));
}

function printFieldsMarkup(ordered, selected, searchLabel) {
  const selectedById = new Map(selected.map(field => [field.fieldId, field]));
  const byId = new Map(ordered.map(field => [field.id, field]));
  const fields = [...selected.map(field => byId.get(field.fieldId)).filter(Boolean), ...ordered.filter(field => !selectedById.has(field.id))];
  const rows = fields.map((field, index) => {
    const printField = selectedById.get(field.id), name = esc(field.title);
    return `<div class="sd-managed-field sd-print-template-field" data-managed-field="${esc(field.id)}" data-print-field="${esc(field.id)}">
      <button type="button" data-field-drag aria-label="移动${name}（使用上下方向键）"${fields.length < 2 ? ' disabled' : ''}>⠿</button>
      <label><input type="checkbox" name="templateField" value="${esc(field.id)}" data-print-field-selected${printField ? ' checked' : ''}><span data-field-name>${name}</span></label>
      <input type="text" name="templateFieldLabel" data-print-field-label maxlength="${SMART_DOCUMENT_LIMITS.title}" placeholder="使用字段名" aria-label="${name}的打印标签" value="${esc(printField?.label)}"${printField ? '' : ' disabled'}>
      ${button('field-up','↑',`data-print-field-up aria-label="上移${name}"${index === 0 ? ' disabled' : ''}`)}
      ${button('field-down','↓',`data-print-field-down aria-label="下移${name}"${index === fields.length - 1 ? ' disabled' : ''}`)}
    </div>`;
  }).join('');
  return `<input type="search" data-field-search placeholder="查找字段" aria-label="${searchLabel}" autocomplete="off">
    <div class="sd-field-list">${rows}</div><span data-field-order-status class="sd-note" role="status"></span>`;
}

export function printTemplateEditor(table, template, viewOptions, initialMode = 'grid') {
  const ordered = orderedSmartFields(table, viewOptions);
  const hidden = new Set(viewOptions.hiddenFieldIds ?? []);
  const selected = template?.layout ? layoutFieldList(template.layout)
    : template?.textLayout ? smartPrintTextReferences(template.textLayout).fieldIds.map(fieldId => ({ fieldId }))
      : template?.fields ?? defaultPrintFields(ordered.filter(field => !hidden.has(field.id)));
  const mode = template ? storedMode(template) : initialMode;
  const formats = Object.entries(layoutNames).map(([kind, label]) =>
    `<option value="${kind}"${mode === kind ? ' selected' : ''}>${label}</option>`).join('');
  const paperSizes = SMART_PRINT_PAPER_SIZES.map(size =>
    `<option value="${size}"${size === (template?.paperSize ?? 'A4') ? ' selected' : ''}>${size}</option>`).join('');
  const [, vertical, horizontal] = Object.values(marginPresets(mode))[0];
  const values = marginEdges.map(([edge], index) => template?.margins[edge] ?? (index % 2 ? horizontal : vertical));
  const margins = marginEdges.map(([, suffix, label], index) => `<label>${label}边距<input type="number" name="templateMargin${suffix}"
    min="0" max="${SMART_PRINT_TEMPLATE_LIMITS.margin}" step="any" required value="${esc(values[index])}"></label>`).join('');
  return { title:template ? '编辑打印模板' : '创建打印模板', submit:'完成', exportDraft:false, body:`<div class="sd-print-template-settings">
    <div class="sd-print-template-actions" role="group" aria-label="打印模板视图">
      <button type="button" data-print-template-edit-view aria-pressed="true">编辑</button>
      <button type="button" data-print-template-preview aria-pressed="false">预览</button>
    </div>
    <div class="sd-print-template-edit-body" data-print-template-edit-body>
    <div class="sd-print-template-properties"><label>模板名称<input name="templateTitle" maxlength="${SMART_DOCUMENT_LIMITS.title}" value="${esc(template?.title)}" required autofocus></label>
      <label>打印标题<input name="templateHeading" maxlength="${SMART_DOCUMENT_LIMITS.title}" value="${esc(template?.heading)}"></label>
      <label>模板布局<select name="templateLayoutMode">${formats}</select></label>
    </div>
    <div class="sd-print-page-settings">
      <div data-print-edit-paper><fieldset class="sd-print-template-paper" data-print-template-paper><legend>页面设置</legend>
        <div class="sd-print-paper-options">
          <label data-print-paper-fixed${mode === 'text' ? ' hidden' : ''}>纸张大小<output data-print-paper-size>A4</output></label>
          <label data-print-paper-select${mode === 'text' ? '' : ' hidden'}>纸张大小
            <select name="templatePaperSize" data-write>${paperSizes}</select>
          </label>
          <div class="sd-print-orientation">
            <span>页面方向</span>
            <div class="sd-print-orientation-options" role="radiogroup" aria-label="页面方向">
              ${Object.entries(orientations).map(([key, label]) =>
                `<label><input type="radio" name="templateOrientation" value="${key}" data-write${key === (template?.orientation ?? 'portrait') ? ' checked' : ''}><span>${label}</span></label>`).join('')}
            </div>
          </div>
        </div>
        <label>页边距<select name="templateMarginPreset" data-write>
          ${marginPresetOptions(mode, values)}
        </select></label>
        <div class="sd-print-paper-margins" data-print-custom-margins role="group" aria-label="自定义页边距（毫米）" hidden>
          <span aria-hidden="true">毫米</span>${margins}
        </div>
        <label class="sd-check"><input type="checkbox" name="templateHorizontalCenter"${template?.horizontalCenter ? ' checked' : ''}>水平居中</label>
      </fieldset></div>
      <fieldset class="sd-print-template-pagination"><legend>打印多条记录</legend>
        <label>记录分页<select name="templateRecordPagination">
          <option value="newPage">在新页面开始下一条记录</option>
          <option value="continuous"${template?.recordPagination === 'continuous' ? ' selected' : ''}>在相同页开始下一条记录</option>
        </select></label>
      </fieldset>
    </div>
    ${template ? '<p class="sd-note sd-print-template-format-warning" data-print-template-format-warning hidden></p>' : ''}
    <div data-print-layout-content${mode === 'grid' ? '' : ' hidden'}>${printLayoutMarkup(ordered, template?.layout?.autoRowHeight)}</div>
    <fieldset class="sd-print-text-content" data-print-text-content${mode === 'text' ? '' : ' hidden'}><legend>正文</legend>
      <div class="sd-print-template-actions"><button type="button" data-print-text-edit data-write>编辑正文</button></div>
      <p data-print-text-status role="status" class="sd-note"></p>
    </fieldset>
    <fieldset class="sd-print-template-fields" data-print-main-fields${mode === 'list' ? '' : ' hidden'}><legend>打印字段</legend>
      ${printFieldsMarkup(ordered, selected, '查找打印字段')}
    </fieldset>
    <fieldset class="sd-print-template-detail"><legend>主表下方的关联明细</legend>
      <label>明细来源<select name="templateDetailSource"></select></label>
      <div data-print-detail-editor hidden></div>
    </fieldset>
    </div>
    <div class="sd-print-draft-preview" data-print-draft-preview hidden>
      <div class="sd-print-preview-stage">
        <iframe class="sd-print-preview" data-print-draft-frame title="打印模板草稿预览" sandbox="allow-same-origin" hidden></iframe>
        <div class="sd-print-template-actions" data-print-draft-actions hidden>
          ${smartPrintPageNavigationMarkup}
          <button type="button" data-print-draft-fit aria-pressed="true">适应屏幕</button>
          <button type="button" data-print-draft-run data-write>去打印</button>
        </div>
        <p class="sd-note" data-print-draft-status role="status"></p>
      </div>
      <div data-print-preview-paper></div>
    </div>
    </div>` };
}

export function bindPrintTemplateEditor(form, {
  canEdit, onMove, getDocument, getSavedDocument, tableId, template, fields, clipboard, uploadImage, readActorName,
}) {
  const { detail:storedDetail, layout:storedLayout, textLayout:storedText } = template ?? {};
  const savedAtOpen = getSavedDocument();
  const readScope = document => {
    const tables = document?.tables ?? [];
    return { tables, table:tables.find(table => table.id === tableId) };
  };
  const readTarget = (linkId, document) => {
    const { table, tables } = readScope(document);
    return table && smartPrintDetailTargetTable(table, linkId, tables);
  };
  const openedDocument = getDocument();
  const gridTargets = new Map(fields.map(field => [field.id, readTarget(field.id, openedDocument)])
    .filter(([, target]) => target));
  const types = table => new Map(table?.fields.map(field => [field.id, field.type]));
  function checkDetailTarget(linkId, displayedTarget, bindings, current = getDocument(), saved = getSavedDocument()) {
    const target = readTarget(linkId, current);
    const originalSavedTarget = readTarget(linkId, savedAtOpen);
    const savedTarget = readTarget(linkId, saved);
    if (!target || target.id !== displayedTarget?.id || savedTarget?.id !== originalSavedTarget?.id) {
      throw Error('关联明细来源已改变，请重新打开打印模板');
    }
    const fields = types(target), shown = types(displayedTarget);
    const currentSaved = types(savedTarget), originalSaved = types(originalSavedTarget);
    if (bindings.some(fieldId => !fields.has(fieldId) || fields.get(fieldId) !== shown.get(fieldId)
      || currentSaved.get(fieldId) !== originalSaved.get(fieldId))) {
      throw Error('关联明细字段已改变，请重新打开打印模板');
    }
  }
  const mainPicker = form.querySelector('[data-print-main-fields]');
  const mainOrder = bindSmartFieldOrder(mainPicker, { canMove:canEdit, onMove });
  const mode = form.elements.templateLayoutMode;
  const layoutHost = form.querySelector('[data-print-layout-content]');
  const layout = bindPrintLayout(layoutHost, { fields, saved:storedLayout, tableId, clipboard, detailTargets:gridTargets,
    getSelectedFields:() => readPrintFields(mainPicker), canEdit, onEdit:onMove });
  const textHost = form.querySelector('[data-print-text-content]');
  const fixedPaper = form.querySelector('[data-print-paper-fixed]');
  const selectablePaper = form.querySelector('[data-print-paper-select]');
  const marginPreset = form.elements.templateMarginPreset;
  const marginGroup = form.querySelector('[data-print-custom-margins]');
  const marginInputs = [...marginGroup.querySelectorAll('input')];
  let customMarginDraft;
  const textStatus = form.querySelector('[data-print-text-status]');
  const formatWarning = form.querySelector('[data-print-template-format-warning]');
  const previewId = makeId('preview');
  let textLayout = storedText ?? { format:SMART_PRINT_TEXT_FORMAT, nodes:[] };
  let bodyEditor;
  const viewedKind = template && storedMode(template);

  function updateTextStatus() {
    textStatus.textContent = textLayout.nodes.length ? '' : '尚未设置正文';
  }

  function showLayout() {
    layoutHost.hidden = mode.value !== 'grid';
    textHost.hidden = mode.value !== 'text';
    mainPicker.hidden = mode.value !== 'list';
    fixedPaper.hidden = mode.value === 'text';
    selectablePaper.hidden = mode.value !== 'text';
    marginPreset.innerHTML = marginPresetOptions(mode.value, marginInputs.map(input => input.valueAsNumber));
    marginGroup.hidden = marginPreset.value !== 'custom';
    if (formatWarning) {
      formatWarning.hidden = mode.value === viewedKind;
      formatWarning.textContent = '保存后，' + layoutNames[mode.value] + '会替换原来的' + layoutNames[viewedKind] + '。';
    }
    if (!layoutHost.hidden) layout.show();
    updateTextStatus();
  }
  showLayout();
  mode.addEventListener('change', () => {
    if (!canEdit()) return;
    showLayout();
    onMove();
  });
  const source = form.elements.templateDetailSource;
  const detailHost = form.querySelector('[data-print-detail-editor]');
  let detailOrder, detailSourceId, detailTarget;
  const drafts = new Map();
  function refreshSources(chosen = source.value) {
    const { table, tables } = readScope(getDocument());
    const options = [];
    for (const field of table?.fields ?? []) {
      const target = smartPrintDetailTargetTable(table, field.id, tables);
      if (target) options.push({ id:field.id, label:`${field.title} · ${target.title}` });
    }
    if (chosen && !options.some(option => option.id === chosen)) options.push({ id:chosen, label:'所选来源已失效' });
    source.innerHTML = '<option value="">不打印关联明细</option>' + options.map(({ id, label }) =>
      `<option value="${esc(id)}">${esc(label)}</option>`).join('');
    source.value = chosen;
  }
  const readDraft = () => ({ title:form.elements.templateDetailTitle.value.trim(),
    fields:readPrintFields(detailHost.querySelector('[data-print-detail-fields]')) });
  function showDetail(saved) {
    if (detailOrder) {
      drafts.set(detailSourceId, { ...readDraft(), targetId:detailTarget.id });
      detailOrder.destroy();
      detailOrder = undefined;
    }
    detailSourceId = source.value;
    detailTarget = readTarget(detailSourceId, getDocument());
    detailHost.hidden = !detailTarget;
    detailHost.replaceChildren();
    if (!detailTarget) return;
    const before = drafts.get(detailSourceId);
    const draft = saved ?? (before?.targetId === detailTarget.id ? before : undefined);
    const selected = draft?.fields ?? defaultPrintFields(detailTarget.fields);
    detailHost.innerHTML = `<label>明细标题<input name="templateDetailTitle" maxlength="${SMART_DOCUMENT_LIMITS.title}" value="${esc(draft?.title)}"></label>
      <div class="sd-print-template-fields" data-print-detail-fields>${printFieldsMarkup(detailTarget.fields, selected, '查找明细字段')}</div>`;
    detailOrder = bindSmartFieldOrder(detailHost.querySelector('[data-print-detail-fields]'), { canMove:canEdit, onMove });
  }
  refreshSources(storedDetail?.linkFieldId ?? '');
  showDetail(storedDetail);
  source.addEventListener('focus', () => refreshSources());
  source.addEventListener('change', () => {
    if (!canEdit() || source.value === detailSourceId) return;
    showDetail();
    onMove();
  });
  form.addEventListener('change', event => {
    if (!event.target.matches('[data-print-field-selected]') || !canEdit()) return;
    event.target.closest('[data-print-field]').querySelector('[data-print-field-label]').disabled = !event.target.checked;
  });
  function readTextLayout() {
    if (mode.value !== 'text') return undefined;
    if (bodyEditor?.open) throw Error('请先完成或取消正文编辑');
    const { fieldIds, details } = smartPrintTextReferences(textLayout);
    const current = getDocument(), saved = getSavedDocument();
    const currentTypes = types(readScope(current).table), displayedTypes = types(readScope(openedDocument).table);
    const savedTypes = types(readScope(saved).table), originalTypes = types(readScope(savedAtOpen).table);
    if (fieldIds.some(id => !currentTypes.has(id) || currentTypes.get(id) !== displayedTypes.get(id) || savedTypes.get(id) !== originalTypes.get(id))) {
      throw Error('正文引用的字段已改变，请重新打开打印模板');
    }
    for (const { linkFieldId, fieldIds } of details) {
      checkDetailTarget(linkFieldId, gridTargets.get(linkFieldId), fieldIds, current, saved);
    }
    return textLayout;
  }
  function readDetail() {
    const linkFieldId = source.value;
    if (!linkFieldId) return undefined;
    if (linkFieldId !== detailSourceId || !detailTarget) {
      throw Error('关联明细来源已改变，请重新选择');
    }
    const { title, fields } = readDraft();
    checkDetailTarget(linkFieldId, detailTarget, fields.map(field => field.fieldId));
    return { linkFieldId, ...(title ? { title } : {}), fields };
  }
  function readLayout() {
    if (mode.value !== 'grid') return undefined;
    const draft = layout.read();
    const { checked } = form.elements.templateAutoRowHeight;
    if (!checked || storedLayout?.autoRowHeight !== undefined) draft.autoRowHeight = checked;
    const current = getDocument(), saved = getSavedDocument();
    for (const { row, linkFieldId } of draft.detailRows ?? []) {
      const bindings = draft.cells.filter(cell => cell.row === row && cell.detail?.fieldId).map(cell => cell.detail.fieldId);
      checkDetailTarget(linkFieldId, gridTargets.get(linkFieldId), bindings, current, saved);
    }
    return draft;
  }

  const textTrigger = form.querySelector('[data-print-text-edit]');
  textTrigger.addEventListener('click', () => {
    if (!canEdit() || bodyEditor?.open) return;
    try {
      const variable = field => ({ id:field.id, label:field.title });
      const usable = field => !['button','automation'].includes(field.type);
      const variables = fields.filter(usable).map(field => {
        const target = gridTargets.get(field.id);
        return { ...variable(field), ...(target ? { detailFields:target.fields.filter(usable).map(variable) } : {}) };
      });
      const title = form.elements.templateTitle.value.trim();
      bodyEditor = openSmartRichTextEditor(form.closest('.sd-editor'), {
        value:textLayout, editable:true, title:title || '编辑打印正文', trigger:textTrigger,
        canEdit, uploadImage, printTemplate:{ fields:variables },
        onDraft() { form.toggleAttribute('data-print-text-dirty', true); },
        onApply(next) {
          if (!canEdit()) throw Error('当前没有编辑打印模板的权限');
          textLayout = next;
          updateTextStatus();
          onMove();
        },
        onClose() {
          bodyEditor = undefined;
          form.removeAttribute('data-print-text-dirty');
        },
      });
    } catch (error) {
      textStatus.textContent = error.message;
    }
  });
  const editView = form.querySelector('[data-print-template-edit-view]');
  const previewView = form.querySelector('[data-print-template-preview]');
  const editBody = form.querySelector('[data-print-template-edit-body]');
  const previewBody = form.querySelector('[data-print-draft-preview]');
  const paper = form.querySelector('[data-print-template-paper]');
  const editPaper = form.querySelector('[data-print-edit-paper]');
  const previewPaper = form.querySelector('[data-print-preview-paper]');
  const frame = form.querySelector('[data-print-draft-frame]');
  const fit = form.querySelector('[data-print-draft-fit]');
  const draftActions = form.querySelector('[data-print-draft-actions]');
  const goPrint = form.querySelector('[data-print-draft-run]');
  const previewStatus = form.querySelector('[data-print-draft-status]');
  const pageNavigation = bindSmartPrintPageNavigation(form, frame);
  let previewLayout;
  const syncScale = () => {
    scaleSmartPrintFrame(frame, fit.getAttribute('aria-pressed') === 'true');
    pageNavigation.sync();
  };
  bindSmartPrintFullWindow(form.closest('.sd-panel'), frame, syncScale);
  const resize = new form.ownerDocument.defaultView.ResizeObserver(syncScale);
  resize.observe(frame);
  frame.addEventListener('load', () => {
    if (!previewLayout || frame.contentDocument?.URL !== 'about:srcdoc') return;
    pageNavigation.load(previewLayout);
    syncScale();
  });
  fit.addEventListener('click', () => {
    fit.setAttribute('aria-pressed', String(fit.getAttribute('aria-pressed') !== 'true'));
    syncScale();
  });
  function readDraftPrintDocument() {
    if (!form.checkValidity()) throw Error('请检查页面设置中的边距');
    const document = getDocument();
    const { table } = readScope(document);
    if (!table?.records.length) throw Error('此数据表暂无记录可用于预览');
    const draft = readPrintTemplate(form, previewId, readDetail(), readLayout(), readTextLayout());
    const source = { ...table, printTemplates:[...(table.printTemplates ?? []), draft] };
    const draftDocument = { ...document, tables:document.tables.map(item => item === table ? source : item) };
    copySmartRelationSources(document, draftDocument);
    copySmartPersonInfo(document, draftDocument);
    return draftDocument;
  }
  function renderPreview() {
    if (previewBody.hidden) return;
    try {
      const document = readDraftPrintDocument();
      const { table } = readScope(document);
      const preview = renderSmartPrintPage(document, {
        tableId, templateId:previewId, recordIds:[table.records[0].id], actorName:readActorName?.(),
      });
      frame.hidden = draftActions.hidden = false;
      if (frame.getAttribute('srcdoc') !== preview.markup) {
        pageNavigation.reset();
        previewLayout = preview.exportLayout;
        frame.srcdoc = preview.markup;
      }
      previewStatus.textContent = '预览使用「' + table.title + '」的第一条记录。';
    } catch (error) {
      clearPreview();
      previewStatus.textContent = error.message;
    }
  }
  function clearPreview() {
    previewLayout = undefined;
    pageNavigation.reset();
    frame.hidden = draftActions.hidden = true;
    frame.removeAttribute('srcdoc');
  }
  function switchPreview(open) {
    if (open === !previewBody.hidden || bodyEditor?.open) return;
    if (open && !form.reportValidity()) return;
    editBody.hidden = open;
    previewBody.hidden = !open;
    (open ? previewPaper : editPaper).append(paper);
    editView.setAttribute('aria-pressed', String(!open));
    previewView.setAttribute('aria-pressed', String(open));
    if (open) renderPreview();
    else clearPreview();
  }
  editView.addEventListener('click', () => switchPreview(false));
  previewView.addEventListener('click', () => switchPreview(true));
  marginPreset.addEventListener('change', () => {
    if (!canEdit()) return;
    const preset = marginPresets(mode.value)[marginPreset.value];
    if (preset) {
      if (!marginGroup.hidden) customMarginDraft = marginInputs.map(input => input.value);
      const [, vertical, horizontal] = preset;
      for (const [index, input] of marginInputs.entries()) input.value = String(index % 2 ? horizontal : vertical);
    } else if (customMarginDraft) {
      for (const [index, input] of marginInputs.entries()) input.value = customMarginDraft[index];
    }
    marginGroup.hidden = Boolean(preset);
    onMove();
    renderPreview();
  });
  paper.addEventListener('input', event => {
    if (event.target === marginPreset) return;
    if (marginGroup.hidden && marginInputs.includes(event.target) && canEdit()) {
      marginPreset.value = 'custom';
      marginGroup.hidden = false;
    }
    renderPreview();
  });

  let printPanel;
  function closePrintPanel(restoreFocus = true) {
    if (!printPanel) return;
    const { dialog, onDismiss } = printPanel;
    printPanel = undefined;
    onDismiss?.();
    dialog.close();
    dialog.remove();
    if (restoreFocus && form.isConnected) {
      renderPreview();
      (draftActions.hidden ? previewView : goPrint).focus({ preventScroll:true });
    }
  }
  function openDraftPrintPanel(definition, submit, kind, { onDismiss } = {}) {
    closePrintPanel(false);
    const dialog = form.ownerDocument.createElement('dialog');
    dialog.className = 'sd-panel sd-panel-wide sd-print-draft-dialog';
    dialog.dataset.printDraftDialog = kind;
    dialog.setAttribute('aria-label', definition.title);
    dialog.innerHTML = `<header><h3>${esc(definition.title)}</h3><button type="button" data-print-draft-close aria-label="返回模板预览">×</button></header>
      <form><div class="sd-panel-body">${definition.body}</div><p class="sd-panel-error sd-error" data-panel-error role="alert"></p>
      <footer><button type="button" data-print-draft-close>返回模板</button>
      ${definition.submit ? `<button type="submit" class="sd-primary">${esc(definition.submit)}</button>` : ''}${definition.footerEnd ?? ''}</footer></form>`;
    const dialogForm = dialog.querySelector('form');
    dialog.querySelectorAll('[data-print-draft-close]').forEach(button => button.addEventListener('click', () => closePrintPanel()));
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Tab' || event.key === 'Escape') event.stopPropagation();
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); closePrintPanel(); });
    dialogForm.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      try { submit?.(dialogForm); }
      catch (error) { dialogForm.querySelector('[data-panel-error]').textContent = error.message; }
    });
    form.closest('.sd-panel').after(dialog);
    printPanel = { dialog, onDismiss };
    dialog.showModal();
    return dialogForm;
  }
  goPrint.addEventListener('click', () => {
    if (draftActions.hidden || printPanel || !canEdit()) return;
    try {
      openSmartPrintRecordPicker(openDraftPrintPanel, readDraftPrintDocument, { tableId, templateId:previewId, actorName:readActorName?.() });
    } catch (error) { previewStatus.textContent = error.message; }
  });
  return {
    cancel() { mainOrder.cancel(); detailOrder?.cancel(); },
    destroy() { resize.disconnect(); closePrintPanel(false); bodyEditor?.close(); mainOrder.destroy(); detailOrder?.destroy(); },
    readLayout,
    readDetail,
    readTextLayout,
  };
}

function readPrintFields(picker) {
  return [...picker.querySelectorAll('[data-print-field-selected]:checked')].map(input => {
    const label = input.closest('[data-print-field]').querySelector('[data-print-field-label]').value.trim();
    return { fieldId:input.value, ...(label ? { label } : {}) };
  });
}

export function readPrintTemplate(form, id, detail, layout, textLayout) {
  const { templateTitle, templateHeading, templateOrientation, templateRecordPagination, templateHorizontalCenter, templatePaperSize } = form.elements;
  const heading = templateHeading.value.trim();
  const fields = layout || textLayout ? [] : readPrintFields(form.querySelector('[data-print-main-fields]'));
  const margins = Object.fromEntries(marginEdges.map(([edge, suffix]) => [edge, form.elements[`templateMargin${suffix}`].valueAsNumber]));
  return { id, title:templateTitle.value.trim(), ...(heading ? { heading } : {}), fields, orientation:templateOrientation.value, margins,
    ...(textLayout && templatePaperSize.value !== 'A4' ? { paperSize:templatePaperSize.value } : {}),
    ...(templateRecordPagination.value === 'continuous' ? { recordPagination:'continuous' } : {}),
    ...(templateHorizontalCenter.checked ? { horizontalCenter:true } : {}),
    ...(detail ? { detail } : {}), ...(layout ? { layout } : {}), ...(textLayout ? { textLayout } : {}) };
}
