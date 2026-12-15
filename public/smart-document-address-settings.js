import { normalizeSmartAddressSettings, SMART_ADDRESS_DEFAULT_SETTINGS } from './core/smart-document-address.js';
import { addressCellMarkup } from './smart-document-render.js';
import { smartAddressLevels } from './smart-document-address-controls.js';

export function addressSettingsMarkup(field) {
  const settings = field?.addressSettings ?? SMART_ADDRESS_DEFAULT_SETTINGS;
  return `<fieldset class="sd-field-validation" data-address-settings hidden>
    <legend>地址设置</legend>
    <label class="sd-setting-label">地址格式<select name="addressLevel">${smartAddressLevels.map((_, i) => {
      const level = i + 1;
      return `<option value="${level}"${level === settings.level ? ' selected' : ''}>${smartAddressLevels.slice(0, level).join('/')}</option>`;
    }).join('')}</select></label>
    <label><input type="checkbox" name="addressDetailed"${settings.detailed ? ' checked' : ''}>填写详细地址</label>
    <label><input type="checkbox" name="addressUsePreset"${settings.usePreset ? ' checked' : ''}>预设指定地区</label>
    <div data-address-preset hidden>${addressCellMarkup({ title: '预设地区', addressSettings: settings }, settings.preset, 'name="addressPreset"', true, { preset: true })}</div>
    <p class="sd-note" data-address-preset-level-note role="status" hidden>预设地区超过当前地址层级，请重新选择。</p>
  </fieldset>`;
}

function addressOptions(form) {
  const { addressLevel, addressDetailed, addressUsePreset, addressPreset } = form.elements;
  return {
    level: Number(addressLevel.value),
    detailed: addressDetailed.checked,
    usePreset: addressUsePreset.checked,
    ...(addressPreset.value ? { preset: JSON.parse(addressPreset.value) } : {}),
  };
}

export function bindSmartAddressSettings(form) {
  const fieldset = form.querySelector('[data-address-settings]');
  const preset = fieldset.querySelector('[data-address-preset]');
  const trigger = preset.querySelector('[data-address-control]');
  const levelNote = fieldset.querySelector('[data-address-preset-level-note]');
  function show(type) {
    const settings = addressOptions(form);
    fieldset.hidden = fieldset.disabled = type !== 'address';
    preset.hidden = fieldset.hidden || !settings.usePreset;
    levelNote.hidden = preset.hidden || !(settings.preset?.districts.length > settings.level);
    trigger.dataset.addressConfig = JSON.stringify({ settings, preset: true });
  }
  fieldset.addEventListener('input', () => show(form.elements.type.value));
  fieldset.addEventListener('change', () => show(form.elements.type.value));
  return show;
}

export function readSmartAddressSettings(form) {
  return normalizeSmartAddressSettings(addressOptions(form));
}
