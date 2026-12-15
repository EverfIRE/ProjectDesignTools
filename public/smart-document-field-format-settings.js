import { SMART_CURRENCIES, SMART_DATE_FORMATS, SMART_METADATA_TIME_FORMATS, SMART_RATING_MAXIMUM, SMART_TIME_FORMATS, smartDateTimeInShanghai } from './core/smart-document.js';
import { formatSmartValue } from './core/smart-document-query.js';
import { formatSmartNumber } from './core/smart-document-formula-format.js';
import { formulaResultSettingsMarkup, readFormulaResultSettings, showFormulaResultSettings } from './smart-document-formula-format-settings.js';

const dateExample = (pattern, showWeekday, showTime, value, showSeconds) => formatSmartValue({ type: 'date', dateFormat: { pattern, showWeekday, showTime, showSeconds } }, value);
const precisionOptions = (maximum, selected, label = places => places ? `保留${places}位小数` : '整数') => Array.from({ length: maximum + 1 }, (_, places) =>
  `<option value="${places}"${places === selected ? ' selected' : ''}>${label(places)}</option>`).join('');
const currencyNames = { CNY: '人民币', JPY: '日元', USD: '美元', EUR: '欧元', GBP: '英镑' };
const currencyExample = decimalPlaces => formatSmartNumber(1234.1, { decimalPlaces, useGrouping: true });
const isMetadataTime = type => type === 'createdAt' || type === 'updatedAt';

export function displayFormatSettings(field) {
  const number = field?.numberFormat, date = field?.dateFormat;
  const unformattedNumber = field?.type === 'number' && number === undefined;
  const decimalPlaces = number?.decimalPlaces ?? (unformattedNumber ? '' : 0);
  const pattern = date?.pattern ?? (field?.type === 'date' ? 'YYYY-MM-DD' : 'YYYY/MM/DD');
  const metadataPattern = (isMetadataTime(field?.type) && (field.timeFormat || date?.pattern)) || 'YYYY/MM/DD';
  const metadataShowTime = !isMetadataTime(field?.type) || !date || date.showTime === true;
  const secondsSetting = date?.showSeconds ? ' data-show-seconds' : '';
  const sample = smartDateTimeInShanghai();
  const numericOptions = precisionOptions(9, decimalPlaces);
  const datePatterns = SMART_DATE_FORMATS.filter(id => id !== 'YYYY/M/D' || id === date?.pattern);
  const dateOptions = datePatterns.map(id => `<option value="${id}"${id === pattern ? ' selected' : ''}>${dateExample(id, date?.showWeekday, date?.showTime, sample, date?.showSeconds)}</option>`).join('');
  const metadataOptions = datePatterns.map(id => `<option value="${id}"${id === metadataPattern ? ' selected' : ''}>${dateExample(id, false, metadataShowTime, sample, date?.showSeconds)}</option>`).join('');
  const metadataTimeOptions = SMART_METADATA_TIME_FORMATS.map(id => `<option value="${id}"${id === metadataPattern ? ' selected' : ''}>${id}</option>`).join('');
  const timePattern = field?.timeFormat ?? (field?.type === 'time' ? 'HH:mm:ss' : 'HH:mm');
  const timeOptions = SMART_TIME_FORMATS.map(id => `<option value="${id}"${id === timePattern ? ' selected' : ''}>${formatSmartValue({ type: 'time', timeFormat: id }, sample.slice(11))}</option>`).join('');
  const currencyPlaces = field?.currencyFormat?.decimalPlaces ?? 2;
  const currencyOptions = Object.entries(SMART_CURRENCIES).map(([id, symbol]) => `<option value="${id}"${id === (field?.currencyFormat?.code ?? 'CNY') ? ' selected' : ''}>${currencyNames[id]}（${id === 'CNY' ? '￥' : symbol}）</option>`).join('');
  return `<div data-field-display-format="number" hidden>
    <label class="sd-setting-label">数字格式<select name="numberDecimalPlaces">${unformattedNumber ? '<option value="" selected>原始精度</option>' : ''}${numericOptions}</select></label>
    <label class="sd-display-format-check"><input type="checkbox" name="numberGrouping"${number?.useGrouping ? ' checked' : ''}>显示千位符</label>
  </div><div data-field-display-format="date" hidden>
    <label class="sd-setting-label">日期格式<select name="datePattern"${secondsSetting}>${dateOptions}</select></label>
    <label class="sd-display-format-check"><input type="checkbox" name="dateWeekday"${date?.showWeekday ? ' checked' : ''}>显示星期</label>
    <label class="sd-display-format-check"><input type="checkbox" name="dateTime"${date?.showTime ? ' checked' : ''}>显示时间</label>
    <label class="sd-display-format-check"><input type="checkbox" name="dateMarkRestDays"${date?.markRestDays ? ' checked' : ''}>面板标记休息日</label>
  </div><div data-field-display-format="metadataTime" hidden>
    <label class="sd-setting-label">日期格式<select name="metadataDatePattern"${secondsSetting}>${metadataOptions}<optgroup label="仅显示时间">${metadataTimeOptions}</optgroup></select></label>
    <label class="sd-display-format-check sd-metadata-time-switch"><input type="checkbox" role="switch" name="metadataShowTime"${metadataShowTime ? ' checked' : ''}>显示时间</label>
  </div><div data-field-display-format="time" hidden>
    <label class="sd-setting-label">时间格式<select name="timePattern">${timeOptions}</select></label>
  </div><div data-field-display-format="currency" hidden>
    <label class="sd-setting-label">货币<select name="currencyCode">${currencyOptions}</select></label>
    <label class="sd-setting-label">数字格式<select name="currencyDecimalPlaces">${precisionOptions(Math.max(2, currencyPlaces), currencyPlaces, currencyExample)}</select></label>
  </div><div data-field-display-format="percent" hidden>
    <label class="sd-setting-label">数字格式<select name="percentPrecision">${precisionOptions(4, field?.percentPrecision ?? 0, places => `${(12).toFixed(places)}%`)}</select></label>
  </div><div data-field-display-format="rating" hidden>
    <label class="sd-setting-label">评分数量<select name="ratingMaximum">${Array.from({ length: SMART_RATING_MAXIMUM }, (_, index) => {
      const value = SMART_RATING_MAXIMUM - index;
      return `<option value="${value}" aria-label="${value} 星"${value === (field?.ratingMaximum ?? SMART_RATING_MAXIMUM) ? ' selected' : ''}>${'☆'.repeat(value)}</option>`;
    }).join('')}</select></label>
    <small class="sd-note" data-rating-range></small>
  </div>${formulaResultSettingsMarkup(field)}`;
}

export function showDisplayFormatSettings(root, form, type) {
  const formatType = isMetadataTime(type) ? 'metadataTime' : type;
  const emptyFormula = type === 'formula' && !form.elements.formula.value.trim();
  for (const settings of root.querySelectorAll('[data-field-display-format]')) {
    settings.hidden = emptyFormula || settings.dataset.fieldDisplayFormat !== formatType;
  }
  form.elements.numberGrouping.disabled = form.elements.numberDecimalPlaces.value === '';
  if (type === 'formula') showFormulaResultSettings(root, form.elements.formulaResultKind.value);
  if (type === 'rating') root.querySelector('[data-rating-range]').textContent = `单元格中保存 0–${form.elements.ratingMaximum.value} 之间的整数`;
  if (type === 'date') {
    const { datePattern, dateWeekday, dateTime } = form.elements;
    const sample = smartDateTimeInShanghai();
    for (const option of datePattern.options) option.textContent = dateExample(option.value, dateWeekday.checked, dateTime.checked, sample, datePattern.hasAttribute('data-show-seconds'));
  } else if (isMetadataTime(type)) {
    const { metadataDatePattern, metadataShowTime } = form.elements;
    const sample = smartDateTimeInShanghai();
    metadataShowTime.closest('label').hidden = SMART_METADATA_TIME_FORMATS.includes(metadataDatePattern.value);
    for (const option of metadataDatePattern.options) {
      if (SMART_DATE_FORMATS.includes(option.value)) option.textContent = dateExample(option.value, false, metadataShowTime.checked, sample, metadataDatePattern.hasAttribute('data-show-seconds'));
    }
  }
}

export function readDisplayFormatSettings(form, type) {
  const controls = form.elements;
  if (type === 'number') {
    const places = controls.numberDecimalPlaces.value;
    return { numberFormat: places === '' ? null : { decimalPlaces: Number(places), useGrouping: controls.numberGrouping.checked } };
  }
  if (type === 'date') return { dateFormat: {
    pattern: controls.datePattern.value, showWeekday: controls.dateWeekday.checked,
    ...(controls.dateTime.checked ? { showTime: true } : {}),
    ...(controls.datePattern.hasAttribute('data-show-seconds') ? { showSeconds: true } : {}),
    ...(controls.dateMarkRestDays.checked ? { markRestDays: true } : {}),
  } };
  if (isMetadataTime(type)) {
    const pattern = controls.metadataDatePattern.value;
    if (SMART_METADATA_TIME_FORMATS.includes(pattern)) return { timeFormat: pattern, dateFormat: null };
    return { timeFormat: null, dateFormat: {
      pattern,
      ...(controls.metadataShowTime.checked ? { showTime: true } : {}),
      ...(controls.metadataDatePattern.hasAttribute('data-show-seconds') ? { showSeconds: true } : {}),
    } };
  }
  if (type === 'time') return { timeFormat: controls.timePattern.value };
  if (type === 'currency') return { currencyFormat: { code: controls.currencyCode.value, decimalPlaces: Number(controls.currencyDecimalPlaces.value) } };
  if (type === 'percent') return { percentPrecision: Number(controls.percentPrecision.value) };
  if (type === 'rating') return { ratingMaximum: Number(controls.ratingMaximum.value) };
  if (type === 'formula') return { formulaResultFormat: readFormulaResultSettings(controls) };
  return {};
}
