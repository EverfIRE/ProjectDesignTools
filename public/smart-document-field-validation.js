const locksByForm = new WeakMap();

export function setFieldRangeSubmitBlocked(form, setting, blocked) {
  let lock = locksByForm.get(form);
  if (!lock && !blocked) return;
  const submit = form.querySelector('footer > button[type="submit"]');
  if (!submit) return;
  const permissionDisabled = submit.dataset.permissionDisabled;
  if (!lock) {
    lock = { settings: new Set(), initiallyDisabled: permissionDisabled == null ? submit.disabled : permissionDisabled === 'true' };
    locksByForm.set(form, lock);
  }
  if (blocked) lock.settings.add(setting);
  else lock.settings.delete(setting);
  const disabled = lock.settings.size > 0 || lock.initiallyDisabled;
  if (permissionDisabled == null) submit.disabled = disabled;
  else submit.dataset.permissionDisabled = String(disabled);
  if (!lock.settings.size) locksByForm.delete(form);
}
