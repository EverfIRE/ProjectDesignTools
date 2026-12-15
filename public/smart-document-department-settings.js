import { isSmartDepartmentContactSource } from './core/smart-document-department.js';
import { fieldOption } from './smart-document-render.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';

export function departmentSettingsMarkup(field, table) {
  const settings = field?.departmentSettings ?? {};
  const contacts = table?.fields.filter(item => item.type === 'contact') ?? [];
  const options = contacts.map(contact => fieldOption(contact, settings.sourceContactFieldId)).join('');
  return `<section data-department-settings hidden>
    <fieldset class="sd-field-validation" data-department-usage disabled><legend>使用设置</legend>
      <label><input type="checkbox" name="departmentMultiple"${settings.multiple ? ' checked' : ''}>允许选择多个部门</label>
      <label><input type="checkbox" name="departmentFullPath"${settings.fullPath ? ' checked' : ''}>显示完整部门信息</label>
      <label title="开启后，可自动同步员工的部门信息"><input type="checkbox" role="switch" name="departmentAutomatic"${settings.sourceContactFieldId ? ' checked' : ''}>自动获取部门</label>
      <div data-department-source hidden>
        <select name="departmentSourceFieldId" aria-label="选择联系人数据源"><option value="">请选择关联字段</option>${options}</select>
        <small class="sd-note">数据来源于WPS协作</small>
        <small class="sd-error" data-department-source-status role="status" hidden></small>
      </div>
    </fieldset>
  </section>`;
}

function sourceIssue(table, id) {
  const fields = table?.fields ?? [];
  const selected = fields.find(field => field.id === id);
  if (selected?.type === 'contact' && !isSmartDepartmentContactSource(selected)) {
    return '该字段已开启允许选择多个联系人，暂不支持设置为数据源';
  }
  if (!fields.some(isSmartDepartmentContactSource)) return '当前数据表无可关联的字段';
  if (!isSmartDepartmentContactSource(selected)) return '请选择关联字段';
  return '';
}

export function readSmartDepartmentSettings(form, table) {
  const { departmentMultiple, departmentFullPath, departmentAutomatic, departmentSourceFieldId } = form.elements;
  const settings = { multiple: departmentMultiple.checked, fullPath: departmentFullPath.checked };
  if (departmentAutomatic.checked) {
    const id = departmentSourceFieldId.value;
    const message = sourceIssue(table, id);
    if (message) throw Error(message);
    settings.sourceContactFieldId = id;
  }
  return settings;
}

export function bindSmartDepartmentSettings(form, getCurrentTable) {
  const root = form.querySelector('[data-department-settings]');
  const usage = root.querySelector('[data-department-usage]');
  const source = root.querySelector('[data-department-source]');
  const output = root.querySelector('[data-department-source-status]');
  const { type, departmentAutomatic, departmentSourceFieldId } = form.elements;
  function refresh() {
    const shown = type.value === 'department';
    const active = shown && departmentAutomatic.checked;
    root.hidden = usage.disabled = !shown;
    source.hidden = departmentSourceFieldId.disabled = !active;
    const message = active ? sourceIssue(getCurrentTable(), departmentSourceFieldId.value) : '';
    output.textContent = message;
    output.hidden = !message;
    setFieldRangeSubmitBlocked(form, 'departmentSource', Boolean(message));
  }
  root.addEventListener('input', refresh);
  departmentSourceFieldId.addEventListener('change', refresh);
  return refresh;
}
