import {
  SMART_ATTACHMENT_WATERMARK_PRESETS, SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT,
  normalizeSmartAttachmentWatermark, normalizeSmartAttachmentWatermarkLogo, smartAttachmentWatermarkTimeRow,
} from './core/smart-document-attachment.js';
import { attachmentWatermarkMarkup, esc } from './smart-document-render.js';
import { projectAssetMime } from './core/project-asset-types.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';

const newTemplate = preset => ({
  preset, title: preset === 'general' ? '图片水印' : SMART_ATTACHMENT_WATERMARK_PRESETS[preset],
  fields: [{ type: 'time' }], background: '#000000', opacity: 50, fontSize: 'small',
});
const fontSizes = [['small', '小'], ['medium', '中'], ['large', '大']];
const fieldKey = item => item.type === 'field' ? `field:${item.fieldId}` : item.type;
const fieldLabel = (item, fields) => {
  if (item.type === 'time') return '时间';
  if (item.type === 'uploader') return '图片上传者';
  return fields.find(field => field.id === item.fieldId)?.title ?? '字段已移除';
};
const sampleTime = '2026-11-23T10:47:00';
const samples = { uploader: '上传者示例', field: '字段值示例' };
const maxLogoBytes = 5 * 1024 * 1024;

export function smartWatermarkSettingsMarkup(field) {
  const saved = field?.attachmentSettings?.watermark;
  return `<section data-watermark-settings data-field-id="${esc(field?.id)}">
    <label class="sd-check"><input type="checkbox" name="attachmentWatermarkEnabled"${saved ? ' checked' : ''}>图片水印</label>
    <input type="hidden" name="attachmentWatermark" value="${esc(JSON.stringify(saved ?? newTemplate('inspection')))}">
    <div data-watermark-config hidden>
      <span>水印模板配置</span>
      <div class="sd-watermark-choices" role="group" aria-label="水印模板">
        ${Object.entries(SMART_ATTACHMENT_WATERMARK_PRESETS).map(([key, label]) => `<button type="button" data-watermark-preset="${key}">${label}</button>`).join('')}
      </div>
      <div class="sd-watermark-preview" data-watermark-preview></div>
      <button type="button" data-watermark-edit>编辑模板</button>
    </div>
    <section class="sd-watermark-modal" data-watermark-modal role="dialog" aria-label="配置图片水印" hidden>
      <header><strong>配置图片水印</strong><button type="button" data-watermark-close aria-label="关闭水印设置">×</button></header>
      <div class="sd-watermark-preview" data-watermark-preview-draft></div>
      <div class="sd-watermark-choices" role="group" aria-label="预览比例">
        <button type="button" data-watermark-orientation="portrait">竖图</button>
        <button type="button" data-watermark-orientation="landscape">横图</button>
      </div>
      <span class="sd-note">仅为示意图，实际按拍摄比例适配</span>
      <div class="sd-watermark-choices" role="group" aria-label="配置选项">
        <button type="button" data-watermark-tab="basic">基础设置</button>
        <button type="button" data-watermark-tab="style">自定义样式</button>
      </div>
      <div data-watermark-panel="basic">
        <label class="sd-setting-label">水印标题<input data-watermark-title maxlength="${SMART_ATTACHMENT_WATERMARK_TITLE_LIMIT}"></label>
        <span>水印字段</span>
        <div data-watermark-fields></div>
        <label class="sd-setting-label">添加字段<select data-watermark-add aria-label="添加水印字段"></select></label>
      </div>
      <div data-watermark-panel="style" hidden>
        <label class="sd-setting-label">水印背景<input type="color" data-watermark-background></label>
        <div class="sd-setting-label">
          <span>背景透明度</span>
          <div class="sd-watermark-opacity">
            <input type="range" data-watermark-opacity-slider min="0" max="100" step="1" aria-label="背景透明度滑杆">
            <input type="number" data-watermark-opacity min="0" max="100" step="1" aria-label="背景透明度（百分比）">
            <span aria-hidden="true">%</span>
          </div>
        </div>
        <div class="sd-setting-label">
          <span>字体尺寸</span>
          <div class="sd-watermark-choices" role="group" aria-label="字体尺寸">
            ${fontSizes.map(([value, label]) => `<button type="button" data-watermark-font-size-choice="${value}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="sd-setting-label">
          <span>水印 Logo</span><span data-watermark-logo-name class="sd-note"></span>
          <span class="sd-note">支持 JPG、JPEG 和 PNG，最大 5 MiB。</span>
          <div class="sd-watermark-choices">
            <input type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" data-watermark-local-logo hidden>
            <button type="button" data-watermark-pick-local>上传本机图片</button>
            <button type="button" data-watermark-load-logos>从工程附件选择</button>
            <button type="button" data-watermark-remove-logo>移除 Logo</button>
          </div>
          <select data-watermark-logo-options aria-label="选择 Logo" hidden></select>
        </div>
      </div>
      <p class="sd-error" data-watermark-error role="status" hidden></p>
      <div class="sd-watermark-actions">
        <button type="button" data-watermark-cancel>取消</button>
        <button type="button" class="sd-primary" data-watermark-save>保存</button>
      </div>
    </section>
  </section>`;
}

export function readSmartWatermarkSettings(form) {
  const { attachmentWatermarkEnabled, attachmentWatermark } = form.elements;
  return attachmentWatermarkEnabled.checked ? normalizeSmartAttachmentWatermark(JSON.parse(attachmentWatermark.value)) : undefined;
}

export function bindSmartWatermarkSettings(form, { getCurrentTable, listAssets, uploadLogo }) {
  const root = form.querySelector('[data-watermark-settings]');
  const query = selector => root.querySelector(selector);
  const modal = query('[data-watermark-modal]');
  const config = query('[data-watermark-config]');
  const preview = query('[data-watermark-preview]');
  const draftPreview = query('[data-watermark-preview-draft]');
  const edit = query('[data-watermark-edit]');
  const title = query('[data-watermark-title]');
  const background = query('[data-watermark-background]');
  const opacity = query('[data-watermark-opacity]');
  const opacitySlider = query('[data-watermark-opacity-slider]');
  const fontSizes = modal.querySelectorAll('[data-watermark-font-size-choice]');
  const rows = query('[data-watermark-fields]');
  const add = query('[data-watermark-add]');
  const error = query('[data-watermark-error]');
  const logoOptions = query('[data-watermark-logo-options]');
  const loadLogos = query('[data-watermark-load-logos]');
  const logoName = query('[data-watermark-logo-name]');
  const removeLogo = query('[data-watermark-remove-logo]');
  const localFile = query('[data-watermark-local-logo]'), pickLocal = query('[data-watermark-pick-local]');
  const save = query('[data-watermark-save]');
  const { type, attachmentWatermarkEnabled: enabled, attachmentWatermark: input } = form.elements;
  const owner = root.ownerDocument;
  let current = JSON.parse(input.value);
  let draft, localLogo, upload, logoList = [], request = 0;
  const fields = () => (getCurrentTable()?.fields ?? []).filter(field => field.id !== root.dataset.fieldId);
  const canEdit = () => form.isConnected && type.value === 'attachment' && enabled.checked && !edit.disabled;
  const locksSubmit = blocked => setFieldRangeSubmitBlocked(form, 'attachmentWatermark', blocked);

  function draw(target, value) {
    const live = fields();
    target.innerHTML = attachmentWatermarkMarkup({ watermark: {
      ...value,
      rows: value.fields.map(item => {
        const label = fieldLabel(item, live);
        return item.type === 'time' ? smartAttachmentWatermarkTimeRow(value.preset, label, sampleTime) : { label, value: samples[item.type] };
      }),
    } });
  }
  function updateOuter() {
    const active = type.value === 'attachment' && enabled.checked;
    config.hidden = !active;
    for (const button of root.querySelectorAll('[data-watermark-preset]')) button.setAttribute('aria-pressed', String(button.dataset.watermarkPreset === current.preset));
    if (active) draw(preview, current);
  }
  function commit(next) {
    current = next;
    input.value = JSON.stringify(next);
    input.dispatchEvent(new owner.defaultView.Event('input', { bubbles: true }));
    updateOuter();
  }
  function showError(message = '') {
    error.textContent = message;
    error.hidden = !message;
  }
  function openTab(tab) {
    for (const panel of modal.querySelectorAll('[data-watermark-panel]')) panel.hidden = panel.dataset.watermarkPanel !== tab;
    for (const button of modal.querySelectorAll('[data-watermark-tab]')) button.setAttribute('aria-pressed', String(button.dataset.watermarkTab === tab));
  }
  function showOrientation(orientation) {
    draftPreview.dataset.watermarkOrientation = orientation;
    for (const button of modal.querySelectorAll('[data-watermark-orientation]')) button.setAttribute('aria-pressed', String(button.dataset.watermarkOrientation === orientation));
  }
  function renderRows() {
    const live = fields();
    const selected = new Set(draft.fields.map(fieldKey));
    rows.innerHTML = draft.fields.map((item, index) => `<div class="sd-watermark-row">
      <span>${esc(fieldLabel(item, live))}${item.type === 'field' ? '' : ' <small class="sd-note">系统</small>'}</span>
      <button type="button" data-watermark-move="${index}" data-direction="-1" aria-label="上移字段"${index === 0 ? ' disabled' : ''}>↑</button>
      <button type="button" data-watermark-move="${index}" data-direction="1" aria-label="下移字段"${index === draft.fields.length - 1 ? ' disabled' : ''}>↓</button>
      <button type="button" data-watermark-remove="${index}" aria-label="移除字段"${draft.fields.length === 1 ? ' disabled' : ''}>×</button>
    </div>`).join('');
    const groups = [
      ['系统字段', [{ type: 'time' }, { type: 'uploader' }]],
      ['引用字段', live.map(field => ({ type: 'field', fieldId: field.id }))],
    ];
    add.replaceChildren(new owner.defaultView.Option('请选择', ''));
    for (const [label, candidates] of groups) {
      if (!candidates.length) continue;
      const group = owner.createElement('optgroup');
      group.label = label;
      for (const item of candidates) {
        const key = fieldKey(item);
        const option = new owner.defaultView.Option(fieldLabel(item, live), key);
        option.disabled = selected.has(key);
        group.append(option);
      }
      add.append(group);
    }
    renderLogo();
  }
  function renderLogo() {
    logoName.textContent = localLogo?.file.name ?? draft.logo?.name ?? '未选择';
    removeLogo.disabled = !draft.logo && !localLogo;
    draw(draftPreview, draft);
    if (localLogo) {
      const logo = owner.createElement('img');
      draftPreview.querySelector('[data-attachment-watermark-logo]')?.remove();
      logo.dataset.attachmentWatermarkLogo = '';
      logo.src = localLogo.url;
      logo.alt = '';
      draftPreview.querySelector('[data-attachment-watermark]').prepend(logo);
    }
  }
  function showFontSize() {
    for (const choice of fontSizes) choice.setAttribute('aria-pressed',
      String(choice.dataset.watermarkFontSizeChoice === (draft.fontSize ?? 'medium')));
  }
  function clearLocalLogo() {
    if (localLogo) owner.defaultView.URL.revokeObjectURL(localLogo.url);
    localLogo = undefined;
    localFile.value = '';
  }
  function close(restoreFocus = false) {
    if (!draft) return;
    upload?.abort();
    upload = undefined;
    clearLocalLogo();
    draft = undefined;
    request++;
    modal.hidden = true;
    locksSubmit(false);
    if (restoreFocus && !edit.disabled) edit.focus();
  }
  edit.addEventListener('click', () => {
    if (!canEdit() || draft) return;
    draft = structuredClone(current);
    loadLogos.disabled = !listAssets;
    pickLocal.disabled = !uploadLogo;
    save.disabled = false;
    logoOptions.hidden = true;
    title.value = draft.title;
    background.value = draft.background;
    opacity.value = opacitySlider.value = draft.opacity;
    showFontSize();
    showError();
    openTab('basic');
    showOrientation('portrait');
    renderRows();
    modal.hidden = false;
    locksSubmit(true);
    title.focus();
  });
  save.addEventListener('click', async () => {
    if (!draft || !canEdit() || upload) return;
    const target = draft, selected = localLogo;
    const check = () => { if (draft !== target || localLogo !== selected || !canEdit()) throw Error('图片水印设置已变化'); };
    const validateFields = value => {
      const validIds = new Set(fields().map(field => field.id));
      if (value.fields.some(field => field.type === 'field' && !validIds.has(field.fieldId))) throw Error('水印引用的字段已移除，请重新选择');
    };
    try {
      const base = normalizeSmartAttachmentWatermark(draft);
      validateFields(base);
      let value = base;
      if (selected) {
        const operation = new owner.defaultView.AbortController();
        upload = operation;
        save.disabled = true;
        showError('正在上传 Logo…');
        const logo = await uploadLogo(selected.file, check, { signal:operation.signal });
        check();
        value = normalizeSmartAttachmentWatermark({ ...draft, logo });
        validateFields(value);
      }
      commit(value);
      close(true);
    } catch (issue) { if (draft === target && canEdit()) showError(issue.message); }
    finally { if (draft === target) { upload = undefined; save.disabled = false; } }
  });
  for (const control of [title, background, opacity]) control.addEventListener('input', () => {
    if (!draft || !canEdit()) return;
    draft.title = title.value;
    draft.background = background.value;
    draft.opacity = opacity.valueAsNumber;
    opacitySlider.value = opacity.value;
    showError();
    renderLogo();
  });
  opacitySlider.addEventListener('input', () => {
    opacity.value = opacitySlider.value;
    opacity.dispatchEvent(new owner.defaultView.Event('input', { bubbles: true }));
  });
  for (const choice of fontSizes) choice.addEventListener('click', () => {
    if (!draft || !canEdit()) return;
    draft.fontSize = choice.dataset.watermarkFontSizeChoice;
    showFontSize();
    renderLogo();
  });
  add.addEventListener('change', () => {
    if (!draft || !canEdit() || !add.value || add.selectedOptions[0]?.disabled) return;
    const key = add.value;
    draft.fields.push(key.startsWith('field:') ? { type: 'field', fieldId: key.slice(6) } : { type: key });
    renderRows();
  });
  rows.addEventListener('click', event => {
    if (!draft || !canEdit()) return;
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.hasAttribute('data-watermark-remove')) draft.fields.splice(Number(button.dataset.watermarkRemove), 1);
    if (button.hasAttribute('data-watermark-move')) {
      const index = Number(button.dataset.watermarkMove), target = index + Number(button.dataset.direction);
      [draft.fields[index], draft.fields[target]] = [draft.fields[target], draft.fields[index]];
    }
    renderRows();
    add.focus();
  });
  loadLogos.addEventListener('click', async () => {
    if (!draft || !canEdit() || !listAssets) return;
    const pending = ++request;
    const check = () => { if (pending !== request || !draft || !canEdit()) throw Error('图片水印设置已关闭'); };
    loadLogos.disabled = true;
    try {
      const assets = await listAssets(check);
      check();
      logoList = assets.flatMap(asset => {
        if (asset.size > maxLogoBytes || !/\.(?:jpe?g|png)$/i.test(asset.name)) return [];
        try { return [normalizeSmartAttachmentWatermarkLogo(asset)]; } catch { return []; }
      });
      logoOptions.replaceChildren(new owner.defaultView.Option(logoList.length ? '请选择 Logo' : '没有可用图片', ''),
        ...logoList.map((asset, index) => new owner.defaultView.Option(asset.name, String(index))));
      logoOptions.hidden = false;
      logoOptions.focus();
    } catch (issue) {
      if (pending === request && draft && canEdit()) showError(issue.message);
    } finally {
      if (pending === request && draft && canEdit()) loadLogos.disabled = false;
    }
  });
  pickLocal.addEventListener('click', () => { if (draft && canEdit() && !upload) localFile.click(); });
  localFile.addEventListener('change', () => {
    const file = localFile.files?.[0];
    if (!draft || !canEdit() || !uploadLogo || !file || upload) return;
    const mime = projectAssetMime(file.name, file.type);
    if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > maxLogoBytes
      || !/\.(?:jpe?g|png)$/iu.test(file.name) || !['image/png', 'image/jpeg'].includes(mime)) {
      localFile.value = '';
      showError('请选择不超过 5 MiB 的 JPG、JPEG 或 PNG 图片');
      return;
    }
    clearLocalLogo();
    localLogo = { file, url:owner.defaultView.URL.createObjectURL(file) };
    logoOptions.value = '';
    renderLogo();
    showError();
  });
  logoOptions.addEventListener('change', () => {
    if (!draft || !canEdit() || !logoOptions.value || upload) return;
    clearLocalLogo();
    draft.logo = logoList[Number(logoOptions.value)];
    renderLogo();
  });
  removeLogo.addEventListener('click', () => {
    if (!draft || !canEdit() || upload) return;
    clearLocalLogo();
    delete draft.logo;
    logoOptions.value = '';
    renderLogo();
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.matches('[data-watermark-close],[data-watermark-cancel]')) return close(true);
    if (button.matches('[data-watermark-preset]') && canEdit() && !draft && button.dataset.watermarkPreset !== current.preset) commit(newTemplate(button.dataset.watermarkPreset));
    if (button.matches('[data-watermark-tab]')) openTab(button.dataset.watermarkTab);
    if (button.matches('[data-watermark-orientation]')) showOrientation(button.dataset.watermarkOrientation);
  });
  modal.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  enabled.addEventListener('input', () => { if (!enabled.checked) close(); updateOuter(); });
  const permission = new owner.defaultView.MutationObserver(() => { if (!canEdit()) close(); });
  permission.observe(edit, { attributes: true, attributeFilter: ['disabled'] });
  const show = () => { if (type.value !== 'attachment') close(); updateOuter(); };
  show.dispose = () => { permission.disconnect(); close(); };
  return show;
}
