import { inspectSmartIdCard } from './smart-document-id-card.js';
import { smartDateTimeInShanghai } from './smart-document-temporal.js';

export const SMART_ID_CARD_EXTRACT_PARTS = Object.freeze({
  province: '省份',
  birthDate: '出生日期',
  age: '年龄',
  sex: '性别',
});

export function smartIdCardExtractValueType(field) {
  if (field?.type !== 'idCardExtract') return field?.type;
  const part = field.idCardExtractSettings?.part;
  if (part === 'age') return 'number';
  if (part === 'birthDate') return 'date';
  return 'text';
}

export function createSmartIdCardExtractor(now = Date.now()) {
  const instant = new Date(now).getTime();
  const today = Number.isFinite(instant) ? smartDateTimeInShanghai(instant).slice(0, 10) : '';
  return (value, part) => {
    if (!value || !today) return null;
    const { province, birthDate, sex, error } = inspectSmartIdCard(value, today);
    if (error) return null;
    switch (part) {
      case 'province': return province;
      case 'birthDate': return birthDate;
      case 'age': {
        const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
        return years - Number(today.slice(5) < birthDate.slice(5));
      }
      case 'sex': return sex === '男' ? '男性' : '女性';
      default: return null;
    }
  };
}
