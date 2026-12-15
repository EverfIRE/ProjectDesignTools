export const SMART_HYPERLINK_TEXT_MAX = 32767;
export const SMART_HYPERLINK_BUTTON_MAX = 10;

const blockedText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const plain = value => value != null && typeof value === 'object'
  && [null, Object.prototype].includes(Object.getPrototypeOf(value));

export const isSmartHyperlink = value => plain(value) && typeof value.address === 'string' && typeof value.label === 'string';
export const smartHyperlinkAddress = value => typeof value === 'string' ? value : isSmartHyperlink(value) ? value.address : '';
export const smartHyperlinkLabel = value => isSmartHyperlink(value) ? value.label || value.address : smartHyperlinkAddress(value);

export function smartHyperlinkHref(address) {
  try {
    const url = new URL(address);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

export function normalizeSmartHyperlink(value) {
  if (value == null || value === '' || Array.isArray(value) && !value.length) return null;
  if (typeof value !== 'string' && (!plain(value) || Object.keys(value).some(key => key !== 'address' && key !== 'label'))) {
    throw new Error('请输入超链接地址和显示文字');
  }
  const address = typeof value === 'string' ? value : value.address;
  const label = typeof value === 'string' ? '' : value.label ?? '';
  if (typeof label !== 'string' || label.length > SMART_HYPERLINK_TEXT_MAX || blockedText.test(label)) {
    throw new Error(`显示文字须为最长 ${SMART_HYPERLINK_TEXT_MAX} 个字符的文本`);
  }
  if (typeof address !== 'string' || address.length > SMART_HYPERLINK_TEXT_MAX || blockedText.test(address) || !smartHyperlinkHref(address)) {
    throw new Error('请输入 http 或 https 链接');
  }
  return label && label !== address ? { address, label } : address;
}

export function normalizeSmartHyperlinkButtonText(value) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f]/.test(value) || Array.from(value).length > SMART_HYPERLINK_BUTTON_MAX) {
    throw new Error(`按钮文案须为 1–${SMART_HYPERLINK_BUTTON_MAX} 个字符`);
  }
  return value;
}

export const SMART_HYPERLINK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['address', 'label'], properties: {
    address: { type: 'string', minLength: 1, maxLength: SMART_HYPERLINK_TEXT_MAX },
    label: { type: 'string', maxLength: SMART_HYPERLINK_TEXT_MAX },
  },
};
